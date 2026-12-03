"""服务运维操作：看日志、重启、停止、启动（docker / systemd / pm2）。

这是系统里除网页终端外唯一会**改动**目标服务器的地方，所以限制得很死：
- 只能操作"最近一次成功采集识别到的服务"，名称从快照里取，不接受前端随便传的字符串；
- 名称再过一遍白名单字符校验并 shlex.quote，才拼进命令；
- 动作只有 restart / stop / start 三种，命令模板写死在这里；
- 手动启动的进程（kind=process）没有可靠的管理命令，不支持。
"""
import json
import re
import shlex

from sqlalchemy.orm import Session

from . import config
from .collector import _connect_retry
from .db import Server, Snapshot

ACTIONS = ("restart", "stop", "start")
ACTION_TEXT = {"restart": "重启", "stop": "停止", "start": "启动"}

# 容器名 / 单元名 / pm2 应用名允许的字符；不许以 - 开头（否则会被当成命令行选项）
_SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.@:+-]{0,127}$")

_ACTION_TIMEOUT = 90  # 秒：有些服务停得慢（数据库刷盘、容器等 10 秒宽限）
_MAX_OUTPUT = 200_000  # 字符：日志返回上限


class ServiceOpError(Exception):
    """可以直接展示给用户的错误。"""


def find_service(db: Session, server_id: int, kind: str, name: str, unit: str = "") -> dict:
    """在这台服务器最近一份成功快照的服务清单里找到对应的服务，找不到就拒绝。"""
    snap = (
        db.query(Snapshot.summary_json)
        .filter(Snapshot.server_id == server_id, Snapshot.status == "online")
        .order_by(Snapshot.collected_at.desc())
        .first()
    )
    services = json.loads(snap.summary_json or "{}").get("services", []) if snap else []
    for svc in services:
        if svc.get("kind") == kind and svc.get("name") == name and (not unit or svc.get("unit", "") == unit):
            return svc
    raise ServiceOpError("这个服务不在最新的服务清单里，先点「立即采集」刷新后再操作")


def target_of(svc: dict) -> tuple[str, str]:
    """服务 → (运行方式, 传给管理命令的名称)。"""
    kind = svc.get("kind")
    if kind == "docker":
        ident = svc.get("name", "")
    elif kind == "systemd":
        ident = svc.get("unit") or f"{svc.get('name', '')}.service"
    elif kind == "pm2":
        ident = svc.get("name", "")
    else:
        raise ServiceOpError("手动启动的进程没有可用的管理命令，请用终端处理")
    if not _SAFE_NAME_RE.match(ident):
        raise ServiceOpError(f"服务名包含不支持的字符，已拒绝执行：{ident!r}")
    return kind, ident


def action_command(kind: str, ident: str, action: str) -> str:
    """执行动作，然后输出一行当前状态（最后一行以 __STATE__: 开头）。"""
    if action not in ACTIONS:
        raise ServiceOpError(f"不支持的操作：{action}")
    q = shlex.quote(ident)
    if kind == "docker":
        do = f"docker {action} {q}"
        state = f"docker inspect -f '{{{{.State.Status}}}}' {q} 2>/dev/null"
    elif kind == "systemd":
        do = f"systemctl {action} {q}"
        state = f"systemctl is-active {q} 2>/dev/null"
    elif kind == "pm2":
        do = f"pm2 {action} {q}"
        # pm2 describe 的表格行形如 "│ status │ online │"，只留字母后取第二个词
        state = f"pm2 describe {q} 2>/dev/null | grep -m1 status | sed 's/[^a-z ]//g' | awk '{{print $2}}'"
    else:
        raise ServiceOpError("不支持的运行方式")
    return f"timeout {_ACTION_TIMEOUT} {do} 2>&1; rc=$?; echo \"__STATE__:$({state})\"; exit $rc"


def logs_command(kind: str, ident: str, lines: int) -> str:
    n = max(10, min(int(lines), 2000))
    q = shlex.quote(ident)
    if kind == "docker":
        return f"docker logs --tail {n} --timestamps {q} 2>&1"
    if kind == "systemd":
        return f"journalctl -u {q} -n {n} --no-pager -o short-iso 2>&1"
    if kind == "pm2":
        return f"pm2 logs {q} --lines {n} --nostream --raw 2>&1"
    raise ServiceOpError("不支持的运行方式")


def run(server: Server, cmd: str, timeout: int) -> tuple[int, str]:
    """在服务器上执行一条命令，返回 (退出码, 输出)。"""
    client = _connect_retry(server)
    try:
        _, stdout, _ = client.exec_command(cmd, timeout=timeout)
        out = stdout.read().decode("utf-8", "replace")
        code = stdout.channel.recv_exit_status()
    finally:
        client.close()
    return code, out[-_MAX_OUTPUT:]


def do_action(server: Server, svc: dict, action: str) -> dict:
    kind, ident = target_of(svc)
    code, out = run(server, action_command(kind, ident, action), _ACTION_TIMEOUT + config.SSH_COMMAND_TIMEOUT)
    state = ""
    kept = []
    for line in out.splitlines():
        if line.startswith("__STATE__:"):
            state = line[len("__STATE__:"):].strip()
        else:
            kept.append(line)
    return {"ok": code == 0, "exit_code": code, "state": state, "output": "\n".join(kept).strip()}


def fetch_logs(server: Server, svc: dict, lines: int) -> str:
    kind, ident = target_of(svc)
    _code, out = run(server, logs_command(kind, ident, lines), config.SSH_COMMAND_TIMEOUT)
    return out.rstrip()

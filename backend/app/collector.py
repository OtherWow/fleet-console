"""SSH 采集：登录目标服务器抓取运行状态，生成结构化摘要 + 完整原文。"""
import io
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import paramiko

from . import config
from .crypto import decrypt
from .db import Metric, Server, Snapshot, SessionLocal
from .discover import discover, sanitize_pm2

# 服务进程明细：监听端口的进程 + 运行中 systemd 单元的主进程 + 解释器类进程，
# 每行 pid|进程名|systemd单元|是否在容器内|工作目录|git远端|命令行。
# git 远端直接读 .git/config（不依赖 git 命令，也不受 safe.directory 限制），凭据在服务器侧就去掉；
# 只读 /proc 和配置文件，不改任何东西。
_PROCS_CMD = r"""{ ss -tlnp 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2;
systemctl list-units --type=service --state=running --no-legend --plain 2>/dev/null | awk '{print $1}' | xargs -r systemctl show -p MainPID 2>/dev/null | sed 's/^MainPID=//';
ps -eo pid=,comm= 2>/dev/null | awk '$2 ~ /^(python[0-9.]*|node|java|bun|deno|ruby|php|gunicorn|uvicorn|celery|dotnet)/ {print $1}'; } | grep -E '^[0-9]+$' | sort -un | head -150 | while read p; do
[ "$p" != 0 ] && [ -d "/proc/$p" ] || continue
cwd=$(readlink "/proc/$p/cwd" 2>/dev/null)
unit=$(grep -o '[^/]*\.service' "/proc/$p/cgroup" 2>/dev/null | tail -1)
dk=$(grep -c -E 'docker-[0-9a-f]|/docker/|kubepods|libpod' "/proc/$p/cgroup" 2>/dev/null)
repo=""; d="$cwd"
while [ -n "$d" ] && [ "$d" != / ]; do
if [ -f "$d/.git/config" ]; then repo=$(sed -n '/\[remote "origin"\]/,/^\[/s/^[[:space:]]*url = //p' "$d/.git/config" 2>/dev/null | head -1 | sed -E 's#//[^@/]*@#//#'); break; fi
d=${d%/*}; done
echo "$p|$(cat "/proc/$p/comm" 2>/dev/null)|$unit|${dk:-0}|$cwd|$repo|$(tr '\0' ' ' <"/proc/$p/cmdline" 2>/dev/null | cut -c1-240)"
done"""

# 站点域名：宿主机 nginx 的 server_name + Caddyfile（宿主机及各 compose 目录）里的站点行
_SITES_CMD = r"""nginx -T 2>/dev/null | grep -E '^\s*server_name\s' | sort -u | head -60;
for f in /etc/caddy/Caddyfile $(docker ps --format '{{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null | sort -u | sed 's#$#/Caddyfile#'); do
[ -f "$f" ] && grep -hE '^[A-Za-z0-9*][^ ]*\.[A-Za-z]{2,}[^{]*\{' "$f" | head -30; done"""

# (键, 标题, 命令)
COMMANDS = [
    ("system", "系统信息", "uname -a; cat /etc/os-release 2>/dev/null | head -2; uptime"),
    ("cpu_mem", "CPU与内存", "nproc; free -m | head -3"),
    # 排除容器的 overlay 挂载：容器多的机器上它们会把真正的分区挤出前 10 行
    ("disk", "磁盘", "(df -h --output=target,size,used,pcent -x tmpfs -x devtmpfs -x overlay -x squashfs 2>/dev/null"
     " || df -h) | head -10"),
    ("ports", "监听端口", "ss -tlnp 2>/dev/null || netstat -tlnp 2>/dev/null"),
    ("docker", "Docker容器", "docker ps -a --format '{{.Names}}\\t{{.Image}}\\t{{.Status}}\\t{{.Ports}}"
     "\\t{{.Label \"com.docker.compose.project\"}}\\t{{.Label \"com.docker.compose.project.working_dir\"}}'"
     " 2>/dev/null || echo '__NO_DOCKER__'"),
    ("services", "运行中的systemd服务", "systemctl list-units --type=service --state=running --no-pager --no-legend 2>/dev/null | head -50"),
    ("top_procs", "内存TOP进程", "ps aux --sort=-%mem | head -16"),
    ("crontab", "crontab", "crontab -l 2>/dev/null | grep -v '^#' | head -20"),
    # 以下三段供 discover.py 识别"部署了什么服务"
    ("procs", "服务进程明细", _PROCS_CMD),
    ("pm2", "pm2 应用", "command -v pm2 >/dev/null 2>&1 && pm2 jlist 2>/dev/null"),
    ("sites", "站点域名", _SITES_CMD),
]


def _connect(server: Server) -> paramiko.SSHClient:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    secret = decrypt(server.secret_enc)
    kwargs = dict(
        hostname=server.host,
        port=server.port,
        username=server.username,
        timeout=config.SSH_CONNECT_TIMEOUT,
        banner_timeout=config.SSH_CONNECT_TIMEOUT,
        auth_timeout=config.SSH_CONNECT_TIMEOUT,
    )
    if server.auth_type == "key":
        kwargs["pkey"] = paramiko.PKey.from_private_key(io.StringIO(secret))
    else:
        kwargs["password"] = secret
    client.connect(**kwargs)
    return client


def _connect_retry(server: Server) -> paramiko.SSHClient:
    """采集用的连接：网络类失败隔几秒重连一次。

    跨境线路偶尔丢一次握手，不重试的话总览上会多出一个"离线"点。
    凭据错误重试没有意义（还可能触发对方的封禁），直接抛出。
    """
    try:
        return _connect(server)
    except paramiko.AuthenticationException:
        raise
    except (paramiko.SSHException, OSError, EOFError):
        time.sleep(config.SSH_RETRY_DELAY)
        return _connect(server)


def _run(client: paramiko.SSHClient, cmd: str) -> str:
    _, stdout, stderr = client.exec_command(cmd, timeout=config.SSH_COMMAND_TIMEOUT)
    out = stdout.read().decode("utf-8", "replace").strip()
    if not out:
        err = stderr.read().decode("utf-8", "replace").strip()
        return err or ""
    return out


# 瞬时 CPU% 采样：间隔 1 秒取两次 /proc/stat，后端差分（复用 _parse_cpu）
_CPU_SAMPLE_CMD = "grep '^cpu ' /proc/stat; sleep 1; grep '^cpu ' /proc/stat"


def _sample_cpu_pct(client: paramiko.SSHClient) -> float | None:
    """连接内额外采一次 CPU 使用率；失败返回 None（不影响整次采集）。"""
    try:
        out = _run(client, _CPU_SAMPLE_CMD)
        lines = [l for l in out.splitlines() if l.startswith("cpu ")]
        if len(lines) < 2:
            return None
        c1, c2 = _parse_cpu(lines[0]), _parse_cpu(lines[1])
        if not c1 or not c2:
            return None
        dt, di = c2[0] - c1[0], c2[1] - c1[1]
        if dt <= 0:
            return None
        return round(max(0.0, min(100.0, (1 - di / dt) * 100)), 1)
    except Exception:
        return None


def _build_summary(raw: dict) -> dict:
    """从原文提取关键指标摘要。"""
    summary: dict = {}

    sys_text = raw.get("system", "")
    m = re.search(r"PRETTY_NAME=\"([^\"]+)\"", sys_text)
    if m:
        summary["os"] = m.group(1)
    m = re.search(r"up\s+(.+?),\s+\d+\s+user", sys_text)
    if m:
        summary["uptime"] = m.group(1).strip()
    m = re.search(r"load average:\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)", sys_text)
    if m:
        summary["load"] = m.group(1)

    cpu_mem = raw.get("cpu_mem", "").splitlines()
    if cpu_mem:
        summary["cpus"] = cpu_mem[0].strip()
    for line in cpu_mem:
        if line.startswith("Mem:"):
            parts = line.split()
            if len(parts) >= 3:
                total, used = int(parts[1]), int(parts[2])
                summary["mem_total_mb"] = total
                summary["mem_used_mb"] = used
                summary["mem_pct"] = round(used * 100 / total) if total else 0

    # 根分区使用率（文本 + 纯百分比数字，供卡片圆环用）
    for line in raw.get("disk", "").splitlines():
        parts = line.split()
        if parts and parts[0] == "/" and len(parts) >= 4:
            summary["disk_root"] = f"{parts[2]}/{parts[1]} ({parts[3]})"
            pct = parts[3].rstrip("%")
            if pct.isdigit():
                summary["disk_pct"] = int(pct)

    docker_text = raw.get("docker", "")
    if "__NO_DOCKER__" in docker_text:
        summary["docker_count"] = None
    else:
        containers = [l for l in docker_text.splitlines() if l.strip()]
        summary["docker_count"] = len(containers)
        summary["docker_running"] = sum(1 for l in containers if "\tUp" in l or " Up " in l)

    summary["listen_ports"] = len([
        l for l in raw.get("ports", "").splitlines() if l.startswith("LISTEN")
    ])
    summary["running_services"] = len([
        l for l in raw.get("services", "").splitlines() if l.strip()
    ])
    # 自动识别的服务清单 + 站点域名（识别出错不影响其余摘要）
    try:
        summary.update(discover(raw))
    except Exception as e:
        summary["services"] = []
        summary["discover_error"] = str(e)
    return summary


def collect_one(server_id: int) -> Snapshot:
    """采集单台服务器并落库，返回快照。任何异常都会生成 offline/error 快照。"""
    db = SessionLocal()
    try:
        server = db.get(Server, server_id)
        if server is None:
            raise ValueError(f"服务器 {server_id} 不存在")
        raw: dict = {}
        try:
            client = _connect_retry(server)
            try:
                for key, _title, cmd in COMMANDS:
                    try:
                        raw[key] = _run(client, cmd)
                    except Exception as e:  # 单条命令失败不影响其他
                        raw[key] = f"__CMD_ERROR__: {e}"
                cpu_pct = _sample_cpu_pct(client)
            finally:
                client.close()
            # pm2 jlist 带应用环境变量，只留名称/目录/状态再落库
            raw["pm2"] = sanitize_pm2(raw.get("pm2", ""))
            summary = _build_summary(raw)
            summary["cpu_pct"] = cpu_pct
            snap = Snapshot(
                server_id=server.id,
                status="online",
                summary_json=json.dumps(summary, ensure_ascii=False),
                raw_json=json.dumps(raw, ensure_ascii=False),
            )
        except Exception as e:
            snap = Snapshot(
                server_id=server.id,
                status="offline" if isinstance(
                    e, (paramiko.SSHException, OSError, TimeoutError)) else "error",
                summary_json="{}",
                raw_json="{}",
                error=str(e),
            )
        snap.collected_at = datetime.now()
        db.add(snap)
        db.commit()
        db.refresh(snap)
        return snap
    finally:
        db.close()


def collect_many(server_ids: list[int], max_workers: int = 8) -> list[Snapshot]:
    """并行采集多台。"""
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return list(pool.map(collect_one, server_ids))


# ============ 性能趋势：轻量指标采集（CPU/内存/磁盘/网络速率） ============

# 一条命令内两次采样（中间 sleep），后端差分算 CPU% 与网速；各段以 @@@ 分隔。
# 顺序：cpu1 | net1 | (sleep) cpu2 | net2 | mem | disk
_METRICS_CMD = (
    "grep '^cpu ' /proc/stat; echo '@@@'; cat /proc/net/dev; echo '@@@'; "
    f"sleep {config.METRICS_SAMPLE_GAP}; "
    "grep '^cpu ' /proc/stat; echo '@@@'; cat /proc/net/dev; echo '@@@'; "
    "free -m | grep -i '^Mem:'; echo '@@@'; df -P / | tail -1; echo '@@@'; "
    # 第 7 段："在跑什么"的指纹 = 监听端口 + 运行中的容器 + 运行中的 systemd 单元，取哈希。
    # 去掉登录会话、系统定时维护这类来了又走的单元，免得误触发重采
    "{ ss -tlnH 2>/dev/null | awk '{print $4}' | sort -u; "
    "docker ps --format '{{.Names}} {{.Image}}' 2>/dev/null | sort; "
    "systemctl list-units --type=service --state=running --no-legend --plain 2>/dev/null | awk '{print $1}'"
    " | grep -v -E '^(user@|session-|systemd-|getty@|serial-getty@|apt-|packagekit|unattended-|fwupd|man-db|logrotate|fstrim|e2scrub)'"
    " | sort; } | md5sum 2>/dev/null | cut -c1-16"
)

# 网卡黑名单前缀：回环与各类虚拟接口，避免把容器/网桥流量算进来
_VIRTUAL_IFACE_PREFIXES = ("lo", "veth", "docker", "br-", "virbr", "tun", "tap", "kube")


def _parse_cpu(line: str) -> tuple[int, int] | None:
    """解析 /proc/stat 的 cpu 行 → (total, idle_all)。idle_all = idle + iowait。"""
    parts = line.split()
    if len(parts) < 5 or parts[0] != "cpu":
        return None
    nums = [int(x) for x in parts[1:]]
    total = sum(nums)
    idle_all = nums[3] + (nums[4] if len(nums) > 4 else 0)  # idle + iowait
    return total, idle_all


def _parse_net(text: str) -> tuple[int, int]:
    """汇总 /proc/net/dev 中物理网卡的累计 (rx_bytes, tx_bytes)，排除虚拟接口。"""
    rx = tx = 0
    for line in text.splitlines():
        if ":" not in line:
            continue
        iface, rest = line.split(":", 1)
        iface = iface.strip()
        if iface.startswith(_VIRTUAL_IFACE_PREFIXES):
            continue
        cols = rest.split()
        if len(cols) < 9:
            continue
        rx += int(cols[0])   # rx bytes
        tx += int(cols[8])   # tx bytes
    return rx, tx


def _parse_metrics(out: str) -> dict:
    """把两次采样原文差分成瞬时指标。解析失败的项留 None。"""
    segs = [s.strip() for s in out.split("@@@")]
    if len(segs) < 6:
        raise ValueError(f"采集输出段数不足: {len(segs)}")
    cpu1, net1, cpu2, net2, mem, disk = segs[:6]
    gap = max(config.METRICS_SAMPLE_GAP, 1)
    res: dict = {"cpu_pct": None, "mem_pct": None, "disk_pct": None,
                 "net_rx_kbps": None, "net_tx_kbps": None}

    c1, c2 = _parse_cpu(cpu1), _parse_cpu(cpu2)
    if c1 and c2:
        dt = c2[0] - c1[0]
        di = c2[1] - c1[1]
        if dt > 0:
            res["cpu_pct"] = round(max(0.0, min(100.0, (1 - di / dt) * 100)), 1)

    try:
        r1, t1 = _parse_net(net1)
        r2, t2 = _parse_net(net2)
        # 计数器回绕/重启时差为负，丢弃
        if r2 >= r1 and t2 >= t1:
            res["net_rx_kbps"] = round((r2 - r1) / gap / 1024, 1)
            res["net_tx_kbps"] = round((t2 - t1) / gap / 1024, 1)
    except Exception:
        pass

    parts = mem.split()
    if len(parts) >= 3 and parts[0].lower().startswith("mem"):
        total, used = int(parts[1]), int(parts[2])
        if total > 0:
            res["mem_pct"] = round(used * 100 / total, 1)

    dparts = disk.split()
    if len(dparts) >= 5 and dparts[4].endswith("%"):
        res["disk_pct"] = float(dparts[4].rstrip("%"))

    return res


def _parse_fingerprint(out: str) -> str | None:
    """轻量采集输出的第 7 段：服务指纹（16 位十六进制）。取不到返回 None。"""
    segs = out.split("@@@")
    fp = segs[6].strip() if len(segs) > 6 else ""
    return fp if re.fullmatch(r"[0-9a-f]{16}", fp) else None


def collect_metrics_one(server_id: int) -> Metric:
    """轻量采集单台性能指标并落库。失败记 offline 点（各指标 NULL）。

    返回的 Metric 上额外带一个不落库的属性 fingerprint（服务指纹，取不到为 None），
    供 scheduler 判断这台机器上跑的东西有没有变。
    """
    db = SessionLocal()
    try:
        server = db.get(Server, server_id)
        if server is None:
            raise ValueError(f"服务器 {server_id} 不存在")
        fingerprint = None
        try:
            client = _connect_retry(server)
            try:
                out = _run(client, _METRICS_CMD)
            finally:
                client.close()
            vals = _parse_metrics(out)
            fingerprint = _parse_fingerprint(out)
            metric = Metric(server_id=server.id, status="online", **vals)
        except Exception as e:
            # 原因只进日志（不落库）：排查"为什么这台老是断点"时要看
            print(f"[metrics] {server.name} 采集失败: {type(e).__name__}: {e}")
            metric = Metric(server_id=server.id, status="offline")
        metric.fingerprint = fingerprint
        metric.collected_at = datetime.now()
        db.add(metric)
        db.commit()
        db.refresh(metric)
        return metric
    finally:
        db.close()


def collect_metrics_many(server_ids: list[int], max_workers: int = 8) -> list[Metric]:
    """并行轻量采集多台性能指标。"""
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        return list(pool.map(collect_metrics_one, server_ids))

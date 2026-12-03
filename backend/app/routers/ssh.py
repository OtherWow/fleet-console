"""网页 SSH 终端：WebSocket 转发 paramiko 交互式 shell。

- 浏览器 WebSocket 握手无法携带 Authorization 头，故 token 通过 query 传入并在连接内校验。
- 需要 act:servers.ssh 权限（内置"管理员"角色始终放行）。
- 消息协议：
  · 浏览器 → 服务器：文本 JSON {"type":"input","data":"..."} / {"type":"resize","cols":N,"rows":N}
  · 服务器 → 浏览器：二进制帧（终端原始输出）；出错时发送文本 JSON {"type":"error","data":"..."}
"""
import asyncio
import io
import json
import select

import jwt
import paramiko
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from .. import config
from ..auth import effective_perms, is_super_admin
from ..crypto import JWT_SECRET, decrypt
from ..db import Server, SessionLocal, User

router = APIRouter(prefix="/api/servers", tags=["ssh"])

SSH_PERM = "act:servers.ssh"


def _authorize(token: str, server_id: int) -> dict:
    """校验 token 与终端权限，返回连接目标所需字段（在 session 关闭前取出）。"""
    payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])  # 抛 InvalidTokenError
    db = SessionLocal()
    try:
        user = db.get(User, int(payload["sub"]))
        if user is None or not user.is_active:
            raise PermissionError("账号不存在或已停用")
        user.token_role_id = payload.get("arid")
        if not is_super_admin(user, db) and SSH_PERM not in effective_perms(user, db):
            raise PermissionError("当前角色无网页终端权限")
        server = db.get(Server, server_id)
        if server is None:
            raise PermissionError("服务器不存在")
        return {
            "host": server.host, "port": server.port,
            "username": server.username, "auth_type": server.auth_type,
            "secret_enc": server.secret_enc,
        }
    finally:
        db.close()


def _make_client(info: dict) -> paramiko.SSHClient:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    secret = decrypt(info["secret_enc"])
    kwargs = dict(
        hostname=info["host"], port=info["port"], username=info["username"],
        timeout=config.SSH_CONNECT_TIMEOUT, banner_timeout=config.SSH_CONNECT_TIMEOUT,
        auth_timeout=config.SSH_CONNECT_TIMEOUT,
    )
    if info["auth_type"] == "key":
        kwargs["pkey"] = paramiko.PKey.from_private_key(io.StringIO(secret))
    else:
        kwargs["password"] = secret
    client.connect(**kwargs)
    return client


def _recv(chan: paramiko.Channel) -> bytes | None:
    """阻塞至多 0.3s 读取通道；通道关闭返回 None，无数据返回 b''。"""
    try:
        select.select([chan], [], [], 0.3)
    except Exception:
        return None
    if chan.recv_ready():
        try:
            return chan.recv(32768)
        except Exception:
            return None
    if chan.closed or chan.exit_status_ready():
        return None
    return b""


@router.websocket("/{server_id}/ssh")
async def ssh_terminal(
    ws: WebSocket, server_id: int, token: str = "", cols: int = 80, rows: int = 24,
):
    await ws.accept()

    try:
        info = _authorize(token, server_id)
    except jwt.InvalidTokenError:
        await ws.send_text(json.dumps({"type": "error", "data": "凭证无效或已过期，请重新登录"}))
        await ws.close(code=4401)
        return
    except PermissionError as e:
        await ws.send_text(json.dumps({"type": "error", "data": str(e)}))
        await ws.close(code=4403)
        return
    except Exception as e:
        await ws.send_text(json.dumps({"type": "error", "data": f"鉴权失败: {e}"}))
        await ws.close(code=4400)
        return

    loop = asyncio.get_running_loop()
    try:
        client = await loop.run_in_executor(None, _make_client, info)
    except Exception as e:
        await ws.send_text(json.dumps({"type": "error", "data": f"SSH 连接失败: {e}"}))
        await ws.close(code=4502)
        return

    chan = client.invoke_shell(term="xterm-256color", width=max(cols, 1), height=max(rows, 1))
    chan.settimeout(0.0)

    async def pump_output():
        try:
            while True:
                data = await loop.run_in_executor(None, _recv, chan)
                if data is None:
                    break
                if data:
                    await ws.send_bytes(data)
        except Exception:
            pass
        finally:
            try:
                await ws.close()
            except Exception:
                pass

    out_task = asyncio.create_task(pump_output())
    try:
        while True:
            msg = await ws.receive_text()
            try:
                obj = json.loads(msg)
            except Exception:
                continue
            kind = obj.get("type")
            if kind == "input":
                chan.send(obj.get("data", ""))
            elif kind == "resize":
                try:
                    chan.resize_pty(width=int(obj.get("cols", 80)), height=int(obj.get("rows", 24)))
                except Exception:
                    pass
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        out_task.cancel()
        for closer in (chan.close, client.close):
            try:
                closer()
            except Exception:
                pass

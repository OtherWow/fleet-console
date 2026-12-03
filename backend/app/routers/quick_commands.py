"""网页终端的常用命令：全局的或某一台服务器专用的。

这里只存文字。点击后由前端把命令填进终端输入行，要不要回车执行由用户自己决定，
所以命令里不允许换行 / 控制字符（否则填进去的瞬间就会被 shell 执行）。
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..auth import enforce_endpoint
from ..db import QuickCommand, Server, User, get_db
from ..models import QuickCommandReq, QuickCommandResp

router = APIRouter(
    prefix="/api/quick-commands", tags=["quick-commands"],
    dependencies=[Depends(enforce_endpoint)],
)


def _clean(req: QuickCommandReq, db: Session) -> tuple[str, str]:
    name = req.name.strip()
    command = req.command.strip()
    if not name or not command:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "名称和命令都不能为空")
    if any(ord(c) < 32 or ord(c) == 127 for c in command):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "命令只能写一行，不能有换行或控制字符")
    if req.server_id is not None and db.get(Server, req.server_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "服务器不存在")
    return name, command


@router.get("", response_model=list[QuickCommandResp])
def list_quick_commands(server_id: Optional[int] = None, db: Session = Depends(get_db)):
    """全局命令 + 指定服务器的专用命令（不传 server_id 就只有全局的）。"""
    cond = QuickCommand.server_id.is_(None)
    if server_id is not None:
        cond = or_(cond, QuickCommand.server_id == server_id)
    return db.query(QuickCommand).filter(cond).order_by(QuickCommand.sort, QuickCommand.id).all()


@router.post("", response_model=QuickCommandResp)
def create_quick_command(
    req: QuickCommandReq, db: Session = Depends(get_db), user: User = Depends(enforce_endpoint),
):
    name, command = _clean(req, db)
    # 新加的排在最后
    last = db.query(QuickCommand.sort).order_by(QuickCommand.sort.desc()).first()
    row = QuickCommand(
        server_id=req.server_id, name=name, command=command,
        sort=(last[0] + 1) if last else 0, created_by=user.username,
    )
    db.add(row)
    db.commit()
    return row


@router.put("/{cmd_id}", response_model=QuickCommandResp)
def update_quick_command(cmd_id: int, req: QuickCommandReq, db: Session = Depends(get_db)):
    row = db.get(QuickCommand, cmd_id)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "常用命令不存在")
    row.name, row.command = _clean(req, db)
    row.server_id = req.server_id
    db.commit()
    return row


@router.delete("/{cmd_id}")
def delete_quick_command(cmd_id: int, db: Session = Depends(get_db)):
    row = db.get(QuickCommand, cmd_id)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "常用命令不存在")
    db.delete(row)
    db.commit()
    return {"ok": True}

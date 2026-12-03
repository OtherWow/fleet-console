"""登录 / 当前用户 / 切换激活角色 / 修改密码。"""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..auth import (
    create_token, effective_perms, get_active_role, get_current_user,
    hash_password, user_role_ids, verify_password,
)
from ..db import Role, User, get_db
from ..models import ChangePasswordReq, LoginReq, RoleBrief, SwitchRoleReq, TokenResp

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _token_resp(user: User, db: Session, token: str = "") -> TokenResp:
    active = get_active_role(user, db)
    role_ids = user_role_ids(user, db)
    roles = [
        RoleBrief(id=r.id, name=r.name)
        for r in db.query(Role).filter(Role.id.in_(role_ids)).order_by(Role.id).all()
    ] if role_ids else []
    return TokenResp(
        token=token,
        username=user.username,
        role=active.name if active else "-",
        active_role_id=active.id if active else None,
        roles=roles,
        permissions=sorted(effective_perms(user, db)),
        must_change_password=user.must_change_password,
    )


@router.post("/login", response_model=TokenResp)
def login(req: LoginReq, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == req.username).first()
    if user is None or not verify_password(req.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "用户名或密码错误")
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "账号已停用")
    return _token_resp(user, db, token=create_token(user))


@router.get("/me", response_model=TokenResp)
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _token_resp(user, db)


@router.post("/switch-role", response_model=TokenResp)
def switch_role(
    req: SwitchRoleReq,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """切换当前激活角色：签发携带新角色的 token，权限立即按新角色计算。"""
    if req.role_id not in user_role_ids(user, db):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "你没有该角色")
    user.active_role_id = req.role_id
    user.token_role_id = req.role_id
    db.add(user)
    db.commit()
    return _token_resp(user, db, token=create_token(user, active_role_id=req.role_id))


@router.post("/change-password")
def change_password(
    req: ChangePasswordReq,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(req.old_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "原密码错误")
    user.password_hash = hash_password(req.new_password)
    user.must_change_password = False
    db.add(user)
    db.commit()
    return {"ok": True}

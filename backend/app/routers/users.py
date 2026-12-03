"""用户管理（多角色）。"""
import json

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..auth import (
    all_perm_codes, effective_perms, enforce_endpoint, get_active_role,
    hash_password, user_role_ids,
)
from ..db import Role, User, UserRole, get_db
from ..models import UserCreate, UserResp, UserUpdate

router = APIRouter(
    prefix="/api/users", tags=["users"],
    dependencies=[Depends(enforce_endpoint)],
)


def _resp(db: Session, user: User) -> UserResp:
    rids = user_role_ids(user, db)
    roles = db.query(Role).filter(Role.id.in_(rids)).order_by(Role.id).all() if rids else []
    active = get_active_role(user, db)
    return UserResp(
        id=user.id, username=user.username,
        role_ids=[r.id for r in roles],
        role_names=[r.name for r in roles],
        active_role_id=active.id if active else None,
        active_role_name=active.name if active else "-",
        perm_allow=json.loads(user.perm_allow_json or "[]"),
        perm_deny=json.loads(user.perm_deny_json or "[]"),
        effective_permissions=sorted(effective_perms(user, db)),
        is_active=user.is_active, created_at=user.created_at,
    )


def _validate_perms(db: Session, perms: list[str]) -> list[str]:
    invalid = set(perms) - all_perm_codes(db)
    if invalid:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"未知权限: {', '.join(invalid)}")
    return perms


def _validate_roles(db: Session, role_ids: list[int]) -> list[Role]:
    if not role_ids:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "至少需要一个角色")
    roles = db.query(Role).filter(Role.id.in_(role_ids)).all()
    if len(roles) != len(set(role_ids)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "存在无效角色")
    return roles


def _set_user_roles(db: Session, user: User, role_ids: list[int]) -> None:
    """重设用户角色集合；激活角色不在新集合时自动切到第一个。"""
    db.query(UserRole).filter(UserRole.user_id == user.id).delete()
    for rid in dict.fromkeys(role_ids):  # 去重保序
        db.add(UserRole(user_id=user.id, role_id=rid))
    if user.active_role_id not in role_ids:
        user.active_role_id = role_ids[0]
    db.add(user)


@router.get("", response_model=list[UserResp])
def list_users(db: Session = Depends(get_db)):
    return [_resp(db, u) for u in db.query(User).order_by(User.id).all()]


@router.post("", response_model=UserResp)
def create_user(req: UserCreate, db: Session = Depends(get_db)):
    if db.query(User).filter(User.username == req.username).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "用户名已存在")
    _validate_roles(db, req.role_ids)
    user = User(
        username=req.username,
        password_hash=hash_password(req.password),
        active_role_id=req.role_ids[0],
    )
    db.add(user)
    db.flush()
    _set_user_roles(db, user, req.role_ids)
    db.commit()
    db.refresh(user)
    return _resp(db, user)


@router.put("/{user_id}", response_model=UserResp)
def update_user(
    user_id: int, req: UserUpdate,
    db: Session = Depends(get_db),
    me: User = Depends(enforce_endpoint),
):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "用户不存在")
    if req.password is not None:
        user.password_hash = hash_password(req.password)
    if req.role_ids is not None:
        roles = _validate_roles(db, req.role_ids)
        if user.username == "admin" and not any(
                r.is_builtin and r.name == "管理员" for r in roles):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "admin 必须保留管理员角色")
        _set_user_roles(db, user, req.role_ids)
    if req.perm_allow is not None:
        user.perm_allow_json = json.dumps(_validate_perms(db, req.perm_allow), ensure_ascii=False)
    if req.perm_deny is not None:
        if user.username == "admin" and req.perm_deny:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "不能限制 admin 的权限")
        user.perm_deny_json = json.dumps(_validate_perms(db, req.perm_deny), ensure_ascii=False)
    if req.is_active is not None:
        if user.id == me.id and not req.is_active:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "不能停用自己")
        user.is_active = req.is_active
    db.add(user)
    db.commit()
    db.refresh(user)
    return _resp(db, user)


@router.delete("/{user_id}")
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    me: User = Depends(enforce_endpoint),
):
    if user_id == me.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "不能删除自己")
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "用户不存在")
    if user.username == "admin":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "不能删除 admin")
    db.query(UserRole).filter(UserRole.user_id == user_id).delete()
    db.delete(user)
    db.commit()
    return {"ok": True}

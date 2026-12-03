"""角色与权限管理（需 role:manage 权限）。"""
import json

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..auth import all_perm_codes, enforce_endpoint
from ..db import Role, User, UserRole, get_db
from ..models import RoleCreate, RoleResp, RoleUpdate

router = APIRouter(
    prefix="/api/roles", tags=["roles"],
    dependencies=[Depends(enforce_endpoint)],
)


def _resp(db: Session, role: Role) -> RoleResp:
    return RoleResp(
        id=role.id, name=role.name, description=role.description,
        is_builtin=role.is_builtin,
        permissions=json.loads(role.permissions_json or "[]"),
        user_count=db.query(UserRole).filter(UserRole.role_id == role.id).count(),
    )


def _validate_perms(db: Session, perms: list[str]) -> list[str]:
    invalid = set(perms) - all_perm_codes(db)
    if invalid:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"未知权限: {', '.join(invalid)}")
    return perms


@router.get("", response_model=list[RoleResp])
def list_roles(db: Session = Depends(get_db)):
    return [_resp(db, r) for r in db.query(Role).order_by(Role.id).all()]


@router.post("", response_model=RoleResp)
def create_role(req: RoleCreate, db: Session = Depends(get_db)):
    if db.query(Role).filter(Role.name == req.name).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "角色名已存在")
    role = Role(
        name=req.name, description=req.description,
        permissions_json=json.dumps(_validate_perms(db, req.permissions), ensure_ascii=False),
    )
    db.add(role)
    db.commit()
    db.refresh(role)
    return _resp(db, role)


@router.put("/{role_id}", response_model=RoleResp)
def update_role(role_id: int, req: RoleUpdate, db: Session = Depends(get_db)):
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "角色不存在")
    if role.is_builtin and role.name == "管理员":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "管理员角色已锁定，不可修改")
    if req.name is not None and req.name != role.name:
        if role.is_builtin:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "内置角色不可改名")
        if db.query(Role).filter(Role.name == req.name).first():
            raise HTTPException(status.HTTP_409_CONFLICT, "角色名已存在")
        role.name = req.name
    if req.description is not None:
        role.description = req.description
    if req.permissions is not None:
        role.permissions_json = json.dumps(_validate_perms(db, req.permissions), ensure_ascii=False)
    db.add(role)
    db.commit()
    db.refresh(role)
    return _resp(db, role)


@router.delete("/{role_id}")
def delete_role(role_id: int, db: Session = Depends(get_db)):
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "角色不存在")
    if role.is_builtin:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "内置角色不可删除")
    in_use = db.query(UserRole).filter(UserRole.role_id == role_id).count()
    if in_use:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"仍有 {in_use} 个用户使用该角色，请先调整")
    db.delete(role)
    db.commit()
    return {"ok": True}

"""权限管理：页面/动作/接口 节点 CRUD（接口鉴权由 enforce_endpoint 动态控制）。"""
import json

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from typing import Optional

from ..auth import enforce_endpoint
from ..db import PermAction, PermEndpoint, PermPage, Role, User, get_db

router = APIRouter(
    prefix="/api/perms", tags=["perms"],
    dependencies=[Depends(enforce_endpoint)],
)

METHODS = r"^(GET|POST|PUT|DELETE|PATCH|\*)$"  # * 表示任意方法


class EndpointItem(BaseModel):
    method: str = Field(pattern=METHODS)
    path: str = Field(min_length=1, max_length=190)  # 支持通配符 *，如 /api/servers/*


class PageReq(BaseModel):
    code: str = Field(min_length=1, max_length=64, pattern=r"^page:[\w.-]+$")
    name: str = Field(min_length=1, max_length=64)
    path: str = ""
    sort: int = 0
    endpoints: list[EndpointItem] = []


class PageUpdateReq(BaseModel):
    name: Optional[str] = None
    path: Optional[str] = None
    sort: Optional[int] = None
    endpoints: Optional[list[EndpointItem]] = None  # 传入则整体替换


class ActionReq(BaseModel):
    page_id: int
    code: str = Field(min_length=1, max_length=64, pattern=r"^act:[\w.-]+$")
    name: str = Field(min_length=1, max_length=64)
    endpoints: list[EndpointItem] = []


class ActionUpdateReq(BaseModel):
    name: Optional[str] = None
    endpoints: Optional[list[EndpointItem]] = None  # 传入则整体替换


def _replace_endpoints(db: Session, owner_type: str, owner_id: int, items: list[EndpointItem]) -> None:
    """整体替换某节点下的接口挂载（去重）。"""
    db.query(PermEndpoint).filter(
        PermEndpoint.owner_type == owner_type, PermEndpoint.owner_id == owner_id).delete()
    seen: set[tuple[str, str]] = set()
    for item in items:
        key = (item.method, item.path)
        if key in seen:
            continue
        seen.add(key)
        db.add(PermEndpoint(
            owner_type=owner_type, owner_id=owner_id,
            method=item.method, path=item.path,
        ))


class EndpointReq(BaseModel):
    owner_type: str = Field(pattern="^(page|action)$")
    owner_id: int
    method: str = Field(pattern=METHODS)
    path: str = Field(min_length=1, max_length=190)


def _ep_dict(ep: PermEndpoint) -> dict:
    return {"id": ep.id, "method": ep.method, "path": ep.path}


@router.get("/tree")
def perm_tree(db: Session = Depends(get_db)):
    """完整权限树：页面 → 动作 → 各自挂载的接口。"""
    eps = db.query(PermEndpoint).all()
    page_eps: dict[int, list] = {}
    action_eps: dict[int, list] = {}
    for ep in eps:
        target = page_eps if ep.owner_type == "page" else action_eps
        target.setdefault(ep.owner_id, []).append(_ep_dict(ep))

    pages = []
    for page in db.query(PermPage).order_by(PermPage.sort, PermPage.id).all():
        actions = [
            {
                "id": a.id, "code": a.code, "name": a.name,
                "endpoints": action_eps.get(a.id, []),
            }
            for a in db.query(PermAction)
            .filter(PermAction.page_id == page.id)
            .order_by(PermAction.sort, PermAction.id).all()
        ]
        pages.append({
            "id": page.id, "code": page.code, "name": page.name,
            "path": page.path, "sort": page.sort,
            "endpoints": page_eps.get(page.id, []),
            "actions": actions,
        })
    return {"pages": pages}


# ---------- 页面 ----------
@router.post("/pages")
def create_page(req: PageReq, db: Session = Depends(get_db)):
    if db.query(PermPage).filter(PermPage.code == req.code).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "页面 code 已存在")
    page = PermPage(code=req.code, name=req.name, path=req.path, sort=req.sort)
    db.add(page)
    db.flush()
    _replace_endpoints(db, "page", page.id, req.endpoints)
    db.commit()
    return {"ok": True, "id": page.id}


@router.put("/pages/{page_id}")
def update_page(page_id: int, req: PageUpdateReq, db: Session = Depends(get_db)):
    page = db.get(PermPage, page_id)
    if page is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "页面不存在")
    if req.name is not None:
        page.name = req.name
    if req.path is not None:
        page.path = req.path
    if req.sort is not None:
        page.sort = req.sort
    if req.endpoints is not None:
        _replace_endpoints(db, "page", page.id, req.endpoints)
    db.add(page)
    db.commit()
    return {"ok": True}


@router.delete("/pages/{page_id}")
def delete_page(page_id: int, db: Session = Depends(get_db)):
    page = db.get(PermPage, page_id)
    if page is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "页面不存在")
    action_ids = [a.id for a in db.query(PermAction).filter(PermAction.page_id == page_id).all()]
    removed_codes = {page.code} | {
        a.code for a in db.query(PermAction).filter(PermAction.page_id == page_id).all()
    }
    # 级联删除动作与接口挂载
    if action_ids:
        db.query(PermEndpoint).filter(
            PermEndpoint.owner_type == "action", PermEndpoint.owner_id.in_(action_ids)).delete()
        db.query(PermAction).filter(PermAction.page_id == page_id).delete()
    db.query(PermEndpoint).filter(
        PermEndpoint.owner_type == "page", PermEndpoint.owner_id == page_id).delete()
    db.delete(page)
    _strip_codes_from_grants(db, removed_codes)
    db.commit()
    return {"ok": True}


# ---------- 动作 ----------
@router.post("/actions")
def create_action(req: ActionReq, db: Session = Depends(get_db)):
    if db.get(PermPage, req.page_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "所属页面不存在")
    if db.query(PermAction).filter(PermAction.code == req.code).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "动作 code 已存在")
    action = PermAction(page_id=req.page_id, code=req.code, name=req.name)
    db.add(action)
    db.flush()
    _replace_endpoints(db, "action", action.id, req.endpoints)
    db.commit()
    return {"ok": True, "id": action.id}


@router.put("/actions/{action_id}")
def update_action(action_id: int, req: ActionUpdateReq, db: Session = Depends(get_db)):
    action = db.get(PermAction, action_id)
    if action is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "动作不存在")
    if req.name is not None:
        action.name = req.name
    if req.endpoints is not None:
        _replace_endpoints(db, "action", action.id, req.endpoints)
    db.add(action)
    db.commit()
    return {"ok": True}


@router.delete("/actions/{action_id}")
def delete_action(action_id: int, db: Session = Depends(get_db)):
    action = db.get(PermAction, action_id)
    if action is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "动作不存在")
    db.query(PermEndpoint).filter(
        PermEndpoint.owner_type == "action", PermEndpoint.owner_id == action_id).delete()
    code = action.code
    db.delete(action)
    _strip_codes_from_grants(db, {code})
    db.commit()
    return {"ok": True}


# ---------- 接口挂载 ----------
@router.post("/endpoints")
def create_endpoint(req: EndpointReq, db: Session = Depends(get_db)):
    owner = db.get(PermPage if req.owner_type == "page" else PermAction, req.owner_id)
    if owner is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "归属节点不存在")
    dup = db.query(PermEndpoint).filter(
        PermEndpoint.owner_type == req.owner_type,
        PermEndpoint.owner_id == req.owner_id,
        PermEndpoint.method == req.method,
        PermEndpoint.path == req.path,
    ).first()
    if dup:
        raise HTTPException(status.HTTP_409_CONFLICT, "该接口已挂载在此节点")
    ep = PermEndpoint(
        owner_type=req.owner_type, owner_id=req.owner_id,
        method=req.method, path=req.path,
    )
    db.add(ep)
    db.commit()
    return {"ok": True, "id": ep.id}


@router.delete("/endpoints/{endpoint_id}")
def delete_endpoint(endpoint_id: int, db: Session = Depends(get_db)):
    ep = db.get(PermEndpoint, endpoint_id)
    if ep is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "接口挂载不存在")
    db.delete(ep)
    db.commit()
    return {"ok": True}


def _strip_codes_from_grants(db: Session, codes: set[str]) -> None:
    """节点删除后，从角色与用户的授权里清掉失效 code。"""
    for role in db.query(Role).all():
        perms = json.loads(role.permissions_json or "[]")
        cleaned = [p for p in perms if p not in codes]
        if len(cleaned) != len(perms):
            role.permissions_json = json.dumps(cleaned, ensure_ascii=False)
            db.add(role)
    for user in db.query(User).all():
        for attr in ("perm_allow_json", "perm_deny_json"):
            perms = json.loads(getattr(user, attr) or "[]")
            cleaned = [p for p in perms if p not in codes]
            if len(cleaned) != len(perms):
                setattr(user, attr, json.dumps(cleaned, ensure_ascii=False))
                db.add(user)

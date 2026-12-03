"""JWT 认证 + bcrypt 密码哈希 + 权限点鉴权。

生效权限 = (角色权限 ∪ 个人额外允许) − 个人明确拒绝。
内置"管理员"角色始终拥有全部权限。
"""
import json
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from . import config
from .crypto import JWT_SECRET
from .db import PermAction, PermEndpoint, PermPage, Role, User, UserRole, get_db

_bearer = HTTPBearer(auto_error=False)


def user_role_ids(user: User, db: Session) -> list[int]:
    """用户拥有的全部角色 id。"""
    return [ur.role_id for ur in db.query(UserRole).filter(UserRole.user_id == user.id).all()]


def get_active_role(user: User, db: Session) -> Role | None:
    """当前激活角色：token 指定的优先（get_current_user 已写入 token_role_id），
    需仍在用户角色列表内；否则回退到 users.active_role_id。"""
    owned = set(user_role_ids(user, db))
    candidates = [getattr(user, "token_role_id", None), user.active_role_id]
    for rid in candidates:
        if rid and rid in owned:
            return db.get(Role, rid)
    return None


def all_perm_codes(db: Session) -> set[str]:
    """当前系统全部权限节点码（页面+动作）。"""
    codes = {row[0] for row in db.query(PermPage.code).all()}
    codes |= {row[0] for row in db.query(PermAction.code).all()}
    return codes


def is_super_admin(user: User, db: Session) -> bool:
    """当前激活角色为内置"管理员"时：全权限 + 未挂载接口豁免。
    （多角色用户切到其他角色时不享受豁免——所见即当前角色。）"""
    role = get_active_role(user, db)
    return bool(role and role.is_builtin and role.name == "管理员")


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode(), bcrypt.gensalt()).decode()


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode(), hashed.encode())
    except ValueError:
        return False


def create_token(user: User, active_role_id: int | None = None) -> str:
    payload = {
        "sub": str(user.id),
        "username": user.username,
        "arid": active_role_id or user.active_role_id,  # 激活角色随 token
        "exp": datetime.now(timezone.utc) + timedelta(hours=config.TOKEN_EXPIRE_HOURS),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def effective_perms(user: User, db: Session) -> set[str]:
    """生效权限 =（当前激活角色权限 ∪ 个人允许）− 个人拒绝。只看激活角色。"""
    if is_super_admin(user, db):
        return all_perm_codes(db)  # 激活管理员角色时动态拥有全部节点
    role = get_active_role(user, db)
    base = set(json.loads(role.permissions_json)) if role else set()
    allow = set(json.loads(user.perm_allow_json or "[]"))
    deny = set(json.loads(user.perm_deny_json or "[]"))
    return (base | allow) - deny


def get_current_user(
    cred: HTTPAuthorizationCredentials = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    if cred is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "未登录")
    try:
        payload = jwt.decode(cred.credentials, JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "登录已过期，请重新登录")
    except jwt.InvalidTokenError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "无效凭证")
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "账号不存在或已停用")
    user.token_role_id = payload.get("arid")  # token 携带的激活角色
    return user


def _endpoint_matches(ep: PermEndpoint, method: str, path_template: str, real_path: str) -> bool:
    """挂载记录是否命中当前请求：方法支持 *，路径支持通配符 *（匹配任意字符含 /）。"""
    import fnmatch

    if ep.method != "*" and ep.method != method:
        return False
    if ep.path == path_template or ep.path == real_path:
        return True
    if "*" in ep.path:
        return fnmatch.fnmatchcase(path_template, ep.path) or fnmatch.fnmatchcase(real_path, ep.path)
    return False


def enforce_endpoint(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    """动态接口鉴权：按 (method, 路由模板/实际路径) 查挂载节点，支持通配符。

    - 接口挂在多个节点下时，拥有任一节点权限即放行
    - 未挂载的接口默认拒绝（仅内置"管理员"角色可访问）
    """
    if is_super_admin(user, db):
        return user
    route = request.scope.get("route")
    path_template = getattr(route, "path", request.url.path)
    real_path = request.url.path
    rows = [
        ep for ep in db.query(PermEndpoint).all()
        if _endpoint_matches(ep, request.method, path_template, real_path)
    ]
    if not rows:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "接口未挂载权限节点，默认拒绝")
    owner_codes: set[str] = set()
    for ep in rows:
        if ep.owner_type == "page":
            page = db.get(PermPage, ep.owner_id)
            if page:
                owner_codes.add(page.code)
        else:
            action = db.get(PermAction, ep.owner_id)
            if action:
                owner_codes.add(action.code)
    if owner_codes & effective_perms(user, db):
        return user
    raise HTTPException(status.HTTP_403_FORBIDDEN, "权限不足")


def ensure_default_admin(db: Session) -> None:
    """无任何用户时创建默认 admin（管理员角色），随机密码打印到控制台。"""
    if db.query(User).count() > 0:
        return
    admin_role = db.query(Role).filter(Role.name == "管理员").first()
    initial_password = secrets.token_urlsafe(9)
    admin = User(
        username="admin",
        password_hash=hash_password(initial_password),
        role="admin",
        role_id=admin_role.id if admin_role else None,
        active_role_id=admin_role.id if admin_role else None,
        must_change_password=True,
    )
    db.add(admin)
    db.flush()
    if admin_role:
        db.add(UserRole(user_id=admin.id, role_id=admin_role.id))
    db.commit()
    print("=" * 60, flush=True)
    print("  已创建默认管理员账号", flush=True)
    print("  用户名: admin", flush=True)
    print(f"  初始密码: {initial_password}", flush=True)
    print("  首次登录后将强制要求修改密码", flush=True)
    print("=" * 60, flush=True)

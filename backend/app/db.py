"""数据库：SQLAlchemy + MySQL，启动时自动建库建表。"""
from datetime import datetime

import pymysql
from sqlalchemy import (
    Boolean, DateTime, Float, Integer, String, Text, ForeignKey, create_engine,
)
from sqlalchemy.dialects.mysql import MEDIUMTEXT
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from . import config


def _ensure_database():
    """库不存在则创建（utf8mb4）。"""
    conn = pymysql.connect(
        host=config.DB_HOST, port=config.DB_PORT,
        user=config.DB_USER, password=config.DB_PASSWORD,
        connect_timeout=10,
    )
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"CREATE DATABASE IF NOT EXISTS `{config.DB_NAME}` "
                "DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
        conn.commit()
    finally:
        conn.close()


_ensure_database()

# 密码可能含 # 等特殊字符，用 connect_args 传递，绕开 URL 编码
engine = create_engine(
    f"mysql+pymysql://{config.DB_USER}@{config.DB_HOST}:{config.DB_PORT}/{config.DB_NAME}?charset=utf8mb4",
    connect_args={"password": config.DB_PASSWORD},
    pool_pre_ping=True,
    pool_recycle=3600,
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class PermPage(Base):
    """权限节点：菜单页面。"""
    __tablename__ = "perm_pages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)  # 如 page:servers
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    path: Mapped[str] = mapped_column(String(128), default="")  # 前端路由
    sort: Mapped[int] = mapped_column(Integer, default=0)


class PermAction(Base):
    """权限节点：页面下的动作（控制按钮/操作）。"""
    __tablename__ = "perm_actions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    page_id: Mapped[int] = mapped_column(ForeignKey("perm_pages.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)  # 如 act:servers.collect
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class PermEndpoint(Base):
    """API 接口挂载：归属页面或动作，请求按 (method, 路由模板) 匹配鉴权。"""
    __tablename__ = "perm_endpoints"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_type: Mapped[str] = mapped_column(String(8), nullable=False)  # page / action
    owner_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    method: Mapped[str] = mapped_column(String(8), nullable=False)  # GET/POST/PUT/DELETE
    path: Mapped[str] = mapped_column(String(190), nullable=False, index=True)  # FastAPI 路由模板


class Role(Base):
    __tablename__ = "roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    description: Mapped[str] = mapped_column(String(255), default="")
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=False)  # 内置角色不可删除
    permissions_json: Mapped[str] = mapped_column(Text, default="[]")  # 权限 key 列表
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False, default="viewer")  # 旧字段，已由多角色取代
    role_id: Mapped[int] = mapped_column(Integer, nullable=True)  # 旧字段，已由 user_roles 取代
    active_role_id: Mapped[int] = mapped_column(Integer, nullable=True)  # 当前激活角色（权限只按它计算）
    perm_allow_json: Mapped[str] = mapped_column(Text, default="[]")  # 个人额外允许的权限
    perm_deny_json: Mapped[str] = mapped_column(Text, default="[]")  # 个人明确拒绝的权限
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)


class UserRole(Base):
    """用户-角色 多对多。"""
    __tablename__ = "user_roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id", ondelete="CASCADE"), index=True)


class Server(Base):
    __tablename__ = "servers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    host: Mapped[str] = mapped_column(String(128), nullable=False)
    provider: Mapped[str] = mapped_column(String(64), default="")  # 厂商：腾讯云/阿里云/AWS…
    region: Mapped[str] = mapped_column(String(64), default="")  # 地区：东京/香港/上海…
    port: Mapped[int] = mapped_column(Integer, default=22)
    username: Mapped[str] = mapped_column(String(64), default="root")
    auth_type: Mapped[str] = mapped_column(String(16), default="password")  # password / key
    secret_enc: Mapped[str] = mapped_column(Text, nullable=False)  # Fernet 加密后的密码或私钥
    tags: Mapped[str] = mapped_column(String(255), default="")  # 逗号分隔
    note: Mapped[str] = mapped_column(Text, default="")  # 手动业务备注
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)


class Snapshot(Base):
    __tablename__ = "snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("servers.id", ondelete="CASCADE"), index=True)
    collected_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)
    status: Mapped[str] = mapped_column(String(16), default="online")  # online / offline / error
    summary_json: Mapped[str] = mapped_column(Text, default="{}")  # 结构化摘要
    raw_json: Mapped[str] = mapped_column(  # 完整采集原文，可能很大
        Text().with_variant(MEDIUMTEXT(), "mysql"), default="{}")
    error: Mapped[str] = mapped_column(Text, default="")


class Metric(Base):
    """性能趋势窄表：定时轻量采集的时序指标，每条仅几十字节，可长期保留。

    与 Snapshot（完整原文快照）分离：趋势图只查这里，密集写入不会撑爆库。
    net_rx/tx 为差分算得的瞬时速率（KB/s），cpu/mem/disk 为百分比。
    离线/采集失败的点 status=offline，各指标为 NULL（图上断点）。
    """
    __tablename__ = "metrics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("servers.id", ondelete="CASCADE"), index=True)
    collected_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)
    status: Mapped[str] = mapped_column(String(16), default="online")  # online / offline
    cpu_pct: Mapped[float] = mapped_column(Float, nullable=True)
    mem_pct: Mapped[float] = mapped_column(Float, nullable=True)
    disk_pct: Mapped[float] = mapped_column(Float, nullable=True)
    net_rx_kbps: Mapped[float] = mapped_column(Float, nullable=True)
    net_tx_kbps: Mapped[float] = mapped_column(Float, nullable=True)


class ServiceOpLog(Base):
    """服务运维操作记录：谁在什么时候对哪台机器的哪个服务做了什么、结果如何。

    只记重启 / 停止 / 启动这类会改动服务器的操作，看日志不记。
    不设外键：服务器被删掉之后记录仍然保留。
    """
    __tablename__ = "service_op_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    server_id: Mapped[int] = mapped_column(Integer, index=True)
    server_name: Mapped[str] = mapped_column(String(128), default="")
    username: Mapped[str] = mapped_column(String(64), default="")
    kind: Mapped[str] = mapped_column(String(16), default="")
    service: Mapped[str] = mapped_column(String(160), default="")
    action: Mapped[str] = mapped_column(String(16), default="")
    ok: Mapped[bool] = mapped_column(Boolean, default=False)
    state: Mapped[str] = mapped_column(String(64), default="")  # 操作后的状态（active / running / exited…）
    output: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)


class QuickCommand(Base):
    """网页终端的常用命令：点一下填进终端输入行，省得每次手敲。

    server_id 为空表示全局（所有服务器的终端里都能看到），否则只属于那一台。
    """
    __tablename__ = "quick_commands"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    server_id: Mapped[int] = mapped_column(
        ForeignKey("servers.id", ondelete="CASCADE"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    command: Mapped[str] = mapped_column(Text, nullable=False)
    sort: Mapped[int] = mapped_column(Integer, default=0)
    created_by: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)


# 第一次建表时预置的全局常用命令（之后用户删改都不会再补回来）
_SEED_QUICK_COMMANDS = [
    ("磁盘占用", "df -h"),
    ("内存占用", "free -h"),
    ("最占资源的进程", "top -bn1 | head -20"),
    ("监听端口", "ss -tlnp"),
    ("Docker 容器", "docker ps -a"),
    ("容器资源占用", "docker stats --no-stream"),
    ("失败的系统服务", "systemctl --failed"),
    ("当前目录各项大小", "du -sh * | sort -h"),
]


def init_db():
    from sqlalchemy import inspect

    fresh_quick = not inspect(engine).has_table(QuickCommand.__tablename__)
    Base.metadata.create_all(engine)
    _migrate()
    if fresh_quick:
        with SessionLocal() as db:
            for i, (name, command) in enumerate(_SEED_QUICK_COMMANDS):
                db.add(QuickCommand(name=name, command=command, sort=i, created_by="系统预置"))
            db.commit()


def _migrate():
    """轻量迁移：为已存在的表补充新增列，并种子化权限节点与内置角色。"""
    from sqlalchemy import text

    with engine.begin() as conn:
        cols = {row[0] for row in conn.execute(text("SHOW COLUMNS FROM servers"))}
        if "provider" not in cols:
            conn.execute(text(
                "ALTER TABLE servers ADD COLUMN provider VARCHAR(64) NOT NULL DEFAULT '' AFTER host"))
        if "region" not in cols:
            conn.execute(text(
                "ALTER TABLE servers ADD COLUMN region VARCHAR(64) NOT NULL DEFAULT '' AFTER provider"))

        ucols = {row[0] for row in conn.execute(text("SHOW COLUMNS FROM users"))}
        if "role_id" not in ucols:
            conn.execute(text("ALTER TABLE users ADD COLUMN role_id INT NULL AFTER role"))
        if "active_role_id" not in ucols:
            conn.execute(text("ALTER TABLE users ADD COLUMN active_role_id INT NULL AFTER role_id"))
        if "perm_allow_json" not in ucols:
            conn.execute(text("ALTER TABLE users ADD COLUMN perm_allow_json TEXT AFTER active_role_id"))
        if "perm_deny_json" not in ucols:
            conn.execute(text("ALTER TABLE users ADD COLUMN perm_deny_json TEXT AFTER perm_allow_json"))

    db = SessionLocal()
    try:
        _seed_perm_nodes(db)
        _ensure_perm_nodes(db)
        _seed_roles(db)
        _migrate_legacy_codes(db)
        _migrate_multi_roles(db)
    finally:
        db.close()


def _ensure_perm_nodes(db):
    """幂等补齐 SEED_PAGES 中缺失的页面/动作（含其接口挂载）。

    用于已存在的数据库在新增内置权限节点（如 act:servers.ssh）后补种，
    只新增缺失项，不改动/删除用户在权限页里的既有节点。
    """
    import json

    from .permissions import SEED_PAGES

    def _ensure_ep(owner_type: str, owner_id: int, method: str, ep_path: str) -> bool:
        """接口挂载不存在则补，返回是否有新增。"""
        exists = (
            db.query(PermEndpoint)
            .filter(
                PermEndpoint.owner_type == owner_type,
                PermEndpoint.owner_id == owner_id,
                PermEndpoint.method == method,
                PermEndpoint.path == ep_path,
            )
            .first()
        )
        if exists is None:
            db.add(PermEndpoint(owner_type=owner_type, owner_id=owner_id, method=method, path=ep_path))
            return True
        return False

    changed = False
    for code, name, path, sort, page_eps, actions in SEED_PAGES:
        page = db.query(PermPage).filter(PermPage.code == code).first()
        if page is None:
            page = PermPage(code=code, name=name, path=path, sort=sort)
            db.add(page)
            db.flush()
            changed = True
        # 页面级接口：新旧页面都补齐缺失挂载（如后续新增的 metrics 接口）
        for method, ep_path in page_eps:
            if _ensure_ep("page", page.id, method, ep_path):
                changed = True
        for a_code, a_name, a_eps in actions:
            action = db.query(PermAction).filter(PermAction.code == a_code).first()
            if action is None:
                action = PermAction(page_id=page.id, code=a_code, name=a_name)
                db.add(action)
                db.flush()
                changed = True
            for method, ep_path in a_eps:
                if _ensure_ep("action", action.id, method, ep_path):
                    changed = True
    if changed:
        db.commit()

    # 高危但用户已选择默认下放：给内置"操作员"补上网页终端权限（仅补一次，管理员始终动态全权限）
    ops = db.query(Role).filter(Role.name == "操作员", Role.is_builtin.is_(True)).first()
    if ops:
        perms = json.loads(ops.permissions_json or "[]")
        if "act:servers.ssh" not in perms:
            perms.append("act:servers.ssh")
            ops.permissions_json = json.dumps(perms, ensure_ascii=False)
            db.add(ops)
            db.commit()


def _migrate_multi_roles(db):
    """把单角色 role_id 迁移到 user_roles 多对多，并设置激活角色。"""
    for user in db.query(User).all():
        has_rows = db.query(UserRole).filter(UserRole.user_id == user.id).count() > 0
        if not has_rows and user.role_id:
            db.add(UserRole(user_id=user.id, role_id=user.role_id))
        if user.active_role_id is None and user.role_id:
            user.active_role_id = user.role_id
            db.add(user)
    db.commit()


def _seed_perm_nodes(db):
    """首次启动种子化 页面/动作/接口 权限节点。"""
    from .permissions import SEED_PAGES

    if db.query(PermPage).count() > 0:
        return
    for code, name, path, sort, page_eps, actions in SEED_PAGES:
        page = PermPage(code=code, name=name, path=path, sort=sort)
        db.add(page)
        db.flush()
        for method, ep_path in page_eps:
            db.add(PermEndpoint(owner_type="page", owner_id=page.id, method=method, path=ep_path))
        for a_code, a_name, a_eps in actions:
            action = PermAction(page_id=page.id, code=a_code, name=a_name)
            db.add(action)
            db.flush()
            for method, ep_path in a_eps:
                db.add(PermEndpoint(owner_type="action", owner_id=action.id, method=method, path=ep_path))
    db.commit()


def _seed_roles(db):
    """种子化内置角色 + 把旧 role 字符串映射到 role_id。"""
    import json

    if db.query(Role).count() == 0:
        builtin = [
            ("管理员", "全部权限（内置，不可修改）", []),  # 管理员动态获得全部权限
            ("操作员", "可采集、改备注（内置）", ["page:servers", "act:servers.collect", "act:servers.note"]),
            ("只读", "仅查看（内置）", ["page:servers"]),
        ]
        for name, desc, perms in builtin:
            db.add(Role(name=name, description=desc, is_builtin=True,
                        permissions_json=json.dumps(perms, ensure_ascii=False)))
        db.commit()
    name_to_id = {r.name: r.id for r in db.query(Role).all()}
    old_map = {"admin": "管理员", "operator": "操作员", "viewer": "只读"}
    for user in db.query(User).filter(User.role_id.is_(None)).all():
        user.role_id = name_to_id.get(old_map.get(user.role, "只读"), name_to_id["只读"])
        user.perm_allow_json = user.perm_allow_json or "[]"
        user.perm_deny_json = user.perm_deny_json or "[]"
        db.add(user)
    db.commit()


def _migrate_legacy_codes(db):
    """把角色/用户里的旧平铺权限码（server:view 等）转换为新节点码。"""
    import json

    from .permissions import LEGACY_MAP

    def convert(codes: list[str]) -> list[str] | None:
        if not any(c in LEGACY_MAP for c in codes):
            return None  # 无旧码，无需转换
        result: list[str] = []
        for c in codes:
            result.extend(LEGACY_MAP.get(c, [c] if c.startswith(("page:", "act:")) else []))
        return sorted(set(result))

    for role in db.query(Role).all():
        converted = convert(json.loads(role.permissions_json or "[]"))
        if converted is not None:
            role.permissions_json = json.dumps(converted, ensure_ascii=False)
            db.add(role)
    for user in db.query(User).all():
        for attr in ("perm_allow_json", "perm_deny_json"):
            converted = convert(json.loads(getattr(user, attr) or "[]"))
            if converted is not None:
                setattr(user, attr, json.dumps(converted, ensure_ascii=False))
                db.add(user)
    db.commit()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

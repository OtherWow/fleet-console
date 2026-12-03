"""Pydantic 请求/响应模型。"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


# ---------- 认证 ----------
class LoginReq(BaseModel):
    username: str
    password: str


class RoleBrief(BaseModel):
    id: int
    name: str


class TokenResp(BaseModel):
    token: str
    username: str
    role: str  # 当前激活角色名称
    active_role_id: Optional[int] = None
    roles: list[RoleBrief] = []  # 用户拥有的全部角色（用于切换）
    permissions: list[str]  # 按激活角色计算的生效权限
    must_change_password: bool


class SwitchRoleReq(BaseModel):
    role_id: int


class ChangePasswordReq(BaseModel):
    old_password: str
    new_password: str = Field(min_length=6)


# ---------- 角色 ----------
class RoleCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: str = ""
    permissions: list[str] = []


class RoleUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    permissions: Optional[list[str]] = None


class RoleResp(BaseModel):
    id: int
    name: str
    description: str
    is_builtin: bool
    permissions: list[str]
    user_count: int = 0


# ---------- 用户 ----------
class UserCreate(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=6)
    role_ids: list[int] = Field(min_length=1)


class UserUpdate(BaseModel):
    password: Optional[str] = Field(default=None, min_length=6)
    role_ids: Optional[list[int]] = None
    perm_allow: Optional[list[str]] = None
    perm_deny: Optional[list[str]] = None
    is_active: Optional[bool] = None


class UserResp(BaseModel):
    id: int
    username: str
    role_ids: list[int]
    role_names: list[str]
    active_role_id: Optional[int]
    active_role_name: str
    perm_allow: list[str]
    perm_deny: list[str]
    effective_permissions: list[str]  # 按该用户激活角色计算
    is_active: bool
    created_at: datetime


# ---------- 服务器 ----------
class ServerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    host: str = Field(min_length=1, max_length=128)
    provider: str = ""
    region: str = ""
    port: int = Field(default=22, ge=1, le=65535)
    username: str = "root"
    auth_type: str = Field(default="password", pattern="^(password|key)$")
    secret: str = Field(min_length=1)  # 明文密码或私钥，入库前加密
    tags: str = ""
    note: str = ""


class ServerUpdate(BaseModel):
    name: Optional[str] = None
    host: Optional[str] = None
    provider: Optional[str] = None
    region: Optional[str] = None
    port: Optional[int] = Field(default=None, ge=1, le=65535)
    username: Optional[str] = None
    auth_type: Optional[str] = Field(default=None, pattern="^(password|key)$")
    secret: Optional[str] = None  # 不传则保持原凭据
    tags: Optional[str] = None
    note: Optional[str] = None


class NoteUpdate(BaseModel):
    note: Optional[str] = None
    tags: Optional[str] = None


class MetricPoint(BaseModel):
    """性能趋势时序点。指标为 None 表示该点未采到（图上断点）。"""
    collected_at: datetime
    status: str
    cpu_pct: Optional[float] = None
    mem_pct: Optional[float] = None
    disk_pct: Optional[float] = None
    net_rx_kbps: Optional[float] = None
    net_tx_kbps: Optional[float] = None

    class Config:
        from_attributes = True


class ServerResp(BaseModel):
    id: int
    name: str
    host: str
    provider: str
    region: str
    port: int
    username: str
    auth_type: str
    tags: str
    note: str
    created_at: datetime
    updated_at: datetime
    # 附加：最近一次快照摘要
    last_status: Optional[str] = None
    last_collected_at: Optional[datetime] = None
    last_summary: Optional[dict] = None
    # last_summary 来自哪一次采集（最近一次失败时，摘要沿用上一份成功快照，时间会早于 last_collected_at）
    last_summary_at: Optional[datetime] = None
    # 附加：最新一个轻量时序点（定时任务每 5 分钟写入，供总览卡片展示新鲜指标）
    last_metric: Optional[MetricPoint] = None

    class Config:
        from_attributes = True


class ServiceRef(BaseModel):
    """指向服务清单里的一项服务。"""
    kind: str
    name: str
    unit: str = ""


class ServiceLogsReq(ServiceRef):
    lines: int = Field(200, ge=10, le=2000)


class ServiceActionReq(ServiceRef):
    action: str


class ServiceOpLogResp(BaseModel):
    id: int
    server_id: int
    username: str
    kind: str
    service: str
    action: str
    ok: bool
    state: str
    output: str
    created_at: datetime

    class Config:
        from_attributes = True


class SnapshotResp(BaseModel):
    id: int
    server_id: int
    collected_at: datetime
    status: str
    summary: dict
    error: str

    class Config:
        from_attributes = True


class SnapshotDetailResp(SnapshotResp):
    raw: dict


# ---------- 终端常用命令 ----------
class QuickCommandReq(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    command: str = Field(min_length=1, max_length=2000)
    # 空 = 全局；否则只在这台服务器的终端里出现
    server_id: Optional[int] = None


class QuickCommandResp(BaseModel):
    id: int
    server_id: Optional[int]
    name: str
    command: str
    created_by: str

    class Config:
        from_attributes = True

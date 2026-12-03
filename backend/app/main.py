"""FastAPI 入口。"""
import asyncio
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import config
from .auth import ensure_default_admin
from .db import SessionLocal, init_db
from .scheduler import metrics_loop, snapshot_loop
from .routers import auth as auth_router
from .routers import perms as perms_router
from .routers import quick_commands as quick_commands_router
from .routers import roles as roles_router
from .routers import servers as servers_router
from .routers import ssh as ssh_router
from .routers import users as users_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    db = SessionLocal()
    try:
        ensure_default_admin(db)
    finally:
        db.close()

    # 后台定时任务：性能指标轻量采集 + 服务清单完整采集
    tasks = []
    if config.METRICS_ENABLED:
        tasks.append(asyncio.create_task(metrics_loop()))
    if config.SNAPSHOT_ENABLED:
        tasks.append(asyncio.create_task(snapshot_loop()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(title="服务器状态管理系统", lifespan=lifespan)

# 开发模式跨域（前端 vite dev server）
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router.router)
app.include_router(users_router.router)
app.include_router(roles_router.router)
app.include_router(perms_router.router)
app.include_router(servers_router.router)
app.include_router(ssh_router.router)
app.include_router(quick_commands_router.router)

class _SPAStaticFiles(StaticFiles):
    """SPA 静态托管：未命中的路径回退到 index.html（BrowserRouter 路径路由需要）。

    注意新版 Starlette 未命中时抛 HTTPException(404) 而非返回 404 响应，两种都要接。
    """

    async def get_response(self, path: str, scope):
        try:
            resp = await super().get_response(path, scope)
        except StarletteHTTPException as e:
            if e.status_code == 404:
                return await super().get_response("index.html", scope)
            raise
        if resp.status_code == 404:
            resp = await super().get_response("index.html", scope)
        return resp


# 生产模式：托管前端构建产物 frontend/dist
_dist = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if _dist.exists():
    app.mount("/", _SPAStaticFiles(directory=_dist, html=True), name="frontend")

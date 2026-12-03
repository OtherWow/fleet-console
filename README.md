# Fleet Console — 服务器集群状态与运维控制台

轻量、自托管的多云服务器集中运维平台：基于 SSH 无 Agent 采集服务器运行状态与服务分布，提供交互式 3D 星图总览、性能时序趋势、服务启停与日志查看、Web SSH 终端以及三层 RBAC 权限管理。

## 核心特性

- **交互式星图总览（Overview）**：中心光球 + 按「厂商 · 地区」聚类的节点拓扑，直观展示在线状态与负载告警；悬停预览 CPU / 内存 / 磁盘与运行服务，单击节点在右侧原地滑出详情抽屉（支持上一台 / 下一台切换），无需反复跳页。
- **服务器管理（Servers）**：分组卡片视图，展示实时负载、服务标签、监听端口与容器数，支持一键复制 IP 与凭据加密管理（密码 / 私钥均以 Fernet 加密存储，API 永不返回明文）。
- **服务自动识别与服务分布（Services）**：无需手动维护备注，通过 SSH 快照自动识别 Docker 容器、systemd 单元、pm2 应用、监听端口进程与站点域名；支持全集群服务搜索，以及对 Docker / systemd / pm2 服务在线查看日志与启停/重启并记录操作审计。
- **性能趋势监控**：后台定节拍轻量采集（默认每 5 分钟）CPU、内存、磁盘与网卡收发速率，保留 90 天时序数据并支持多时间窗口趋势图。
- **网页 SSH 终端（WebTerminal）**：基于 `xterm.js` + FastAPI WebSocket + `paramiko` 实现全屏抽屉式交互终端，内置全局 / 单机常用命令栏（点击仅输入不自动回车，防止误执行）。
- **三层 RBAC 权限模型**：`页面 (page) → 动作 (act) → 接口 (endpoint)` 动态鉴权，支持多角色切换与个人权限覆盖，高危权限（Web 终端、服务启停、查看日志）独立受控。
- **亮 / 暗主题与自定义主题色**：全站基于 Ant Design v6 Token 与毛玻璃视觉体系，支持亮暗模式和主题色持久化。

## 技术栈

| 层级 | 技术 |
| :--- | :--- |
| **前端** | React 19 + TypeScript + Vite 8 + Ant Design v6 + React Router v7 + Recharts + `@xterm/xterm` |
| **后端** | Python 3.11+ + FastAPI + SQLAlchemy 2.0 + PyMySQL + Paramiko + Cryptography (Fernet) + PyJWT + bcrypt |
| **数据库** | MySQL 8.0+（首次启动自动建库建表与初始化权限种子） |

> 更多架构细节、采集机制与权限设计请参阅 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 快速开始

### 1. 配置环境变量

复制 `backend/.env.example` 为 `backend/.env`，填写你的 MySQL 连接信息：

```ini
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your-password
DB_NAME=fleet_console
APP_HOST=127.0.0.1
APP_PORT=8600
TOKEN_EXPIRE_HOURS=12
```

首次启动后端时会自动创建数据库与数据表，并生成默认管理员账号 `admin`（随机初始密码将打印在后端控制台，首次登录强制修改密码）。

### 2. 启动后端

```bash
cd backend
python -m venv venv
# Linux / macOS:
source venv/bin/activate
# Windows:
# venv\Scripts\activate

pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8600
```

### 3. 启动前端（开发模式）

```bash
cd frontend
npm install
npm run dev
```

浏览器访问 `http://localhost:5173`（Vite 已配置 `/api` HTTP 与 WebSocket 反向代理到 `127.0.0.1:8600`）。

## 生产部署

1. **构建前端**：在 `frontend/` 下运行 `npm run build`，生成的 `frontend/dist` 会由 FastAPI 后端自动静态托管（支持 BrowserRouter SPA 回退）。
2. **后台常驻后端**：使用 `systemd` 运行 `uvicorn app.main:app --host 127.0.0.1 --port 8600`。
3. **前置 Nginx + HTTPS + 登录限流（推荐）**：

```nginx
limit_req_zone $binary_remote_addr zone=fleet_login:10m rate=5r/m;

server {
    listen 443 ssl;
    server_name your-domain.example.com;

    # 请配置正式 HTTPS 证书（如 Let's Encrypt）
    ssl_certificate /etc/letsencrypt/live/your-domain.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.example.com/privkey.pem;

    location = /api/auth/login {
        limit_req zone=fleet_login burst=4 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:8600;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        proxy_pass http://127.0.0.1:8600;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket 支持（网页 SSH 终端）
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

## 安全说明

- 所有被管服务器的 SSH 密码与私钥均使用 Fernet 对称加密后落库，密钥自动生成于 `backend/data/secret.key`（已在 `.gitignore` 中忽略）。请妥善备份并限制该文件权限，切勿提交到仓库。
- 生产环境请务必启用 HTTPS / WSS 并在反向代理层配置登录接口限流或访问控制。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。

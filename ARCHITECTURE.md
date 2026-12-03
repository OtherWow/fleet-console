# 服务器状态管理系统 — 服务架构

> 本文档面向后续开发者/AI Agent,描述系统整体架构、模块职责、关键约定与已知坑。
> 改动代码前请先通读本文与 README.md。

## 1. 系统概述

集中管理多台云服务器(腾讯云/AWS Lightsail 等):录入连接信息(凭据加密存储)、
一键 SSH 采集运行状态(系统/CPU/内存/磁盘/Docker/端口)、性能趋势图、网页 SSH 终端、
多用户多角色三层权限。前后端分离 monorepo,当前本地运行,规划部署服务器多人使用。

```
浏览器 (React SPA)
   │  HTTP /api/*  +  WebSocket /api/servers/{id}/ssh
   ▼
Vite dev server :5173 ──proxy(/api, ws:true)──► FastAPI :8600
                                                   │
                     ┌─────────────────────────────┼──────────────────┐
                     ▼                             ▼                  ▼
               MySQL (SQLAlchemy)          paramiko SSH 采集      asyncio 定时任务
               用户/角色/权限/服务器/        (线程池并行,凭据       (metrics_loop,
               快照/时序指标                 Fernet 解密后使用)      默认每 5 分钟)
                                                   │
                                                   ▼
                                          被管服务器 (root SSH)
```

## 2. 技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 19 + TypeScript + Vite 8 + Ant Design **v6** + React Router v7(**BrowserRouter,路径路由**) + axios + dayjs + recharts + @xterm/xterm |
| 后端 | Python 3.14 + FastAPI + SQLAlchemy 2.0 + pymysql + paramiko + cryptography(Fernet) + pyjwt + bcrypt + uvicorn |
| 数据库 | MySQL(自动建库建表,库名 `fleet_console`,连接配置在 `backend/.env`) |

## 3. 目录结构

```
fleet-console/
├── ARCHITECTURE.md          # 本文档
├── README.md                # 启动方式/角色说明
├── run-backend.bat          # uvicorn 启动脚本 (127.0.0.1:8600)
├── run-frontend.bat         # npm run dev (5173)
├── backend/
│   ├── .env                 # 数据库/端口等配置(gitignore,绝不入库)
│   ├── data/                # secret.key 等运行时文件(gitignore)
│   ├── requirements.txt
│   └── app/
│       ├── main.py          # FastAPI 入口:lifespan(init_db+默认admin+metrics任务)、CORS、生产静态托管 frontend/dist
│       ├── config.py        # 全部配置项,.env 优先;SSH 超时、metrics 间隔/保留期
│       ├── db.py            # 引擎/建库/ORM 模型/轻量迁移(_migrate 幂等补列补种子)
│       ├── models.py        # Pydantic 请求/响应模型
│       ├── auth.py          # JWT 签发校验、bcrypt、enforce_endpoint 接口鉴权依赖、默认 admin
│       ├── crypto.py        # data/secret.key(两行:Fernet密钥+JWT密钥),encrypt/decrypt
│       ├── permissions.py   # SEED_PAGES 权限节点种子(页面/动作/接口挂载)、旧码映射
│       ├── collector.py     # paramiko SSH 采集:完整快照 collect_one/many + 轻量时序 collect_metrics_many
│       ├── discover.py      # 服务识别:从采集原文推断"这台机器上跑着什么"(见 §6.3)
│       ├── scheduler.py     # metrics_loop 定时轻量采集 + snapshot_loop 定时完整采集
│       └── routers/
│           ├── auth.py      # 登录/改密/切换激活角色/me
│           ├── users.py     # 用户 CRUD(多角色、个人 allow/deny 权限)
│           ├── roles.py     # 角色 CRUD(内置角色保护)
│           ├── perms.py     # 权限树查询/节点管理
│           ├── servers.py   # 服务器 CRUD/采集/快照/趋势(metrics)/备注
│           ├── quick_commands.py  # 终端常用命令(见 §7)
│           └── ssh.py       # WebSocket 网页终端(见 §7)
└── frontend/
    └── src/
        ├── main.tsx / App.tsx        # 路由 + RequireAuth + ThemedApp(AntD ConfigProvider)
        ├── types.ts                  # 全部共享 TS 类型(ServerSummary/MetricPoint/UserItem…)
        ├── api/client.ts             # axios 实例:自动带 JWT,401 清登录态跳 /login
        ├── store/auth.ts             # localStorage 登录态;hasPerm() 按后端返回权限判断
        ├── theme/ThemeContext.tsx    # 亮/暗主题 + 主色,localStorage 持久化
        ├── layouts/MainLayout.tsx    # 侧边菜单(按 page:* 权限过滤)+顶栏(主题/角色切换/用户)
        ├── components/
        │   ├── ServerFormModal.tsx   # 添加/编辑服务器(凭据只写不读)
        │   ├── WebTerminal.tsx       # xterm 终端抽屉(见 §7 前端要点)
        │   ├── MetricsTrend.tsx      # recharts 性能趋势(CPU/内存/磁盘/网速,range 切换)
        │   ├── ChangePasswordModal.tsx
        │   └── ErrorBoundary.tsx
        └── pages/
            ├── Login.tsx
            ├── Dashboard.tsx         # 总览:星图拓扑+全局统计与排行(/)
            ├── Servers.tsx           # 服务器:分组卡片列表(/servers,见 §8 分组约定)
            ├── ServerDetail.tsx      # 详情:部署的服务/快照原文/趋势图/备注/打开终端按钮
            ├── ServiceMap.tsx        # 服务分布:全部服务器的服务摊平成一张表(/services)
            ├── Users.tsx / Roles.tsx / Permissions.tsx   # 系统管理三页
```

## 4. 数据模型(MySQL,SQLAlchemy 声明式)

| 表 | 说明 |
|---|---|
| `users` | 用户;`active_role_id` 当前激活角色(权限只按它算);`perm_allow_json`/`perm_deny_json` 个人加减权;bcrypt 密码 |
| `roles` | 角色;`permissions_json` 权限码数组;`is_builtin`(管理员/操作员/只读,不可删) |
| `user_roles` | 用户-角色多对多 |
| `perm_pages` / `perm_actions` / `perm_endpoints` | 三层权限:页面(page:xxx)→动作(act:xxx)→接口挂载(method+FastAPI 路由模板) |
| `servers` | 服务器;`secret_enc` Fernet 加密的密码/私钥;`provider`+`region` 用于总览分组 |
| `snapshots` | 完整采集快照:summary_json 摘要 + raw_json 原文(MEDIUMTEXT) |
| `metrics` | 性能时序窄表:cpu/mem/disk pct + net rx/tx kbps,离线点指标为 NULL |
| `service_op_logs` | 服务运维操作记录(重启/停止/启动):操作人、服务、动作、结果、输出 |

迁移策略:无 Alembic。`db.py:_migrate()` 启动时幂等补列(SHOW COLUMNS)+补种权限节点/内置角色。
新增列/权限节点照此模式追加。

## 5. 认证与权限(三层 RBAC)

- 登录 `POST /api/auth/login` → JWT(HS256,12h,密钥在 data/secret.key 第二行)。
  返回 `permissions`(按激活角色+个人 allow/deny 计算的生效权限),前端存 localStorage。
- 每个 API 路由挂 `Depends(enforce_endpoint)`:按 (method, 路由模板) 查 perm_endpoints
  找到归属节点,校验当前用户生效权限。**管理员(内置"管理员"角色)动态拥有全部权限**。
- 权限码:`page:servers`(菜单可见)/`act:servers.collect`(按钮动作)。
  前端 `hasPerm()` 只做体验层隐藏,**后端是最终防线**。
- 新增接口必须:在 `permissions.py:SEED_PAGES` 登记挂载 → 重启自动补种(_ensure_perm_nodes)。
- 高危权限点 `act:servers.ssh`(网页终端):内置管理员/操作员有,只读无。

## 6. 采集(collector.py)

两条采集路径,都用 paramiko、线程池并行、凭据现解现用:

1. **完整快照** `collect_one/collect_many`(手动"采集"按钮、采集全部):
   跑 COMMANDS 命令集(os/uptime/负载/内存/磁盘/ss 端口/docker ps/systemd/TOP 进程),
   写 `snapshots`;`_build_summary` 提取结构化摘要(含 disk_pct);
   末尾 `_sample_cpu_pct` 用 /proc/stat 两次采样差分算实时 CPU%(`sleep 1`)。
2. **轻量时序** `collect_metrics_many`(scheduler 每 5 分钟):
   只采 cpu/mem/disk/网卡计数器,同样差分,写 `metrics` 窄表;失败写 offline 断点。
   同一条命令末尾顺带算一个**服务指纹**(监听端口 + 运行中的容器 + 运行中的 systemd 单元的哈希,
   不落库,挂在返回的 Metric 的 `fingerprint` 属性上),供 scheduler 判断"跑的东西变没变"。
   循环按固定节拍走(不累加每轮耗时);重启后接着上一轮的时间继续,发版不会在趋势图上留空白。

两条路径的连接都走 `_connect_retry`:网络类失败隔 `SSH_RETRY_DELAY` 秒重连一次,凭据错误不重试。

3. **服务识别** `discover.py:discover(raw)`(在 `_build_summary` 里调用,结果写进快照 summary 的
   `services` / `domains`):docker 容器(含 compose 项目)、监听端口的进程、非系统自带的
   systemd 单元、解释器类进程(python/node/java…)、pm2 应用。依赖 COMMANDS 里的
   `procs`(pid|进程名|单元|是否容器内|工作目录|git 远端|命令行)、`pm2`、`sites` 三段;
   老快照没有这三段时退化为只按进程名+端口识别。命名优先级:已知基础设施名 > pm2 名 >
   systemd 单元名 > git 仓库名 > 工作目录名 > 脚本所在项目目录。`role` 区分 app(我们部署的)/infra。
   **凭据处理**:git 远端在服务器侧去掉凭据;命令行进 summary 前口令打码;`pm2 jlist`
   带应用环境变量,落库前由 `sanitize_pm2` 只保留名称/目录/状态。
   新增要识别的系统自带单元/进程 → 加到 `_BASE_UNIT_RE` / `_BASE_COMM`;新基础设施 → `_INFRA`。
4. **自动完整采集**(`scheduler.py`,`SNAPSHOT_ENABLED=0` 可整体关闭),三种触发:
   - **到期** `snapshot_loop`:启动 1 分钟后首轮,之后每 10 分钟检查,最近快照超过
     `SNAPSHOT_INTERVAL_SEC`(默认 12 小时)或还没有 `services` 字段的服务器重采。这是兜底。
   - **有变化** `_detect_changes`(在每轮轻量采集之后):服务指纹和基准不同、且连续两轮相同
     才重采(避免采到重启到一半的状态);同一台两次触发至少隔 `SNAPSHOT_CHANGE_MIN_GAP_SEC`
     (默认 30 分钟)。基准只在内存里,重启后第一轮重新记。`SNAPSHOT_ON_CHANGE=0` 可关。
   - **失败重试**:最近一次完整采集失败,但最新的轻量采集显示机器在线,`SNAPSHOT_RETRY_SEC`
     (默认 30 分钟)后重试。机器确实离线时不重试,免得堆失败记录。
   `SNAPSHOT_RETAIN_DAYS` 默认 0 不清理历史快照;开启后每台最近一份成功快照永远保留
   (列表/详情接口在最近一次采集失败时靠它提供摘要,见 `routers/servers.py:_use_last_online_summary`)。

前端展示:总览卡片的服务标签(`components/ServiceTags.tsx`)、详情页"部署的服务"页签、
"服务分布"页(复用 `GET /api/servers`,权限跟随 `page:servers`,无新增接口)。

跨境 SSH(东京/香港)连接 3~9 秒是常态,超时配置见 config(connect 15s/command 30s)。

### 6.1 服务运维操作(service_ops.py)

详情页"部署的服务"每行有「日志 / 重启 / 停止·启动」,对应
`POST /api/servers/{id}/services/logs`(权限 `act:servers.svc_logs`)和
`POST /api/servers/{id}/services/action`(权限 `act:servers.svc_op`)。
除网页终端外,这是唯一会**改动**目标服务器的代码,约束如下,改动时不要放松:

- 只能操作最近一份成功快照的服务清单里的服务(`find_service`),名称取自快照而不是请求;
- 名称过 `_SAFE_NAME_RE` 白名单并 `shlex.quote` 后才拼命令;动作只有 restart/stop/start,模板写死;
- 只支持 docker / systemd / pm2,手动进程(kind=process)不支持;
- 每次启停都写 `service_op_logs`(操作人、服务、动作、结果、输出),详情页"操作记录"页签展示
  (`GET /api/servers/{id}/services/ops`,页面权限即可看);看日志不记录;
- 两个权限都**不**默认下放给内置"操作员",只有管理员默认可用。

前端在 `components/ServiceOps.tsx`;启停成功后会自动重新采集一次以刷新清单。

## 7. 网页 SSH 终端

- **后端** `routers/ssh.py`:`WS /api/servers/{id}/ssh?token=...&cols=&rows=`。
  WS 握手带不了 Authorization 头 → **token 走 query**。鉴权失败 close code 4401/4403,
  连接失败 4502。paramiko `invoke_shell(term=xterm-256color)`,输出 pump 用
  `select.select` + `send_bytes`(二进制帧);输入/resize 走 JSON 文本帧
  `{"type":"input"|"resize", ...}`;文本帧回程仅用于错误提示 `{"type":"error"}`。
- **前端** `components/WebTerminal.tsx`:AntD Drawer + xterm。
  **关键坑**:抽屉有展开动画,内容 div 挂载晚于 open=true。必须用**回调 ref 存 state**
  (`<div ref={setBox}>`),effect 依赖 `[open, box]` 才能确定性初始化;
  fit 用 ResizeObserver 跟随动画/缩放。Drawer 用 `destroyOnHidden`(v6,替代 destroyOnClose)。
- Vite proxy 已配 `ws: true`,开发环境 WS 经 5173 转发到 8600。
- **常用命令**(`routers/quick_commands.py`,表 `quick_commands`):终端抽屉底部一排名字(悬停显示命令,「管理」模式下点击改删),
  `server_id` 为空是全局、否则只属于那一台。点击只是把命令作为 input 帧发给 shell,
  **不带回车**,执不执行由用户决定;因此后端拒绝含换行/控制字符的命令,这条不要放松。
  列表接口挂在 `act:servers.ssh` 下(能开终端就能用),增删改是单独的 `act:servers.quick_cmd`。
  首次建表时预置几条全局命令,之后用户删改不会再补回。

## 8. 前端约定

- **路由是 BrowserRouter 路径式**,不是 hash。编程跳转用 `useNavigate()`;
  组件外(如 axios 401 拦截)用 `window.location.assign('/login')`。
- **总览分组键 = `provider · region`**(Servers.tsx groups useMemo)。
  约定:腾讯云填 `腾讯云`;多云账号可按账号区分,如 `AWS · account-a`,账号规格写在服务器 note 里。
- **设计方向与色板在 `theme/tokens.ts`**(文件头注释写了产品性格与规则,改样式前先读)。
  外壳只用中性石墨色阶;强调色只给主操作/开关/当前页签;红黄绿只表达状态;
  IP、端口、路径、时间用 `monoStyle` 等宽,中文数字混排的行用 `numStyle`。
  参考 unslop(Damir Sokolovsky @heydamir,CC BY 4.0)的审查清单与 graphite 色板。
- 总览卡片:状态点+名称+IP(点击复制)/系统信息一行/CPU·内存·磁盘三个读数(只有数字,
  ≥85% 红、≥60% 黄,平时主文字色,不配圆环或迷你图)/自动识别的服务标签/脚注(手写标签、
  端口与容器数、采集时间)。卡片用自适应栅格 `minmax(340px, 1fr)`,点卡片进详情。
- 每个页面只留一个主按钮(primary),其余操作用默认按钮。
- 主题:一律用 AntD token(theme.useToken()),**不写死颜色**,保证亮暗两套正常。
- AntD v6 注意:`destroyOnClose→destroyOnHidden`;`Space direction`、`Drawer width`、
  `Modal maskClosable` 均有弃用警告(不影响功能,顺手改新 API)。
- React 19 StrictMode:dev 下 effect 双调用,日志翻倍是正常现象。

## 9. 开发/运行

```bash
# 后端(backend/ 目录;Windows 直接跑 run-backend.bat)
python -m uvicorn app.main:app --host 127.0.0.1 --port 8600

# 前端(frontend/ 目录;或 run-frontend.bat)
npm run dev            # http://localhost:5173
npx tsc --noEmit       # 类型检查(改前端后必跑)
npm run build          # 产物 dist/,后端存在 dist 时自动静态托管
```

- 后端改动:uvicorn 无 --reload 时需手动重启;权限种子/迁移在启动时自动执行。
- 首次启动自动建库建表并创建默认 `admin`(初始密码打印在控制台,强制首登改密)。

## 10. 安全红线(必须遵守)

1. `backend/.env`、`backend/data/`(含 secret.key)**永不提交 git**(已 gitignore)。
2. API/前端**绝不返回/展示明文 SSH 凭据**;编辑服务器时凭据字段只写不读。
3. secret.key 一旦丢失,所有已存凭据不可解密;泄露=全部凭据泄露,部署时限权限。
4. 网页终端是高危功能:权限点 act:servers.ssh 控死;公网部署必须 HTTPS/WSS + 前置 nginx。
5. 文档/提交信息中不写任何真实密码。

## 11. 后续迭代候选(未做)

告警通知(阈值/离线推送)、快照对比 diff、Docker 化部署、操作审计日志、
终端会话录制、多节点采集 worker。

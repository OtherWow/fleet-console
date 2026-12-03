/** 权限码：page:xxx（菜单页）或 act:xxx（页面下的动作） */
export type PermKey = string

export interface PermEndpoint {
  id: number
  method: string
  path: string
}

export interface PermAction {
  id: number
  code: PermKey
  name: string
  endpoints: PermEndpoint[]
}

export interface PermPage {
  id: number
  code: PermKey
  name: string
  path: string
  sort: number
  endpoints: PermEndpoint[]
  actions: PermAction[]
}

export interface PermTree {
  pages: PermPage[]
}

export interface RoleItem {
  id: number
  name: string
  description: string
  is_builtin: boolean
  permissions: PermKey[]
  user_count: number
}

/** 自动识别到的一项服务（后端 discover.py 从采集原文推断） */
export interface ServiceInfo {
  name: string
  /** 运行方式 */
  kind: 'docker' | 'systemd' | 'pm2' | 'process'
  /** app = 我们部署的应用；infra = 数据库/代理/监控等基础设施 */
  role: 'app' | 'infra'
  ports: number[]
  /** 是否监听在公网地址（非 127.0.0.1） */
  public: boolean
  running: boolean
  status?: string
  /** 镜像名或命令行（口令已打码） */
  detail?: string
  /** 工作目录 / compose 目录 */
  dir?: string
  /** git 远端 owner/repo */
  repo?: string
  /** docker compose 项目名 */
  project?: string
  unit?: string
}

/** 终端常用命令；server_id 为空表示全局 */
export interface QuickCommand {
  id: number
  server_id: number | null
  name: string
  command: string
  created_by: string
}

/** 服务运维操作记录（重启 / 停止 / 启动） */
export interface ServiceOpLog {
  id: number
  server_id: number
  username: string
  kind: string
  service: string
  action: 'restart' | 'stop' | 'start'
  ok: boolean
  /** 操作后的状态：active / running / exited… */
  state: string
  output: string
  created_at: string
}

export interface ServerSummary {
  os?: string
  uptime?: string
  load?: string
  cpus?: string
  cpu_pct?: number | null
  mem_total_mb?: number
  mem_used_mb?: number
  mem_pct?: number
  disk_root?: string
  disk_pct?: number
  docker_count?: number | null
  docker_running?: number
  listen_ports?: number
  running_services?: number
  /** 自动识别的服务清单；升级前的老快照没有该字段 */
  services?: ServiceInfo[]
  /** nginx / Caddy 配置里的站点域名 */
  domains?: string[]
}

export interface ServerItem {
  id: number
  name: string
  host: string
  provider: string
  region: string
  port: number
  username: string
  auth_type: 'password' | 'key'
  tags: string
  note: string
  created_at: string
  updated_at: string
  last_status?: 'online' | 'offline' | 'error' | null
  last_collected_at?: string | null
  last_summary?: ServerSummary | null
  /** last_summary 来自哪一次采集；最近一次失败时沿用上一份成功快照，会早于 last_collected_at */
  last_summary_at?: string | null
  /** 最新一个轻量时序点（定时任务每 5 分钟更新，比快照新鲜） */
  last_metric?: MetricPoint | null
}

export interface Snapshot {
  id: number
  server_id: number
  collected_at: string
  status: 'online' | 'offline' | 'error'
  summary: ServerSummary
  error: string
  raw?: Record<string, string>
}

/** 性能趋势时序点；指标为 null 表示该点未采到 */
export interface MetricPoint {
  collected_at: string
  status: 'online' | 'offline'
  cpu_pct: number | null
  mem_pct: number | null
  disk_pct: number | null
  net_rx_kbps: number | null
  net_tx_kbps: number | null
}

export interface UserItem {
  id: number
  username: string
  role_ids: number[]
  role_names: string[]
  active_role_id: number | null
  active_role_name: string
  perm_allow: PermKey[]
  perm_deny: PermKey[]
  effective_permissions: PermKey[]
  is_active: boolean
  created_at: string
}

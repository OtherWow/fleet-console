import {
  ApartmentOutlined,
  CheckOutlined,
  CloudServerOutlined,
  DashboardOutlined,
  DeploymentUnitOutlined,
  DownOutlined,
  LogoutOutlined,
  MoonOutlined,
  SafetyOutlined,
  SettingOutlined,
  SunOutlined,
  SwapOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons'
import {
  App as AntdApp, Button, ColorPicker, Dropdown, Popover, Space, Switch, Tooltip, Typography, theme,
} from 'antd'
import { type ReactNode, useEffect, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import ChangePasswordModal from '../components/ChangePasswordModal'
import ErrorBoundary from '../components/ErrorBoundary'
import NetworkCanvas from '../components/NetworkCanvas'
import { BrandMark } from '../components/ui'
import { api, errMsg } from '../api/client'
import { clearAuth, getAuth, hasPerm, setAuth } from '../store/auth'
import { ACCENT_PRESETS, useTheme } from '../theme/ThemeContext'

/** 激活角色切换器：权限/菜单只按当前激活角色生效 */
function RoleSwitcher() {
  const { message } = AntdApp.useApp()
  const navigate = useNavigate()
  const auth = getAuth()
  if (!auth) return null

  const switchRole = async (roleId: number) => {
    if (roleId === auth.activeRoleId) return
    try {
      const { data } = await api.post('/api/auth/switch-role', { role_id: roleId })
      setAuth({
        token: data.token, username: data.username,
        role: data.role, activeRoleId: data.active_role_id ?? null,
        roles: data.roles ?? [], permissions: data.permissions ?? [],
      })
      message.success(`已切换到「${data.role}」`)
      navigate('/')
      window.location.reload() // 重新渲染菜单与页面权限
    } catch (e) {
      message.error(errMsg(e, '切换失败'))
    }
  }

  // 只有一个角色时仅展示，不出下拉
  if (auth.roles.length <= 1) {
    return <Typography.Text type="secondary" style={{ fontSize: 13 }}>{auth.role}</Typography.Text>
  }
  return (
    <Dropdown
      menu={{
        items: auth.roles.map((r) => ({
          key: r.id,
          label: (
            <Space>
              {r.name}
              {r.id === auth.activeRoleId && <CheckOutlined style={{ fontSize: 12 }} />}
            </Space>
          ),
          onClick: () => switchRole(r.id),
        })),
      }}
    >
      <Button type="text" size="small" icon={<SwapOutlined />}>
        {auth.role}
      </Button>
    </Dropdown>
  )
}

/** 暗色主题色选择器：预设色块 + 自定义取色 */
function AccentPicker() {
  const { accent, setAccent } = useTheme()
  return (
    <Popover
      trigger="click"
      content={
        <Space direction="vertical" size={10}>
          <Space size={8}>
            {ACCENT_PRESETS.map((p) => (
              <Tooltip key={p.color} title={p.name}>
                <div
                  onClick={() => setAccent(p.color)}
                  style={{
                    width: 26, height: 26, borderRadius: '50%', cursor: 'pointer',
                    background: p.color,
                    border: accent === p.color ? '3px solid #fff' : '3px solid transparent',
                  }}
                />
              </Tooltip>
            ))}
          </Space>
          <ColorPicker
            value={accent}
            onChangeComplete={(c) => setAccent(c.toHexString())}
            showText={() => '自定义颜色'}
            size="small"
          />
        </Space>
      }
    >
      <Tooltip title="主题色">
        <div
          style={{
            width: 16, height: 16, borderRadius: '50%', cursor: 'pointer',
            background: accent, boxShadow: `0 0 12px ${accent}`,
          }}
        />
      </Tooltip>
    </Popover>
  )
}

interface NavItem {
  key: string
  path: string
  label: string
  /** 菜单名旁的小字英文标识 */
  sub: string
  icon: ReactNode
  perm: string
}

const NAV: NavItem[] = [
  { key: 'overview', path: '/', label: '总览', sub: 'Overview', icon: <DashboardOutlined />, perm: 'page:servers' },
  { key: 'servers', path: '/servers', label: '服务器', sub: 'Servers', icon: <CloudServerOutlined />, perm: 'page:servers' },
  // 服务分布复用 GET /api/servers 的数据，权限跟随"服务器"页
  { key: 'services', path: '/services', label: '服务分布', sub: 'Services', icon: <DeploymentUnitOutlined />, perm: 'page:servers' },
]

/** 「系统管理」下的二级菜单：账号和权限相关的页面平时用得少，收在一组里 */
const SYSTEM_NAV: NavItem[] = [
  { key: 'users', path: '/users', label: '用户', sub: 'Users', icon: <TeamOutlined />, perm: 'page:users' },
  { key: 'roles', path: '/roles', label: '角色', sub: 'Roles', icon: <SafetyOutlined />, perm: 'page:roles' },
  { key: 'perms', path: '/perms', label: '权限', sub: 'Access', icon: <ApartmentOutlined />, perm: 'page:perms' },
]

const SYSTEM_OPEN_KEY = 'nav.systemOpen'

/**
 * 外壳：全屏网络背景 + 左侧毛玻璃侧边栏（品牌 / 竖向导航 / 底部工具与账号），内容区在右侧滚动。
 * 窄屏时侧边栏收成只有图标的窄条（悬停显示名称）。样式在 index.css 的 .shell-* / .sidebar-*。
 */
export default function MainLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { mode, toggle, accent } = useTheme()
  const { token } = theme.useToken()
  const { modal } = AntdApp.useApp()
  const auth = getAuth()
  const [pwdOpen, setPwdOpen] = useState(false)
  const dark = mode === 'dark'

  // 权限是登录时下发并存在本地的。系统新增了权限点、或管理员改了角色之后，
  // 已登录的人不该非得退出重登才生效：每次进入系统向后端核对一次，有变化就更新并重绘页面
  const [permVer, setPermVer] = useState(0)
  useEffect(() => {
    let alive = true
    api.get('/api/auth/me').then(({ data }) => {
      const cur = getAuth()
      if (!alive || !cur) return
      const next: string[] = data.permissions ?? []
      const same = next.length === cur.permissions.length && next.every((p) => cur.permissions.includes(p))
      if (same && data.role === cur.role) return
      setAuth({
        ...cur, role: data.role, activeRoleId: data.active_role_id ?? null,
        roles: data.roles ?? cur.roles, permissions: next,
      })
      setPermVer((v) => v + 1)
    }).catch(() => { /* 核对失败就沿用本地的，401 由拦截器处理 */ })
    return () => { alive = false }
  }, [])

  const logout = () => {
    modal.confirm({
      title: '确认退出登录？',
      onOk() {
        clearAuth()
        navigate('/login')
      },
    })
  }

  const items = NAV.filter((n) => hasPerm(n.perm))
  const systemItems = SYSTEM_NAV.filter((n) => hasPerm(n.perm))
  // 详情页 /servers/:id 归到"服务器"，根路径 / 归到"总览"
  const selectedKey = [...items, ...systemItems]
    .find((n) => n.path !== '/' && (location.pathname === n.path || location.pathname.startsWith(`${n.path}/`)))?.key ?? 'overview'
  const inSystem = systemItems.some((n) => n.key === selectedKey)

  // 「系统管理」的展开状态记在本地；正在看里面的页面时一定展开，免得找不到当前位置
  const [systemOpen, setSystemOpen] = useState(() => localStorage.getItem(SYSTEM_OPEN_KEY) === '1')
  const systemShown = systemOpen || inSystem
  const toggleSystem = () => {
    const next = !systemShown
    // 当前页就在这一组里时收不起来，点了也不记，避免离开后莫名其妙是收起的
    if (inSystem) return
    setSystemOpen(next)
    localStorage.setItem(SYSTEM_OPEN_KEY, next ? '1' : '0')
  }

  const renderItem = (n: NavItem, child = false) => (
    <Tooltip key={n.key} title={n.label} placement="right" rootClassName="sidebar-tip">
      <button
        type="button"
        className={[child ? 'child' : '', n.key === selectedKey ? 'active' : ''].join(' ').trim() || undefined}
        onClick={() => navigate(n.path)}
      >
        <span className="sidebar-icon">{n.icon}</span>
        <span className="sidebar-label">
          {n.label}
          <em>{n.sub}</em>
        </span>
      </button>
    </Tooltip>
  )

  return (
    <div className="shell" data-theme={mode}>
      <NetworkCanvas accent={dark ? accent : token.colorPrimary} dark={dark} density={0.5} />

      <aside className="sidebar">
        <a className="sidebar-brand" onClick={() => navigate('/')}>
          <span className="sidebar-mark"><BrandMark /></span>
          <span className="sidebar-brand-text">
            <b>服务器管理</b>
            <small>FLEET CONSOLE</small>
          </span>
        </a>

        <nav className="sidebar-nav">
          {items.map((n) => renderItem(n))}
          {systemItems.length > 0 && (
            <>
              <button
                type="button"
                className={`group${systemShown ? ' open' : ''}`}
                aria-expanded={systemShown}
                onClick={toggleSystem}
              >
                <span className="sidebar-icon"><SettingOutlined /></span>
                <span className="sidebar-label">
                  系统管理
                  <DownOutlined className="sidebar-caret" />
                </span>
              </button>
              <div className={`sidebar-sub${systemShown ? ' open' : ''}`}>
                {systemItems.map((n) => renderItem(n, true))}
              </div>
            </>
          )}
        </nav>

        <div className="sidebar-foot">
          <div className="sidebar-tools">
            {dark && <AccentPicker />}
            <Switch
              size="small"
              checked={dark}
              onChange={toggle}
              checkedChildren={<MoonOutlined />}
              unCheckedChildren={<SunOutlined />}
            />
            <RoleSwitcher />
          </div>
          <Dropdown
            placement="topLeft"
            menu={{
              items: [
                { key: 'pwd', label: '修改密码', onClick: () => setPwdOpen(true) },
                { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', onClick: logout },
              ],
            }}
          >
            <button type="button" className="sidebar-user">
              <span className="sidebar-icon"><UserOutlined /></span>
              <span className="sidebar-label">{auth?.username}</span>
            </button>
          </Dropdown>
        </div>
      </aside>

      <main className="shell-content">
        <div className="shell-inner">
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet key={permVer} />
          </ErrorBoundary>
        </div>
      </main>
      <ChangePasswordModal open={pwdOpen} onClose={() => setPwdOpen(false)} />
    </div>
  )
}

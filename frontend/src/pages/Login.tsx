import {
  ArrowRightOutlined, LockOutlined, MoonOutlined, SunOutlined, UserOutlined,
} from '@ant-design/icons'
import { App as AntdApp, Button, Form, Input, Switch, theme } from 'antd'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errMsg } from '../api/client'
import ChangePasswordModal from '../components/ChangePasswordModal'
import { Orb } from '../components/FleetOrb'
import NetworkCanvas from '../components/NetworkCanvas'
import { setAuth } from '../store/auth'
import { useTheme } from '../theme/ThemeContext'

/** 左侧展示的能力清单：都是系统里真实存在的功能 */
const FEATURES = [
  'SSH 只读采集 CPU / 内存 / 磁盘 / 端口',
  '自动识别每台机器上运行的服务',
  '每 5 分钟一个采样点的性能趋势',
  '浏览器里直接打开 SSH 终端',
]

/**
 * 登录页：全屏网络背景，左侧光球 + 标题 + 能力清单，右侧毛玻璃登录面板。
 * 样式在 index.css 的 .login-*，动画尊重 prefers-reduced-motion。
 */
export default function Login() {
  const navigate = useNavigate()
  const { mode, toggle } = useTheme()
  const { token } = theme.useToken()
  const { message } = AntdApp.useApp()
  const [loading, setLoading] = useState(false)
  const [forcedChange, setForcedChange] = useState(false)
  const dark = mode === 'dark'
  const accent = token.colorPrimary

  const onFinish = async (values: { username: string; password: string }) => {
    setLoading(true)
    try {
      const { data } = await api.post('/api/auth/login', values)
      setAuth({
        token: data.token, username: data.username,
        role: data.role, activeRoleId: data.active_role_id ?? null,
        roles: data.roles ?? [], permissions: data.permissions ?? [],
      })
      if (data.must_change_password) {
        setForcedChange(true)
      } else {
        navigate('/')
      }
    } catch (e) {
      message.error(errMsg(e, '登录失败'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-root" data-theme={mode}>
      <NetworkCanvas accent={accent} dark={dark} />

      <div style={{ position: 'fixed', top: 24, right: 24, zIndex: 2 }}>
        <Switch
          checked={dark}
          onChange={toggle}
          checkedChildren={<MoonOutlined />}
          unCheckedChildren={<SunOutlined />}
        />
      </div>

      <div className="login-shell">
        {/* 左：光球 + 一句话 + 能力清单 */}
        <section className="login-hero rise-in">
          <div className="login-orb"><Orb size={300} accent={accent} light={!dark} /></div>
          <div>
            <p className="eyebrow">FLEET CONSOLE<span>服务器管理</span></p>
            <h1 className="headline" style={{ fontSize: 44, lineHeight: 1.15, marginTop: 12 }}>
              每台机器上跑着什么<br />一眼看清
            </h1>
            <p style={{ margin: '16px 0 0', fontSize: 15, lineHeight: '24px', color: token.colorTextSecondary, maxWidth: 520 }}>
              集中查看全部云服务器的运行状态和部署的服务，不再依赖手写备注
            </p>
          </div>
          <ul className="login-features">
            {FEATURES.map((text) => (
              <li key={text}><span className="glow-dot" />{text}</li>
            ))}
          </ul>
        </section>

        {/* 右：登录面板 */}
        <section className="login-panel glass rise-in">
          <p className="eyebrow">SIGN IN</p>
          <div style={{ fontSize: 24, lineHeight: '32px', fontWeight: 500, color: token.colorText, margin: '8px 0 28px' }}>
            登录到控制台
          </div>
          <Form onFinish={onFinish} size="large" layout="vertical" requiredMark={false}>
            <Form.Item name="username" rules={[{ required: true, message: '请输入用户名' }]}>
              <Input
                prefix={<UserOutlined style={{ color: token.colorTextTertiary }} />}
                placeholder="用户名" autoComplete="username" autoFocus
              />
            </Form.Item>
            <Form.Item name="password" rules={[{ required: true, message: '请输入密码' }]}>
              <Input.Password
                prefix={<LockOutlined style={{ color: token.colorTextTertiary }} />}
                placeholder="密码" autoComplete="current-password"
              />
            </Form.Item>
            <Button
              type="primary" htmlType="submit" block loading={loading}
              icon={<ArrowRightOutlined />} iconPosition="end"
              style={{ height: 44, marginTop: 4 }}
            >
              登录
            </Button>
          </Form>
          <div style={{ fontSize: 12, letterSpacing: '0.08em', color: token.colorTextTertiary, marginTop: 24 }}>
            仅限授权人员访问
          </div>
        </section>
      </div>

      <ChangePasswordModal
        open={forcedChange}
        forced
        onClose={() => setForcedChange(false)}
        onSuccess={() => navigate('/')}
      />
    </div>
  )
}

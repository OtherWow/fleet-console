import { App as AntdApp, ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import MainLayout from './layouts/MainLayout'
import Dashboard from './pages/Dashboard'
import Login from './pages/Login'
import Permissions from './pages/Permissions'
import Roles from './pages/Roles'
import ServerDetail from './pages/ServerDetail'
import Servers from './pages/Servers'
import ServiceMap from './pages/ServiceMap'
import Users from './pages/Users'
import { getAuth } from './store/auth'
import { ThemeProvider, useTheme } from './theme/ThemeContext'
import { LIGHT_PRIMARY, buildTheme } from './theme/tokens'

function RequireAuth({ children }: { children: React.ReactNode }) {
  return getAuth() ? <>{children}</> : <Navigate to="/login" replace />
}

function ThemedApp() {
  const { mode, accent } = useTheme()
  // index.css 里的毛玻璃/顶栏等样式靠 <html> 上的这两个值取色（弹层挂在 body 下，所以设在根上）
  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = mode
    root.style.setProperty('--accent', mode === 'dark' ? accent : LIGHT_PRIMARY)
  }, [mode, accent])
  return (
    <ConfigProvider locale={zhCN} theme={buildTheme(mode, accent)} button={{ autoInsertSpace: false }}>
      <AntdApp>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              path="/"
              element={
                <RequireAuth>
                  <MainLayout />
                </RequireAuth>
              }
            >
              <Route index element={<Dashboard />} />
              <Route path="servers" element={<Servers />} />
              <Route path="servers/:id" element={<ServerDetail />} />
              <Route path="services" element={<ServiceMap />} />
              <Route path="users" element={<Users />} />
              <Route path="roles" element={<Roles />} />
              <Route path="perms" element={<Permissions />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AntdApp>
    </ConfigProvider>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <ThemedApp />
    </ThemeProvider>
  )
}

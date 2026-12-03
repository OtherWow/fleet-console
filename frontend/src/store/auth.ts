import type { PermKey } from '../types'

export interface AuthState {
  token: string
  username: string
  role: string // 当前激活角色名
  activeRoleId: number | null
  roles: { id: number; name: string }[] // 拥有的全部角色
  permissions: PermKey[] // 按激活角色计算
}

export function getAuth(): AuthState | null {
  const raw = localStorage.getItem('auth')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as AuthState
    // 旧版本登录态缺少 roles/permissions 字段，视为失效，强制重新登录
    if (!Array.isArray(parsed.roles) || !Array.isArray(parsed.permissions) || !parsed.token) {
      localStorage.removeItem('auth')
      return null
    }
    return parsed
  } catch {
    localStorage.removeItem('auth')
    return null
  }
}

export function setAuth(state: AuthState) {
  localStorage.setItem('auth', JSON.stringify(state))
}

export function clearAuth() {
  localStorage.removeItem('auth')
}

/** 是否拥有某权限点（以登录时后端返回的生效权限为准） */
export function hasPerm(perm: PermKey): boolean {
  return getAuth()?.permissions?.includes(perm) ?? false
}

import axios from 'axios'
import { clearAuth, getAuth } from '../store/auth'

export const api = axios.create({ baseURL: '/', timeout: 180_000 })

api.interceptors.request.use((cfg) => {
  const auth = getAuth()
  if (auth?.token) cfg.headers.Authorization = `Bearer ${auth.token}`
  return cfg
})

api.interceptors.response.use(
  (resp) => resp,
  (err) => {
    if (err.response?.status === 401) {
      clearAuth()
      if (!location.pathname.startsWith('/login')) location.href = '/login'
    }
    return Promise.reject(err)
  },
)

/** 从 axios 错误中提取后端 detail 消息 */
export function errMsg(e: unknown, fallback = '操作失败'): string {
  if (axios.isAxiosError(e)) return e.response?.data?.detail ?? e.message
  return fallback
}

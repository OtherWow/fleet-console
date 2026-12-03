import { createContext, useContext, useState, type ReactNode } from 'react'

type ThemeMode = 'light' | 'dark'

/** 暗色主题的预设主题色 */
export const ACCENT_PRESETS = [
  { color: '#e6cf98', name: '香槟金', tag: 'gold' },
  { color: '#ffc53d', name: '黑金', tag: 'gold' },
  { color: '#13c2c2', name: '黑青', tag: 'cyan' },
  { color: '#1668dc', name: '黑蓝', tag: 'blue' },
  { color: '#9254de', name: '黑紫', tag: 'purple' },
  { color: '#49aa19', name: '黑绿', tag: 'green' },
  { color: '#e84749', name: '黑红', tag: 'red' },
] as const

const DEFAULT_ACCENT = ACCENT_PRESETS[0].color

const ThemeContext = createContext<{
  mode: ThemeMode
  toggle: () => void
  accent: string
  setAccent: (color: string) => void
  /** 暗色下卡片标签用的颜色（预设色映射到 AntD Tag 预设名，自定义色用原色值） */
  tagColor: string
}>({ mode: 'light', toggle: () => {}, accent: DEFAULT_ACCENT, setAccent: () => {}, tagColor: 'gold' })

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(
    () => (localStorage.getItem('theme') as ThemeMode) || 'light',
  )
  const [accent, setAccentState] = useState<string>(
    () => localStorage.getItem('accent') || DEFAULT_ACCENT,
  )
  const toggle = () => {
    setMode((prev) => {
      const next = prev === 'light' ? 'dark' : 'light'
      localStorage.setItem('theme', next)
      return next
    })
  }
  const setAccent = (color: string) => {
    localStorage.setItem('accent', color)
    setAccentState(color)
  }
  const tagColor = ACCENT_PRESETS.find((p) => p.color === accent)?.tag ?? accent
  return (
    <ThemeContext.Provider value={{ mode, toggle, accent, setAccent, tagColor }}>
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)

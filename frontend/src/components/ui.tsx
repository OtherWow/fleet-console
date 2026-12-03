import { ArrowLeftOutlined } from '@ant-design/icons'
import { Button, Space } from 'antd'
import type { CSSProperties, ReactNode } from 'react'
import { KIND_COLORS } from '../theme/tokens'

/**
 * 全站共用的小部件。各页面的页头、标签、状态点只从这里取，不要在页面里另写一套；
 * 对应样式在 index.css 的 .page-head / .chip / .status / .kind-mark / .meta-mono。
 */

interface PageHeaderProps {
  /** 英文小标题，与侧边栏菜单旁的英文标识一致 */
  eyebrow: string
  /** 小标题后的中文页面名 */
  label?: ReactNode
  /** 大标题：一句带数字的现状（如"13 台服务器，13 台在线"），数据没到时写页面名 */
  title: ReactNode
  /** 标题下的一行说明 */
  meta?: ReactNode
  /** 右侧操作按钮 */
  extra?: ReactNode
  /** 标题右侧紧跟的内容（如详情页的在线状态） */
  after?: ReactNode
  /** 有值时标题左侧出现返回按钮 */
  onBack?: () => void
  /** 总览页用的大号标题 */
  hero?: boolean
}

export function PageHeader({ eyebrow, label, title, meta, extra, after, onBack, hero }: PageHeaderProps) {
  return (
    <header className={`page-head rise-in${hero ? ' hero' : ''}`}>
      <div className="page-head-main">
        <p className="eyebrow">{eyebrow}{label && <span>{label}</span>}</p>
        <div className="page-head-title">
          {onBack && <Button type="text" aria-label="返回" icon={<ArrowLeftOutlined />} onClick={onBack} />}
          <h1 className="headline">{title}</h1>
          {after}
        </div>
        {/* 没有说明也占一行，各页面右侧按钮才会落在同一高度 */}
        <div className="page-head-meta">{meta}</div>
      </div>
      {extra && <Space size={8} wrap>{extra}</Space>}
    </header>
  )
}

type ChipTone = 'neutral' | 'accent' | 'positive' | 'negative' | 'warning'

/** 小标签。默认中性；accent = 我们自己的 / 当前生效，其余三种表示好 / 坏 / 注意 */
export function Chip({ tone = 'neutral', mono, children, style }: {
  tone?: ChipTone
  mono?: boolean
  children: ReactNode
  style?: CSSProperties
}) {
  return (
    <span className={`chip${tone === 'neutral' ? '' : ` ${tone}`}${mono ? ' mono' : ''}`} style={style}>
      {children}
    </span>
  )
}

const STATUS_VIEW: Record<string, { color: string; text: string; cls: string }> = {
  online: { color: 'var(--positive)', text: '在线', cls: 'live' },
  offline: { color: 'var(--negative)', text: '离线', cls: 'down' },
  error: { color: 'var(--warning)', text: '异常', cls: 'down' },
}

/** 服务器 / 快照的采集状态：发光圆点 + 文字。status 为空表示还没采集过；still 关掉动画（列表里成排出现时用） */
export function StatusText({ status, still }: { status?: string | null; still?: boolean }) {
  const v = status ? STATUS_VIEW[status] : undefined
  return (
    <span className="status">
      <span className={`glow-dot sm ${still ? '' : v?.cls ?? ''}`} style={{ color: v?.color ?? 'var(--faint)' }} />
      {v?.text ?? status ?? '未采集'}
    </span>
  )
}

/** 服务是否在运行的小圆点（不带文字） */
export function RunDot({ running }: { running: boolean }) {
  return <span className="glow-dot sm" style={{ color: running ? 'var(--positive)' : 'var(--faint)' }} />
}

/** 运行方式（Docker / systemd / pm2 / 手动进程）前的小方块 */
export function KindMark({ kind }: { kind: string }) {
  return <span className="kind-mark" style={{ background: KIND_COLORS[kind] ?? 'var(--muted)' }} />
}

/**
 * 品牌标志：总览页光球的简化版（线框球 + 强调色内核 + 一个绿色"在线"节点）。
 * 与 public/favicon.svg 是同一个图形，改这里时两边一起改。颜色跟随主题变量。
 */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="4 4 56 56" aria-hidden>
      <g fill="none" stroke="var(--text)" strokeLinejoin="round" strokeLinecap="round">
        <path d="M32 9 51.9 20.5V43.5L32 55 12.1 43.5V20.5Z" strokeWidth="3.4" />
        <path d="M32 32V9M32 32 51.9 43.5M32 32 12.1 43.5" strokeWidth="2.4" strokeOpacity="0.45" />
      </g>
      <circle cx="32" cy="32" r="7.6" fill="var(--accent)" />
      <circle cx="32" cy="9" r="4.2" fill="var(--text)" />
      <circle cx="12.1" cy="43.5" r="4.2" fill="var(--text)" />
      <circle cx="51.9" cy="43.5" r="5" fill="var(--positive)" />
    </svg>
  )
}

/** 等宽弱化的标识文字：IP、路径、时间、权限码 */
export function Mono({ children, title }: { children: ReactNode; title?: string }) {
  return <span className="meta-mono" title={title}>{children}</span>
}

import { CloudSyncOutlined, CopyOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { App as AntdApp, Button, Empty, Spin, Tooltip, theme } from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errMsg } from '../api/client'
import { GROUP_COLORS } from '../components/FleetOrb'
import ServerFormModal from '../components/ServerFormModal'
import ServiceTags from '../components/ServiceTags'
import { PageHeader } from '../components/ui'
import { hasPerm } from '../store/auth'
import { EASE, monoStyle, numStyle, tint } from '../theme/tokens'
import type { ServerItem } from '../types'

export const STATUS_TEXT: Record<string, string> = { online: '在线', offline: '离线', error: '异常' }

/** MB → G 文本：>=10G 取整，否则保留 1 位小数 */
export function gbText(mb?: number): string | null {
  if (mb == null) return null
  const g = mb / 1024
  return g >= 9.95 ? String(Math.round(g)) : g.toFixed(1)
}

/** uptime 原文 "1040 days, 2:29" / "59 min" / "22:31" → "1040 天" / "59 分钟" / "22 小时" */
export function uptimeText(raw?: string): string {
  if (!raw) return '-'
  const d = raw.match(/(\d+)\s+days?/)
  if (d) return `${d[1]} 天`
  const m = raw.match(/(\d+)\s+min/)
  if (m) return `${m[1]} 分钟`
  const h = raw.match(/^(\d+):\d+/)
  if (h) return `${Number(h[1])} 小时`
  return raw
}

/** 占用率 → 健康度颜色：<60 绿、≥60 黄、≥85 红 */
export function useHealthColor() {
  const { token } = theme.useToken()
  return (pct?: number | null) =>
    pct == null || Number.isNaN(pct) ? token.colorTextQuaternary
      : pct >= 85 ? token.colorError : pct >= 60 ? token.colorWarning : token.colorSuccess
}

/** 量表：一条细轨道，按占用率填充并按健康度着色 */
export function Meter({ pct, height = 4 }: { pct?: number | null; height?: number }) {
  const { token } = theme.useToken()
  const health = useHealthColor()
  const has = pct != null && !Number.isNaN(pct)
  return (
    <div style={{ height, borderRadius: height, background: token.colorFillTertiary, overflow: 'hidden' }}>
      <div
        style={{
          width: `${has ? Math.max(2, Math.min(100, pct)) : 0}%`, height: '100%',
          borderRadius: height, background: health(pct), transition: `width 400ms ${EASE}`,
        }}
      />
    </div>
  )
}

/** 一个读数：标签、数字、量表、用量。数字到了阈值跟着量表变色（≥60 黄、≥85 红） */
function Reading({ label, pct, detail }: { label: string; pct?: number | null; detail?: string | null }) {
  const { token } = theme.useToken()
  const health = useHealthColor()
  const has = pct != null && !Number.isNaN(pct)
  const color = !has ? token.colorTextQuaternary : pct >= 60 ? health(pct) : token.colorText
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, lineHeight: '16px', color: token.colorTextTertiary }}>{label}</div>
      <div style={{ ...numStyle, fontSize: 24, lineHeight: '28px', fontWeight: 500, color, margin: '4px 0 8px' }}>
        {has ? Math.round(pct) : '–'}
        {has && <span style={{ fontSize: 13, fontWeight: 400, marginLeft: 2, opacity: 0.7 }}>%</span>}
      </div>
      <Meter pct={pct} />
      <div
        style={{
          ...numStyle, fontSize: 12, lineHeight: '16px', color: token.colorTextTertiary, marginTop: 8,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}
      >
        {detail || '–'}
      </div>
    </div>
  )
}

/** 总览页与服务器列表页共用的数据拉取、合并指标与按「厂商 · 地区」分组逻辑 */
export function useServersData() {
  const { message } = AntdApp.useApp()
  const [servers, setServers] = useState<ServerItem[]>([])
  const [loading, setLoading] = useState(true)
  const [collecting, setCollecting] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<ServerItem[]>('/api/servers')
      setServers(data)
    } catch (e) {
      message.error(errMsg(e, '加载失败'))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    load()
  }, [load])

  const collectAll = async () => {
    setCollecting(true)
    message.info('开始采集全部服务器')
    try {
      await api.post('/api/servers/collect-all')
      message.success('采集完成')
      await load()
    } catch (e) {
      message.error(errMsg(e, '采集失败'))
    } finally {
      setCollecting(false)
    }
  }

  /** 每台的生效状态与读数：定时任务每 5 分钟写入时序点，比手动快照新时以它为准 */
  const views = useMemo(() => servers.map((s) => {
    const sum = s.last_summary
    const m = s.last_metric
    const mNewer = m != null && (!s.last_collected_at || dayjs(m.collected_at).isAfter(s.last_collected_at))
    const status = mNewer && m ? m.status : s.last_status
    return {
      s,
      sum,
      status,
      cpuPct: mNewer && m?.cpu_pct != null ? m.cpu_pct : sum?.cpu_pct,
      memPct: mNewer && m?.mem_pct != null ? m.mem_pct : sum?.mem_pct,
      diskPct: mNewer && m?.disk_pct != null ? m.disk_pct : sum?.disk_pct,
      // 内存用量按最新占比反推，总量取自快照（总量基本不变）
      memUsedMb: mNewer && m?.mem_pct != null && sum?.mem_total_mb
        ? (m.mem_pct / 100) * sum.mem_total_mb
        : sum?.mem_used_mb,
      lastAt: mNewer && m ? m.collected_at : s.last_collected_at,
    }
  }), [servers])

  /** 按「厂商 · 地区」分组，未填写的归入"未分组" */
  const groups = useMemo(() => {
    const map = new Map<string, typeof views>()
    for (const v of views) {
      const key = [v.s.provider, v.s.region].filter(Boolean).join(' · ') || '未分组'
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(v)
    }
    // 未分组排最后，其余按名称排序
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === '未分组') return 1
      if (b === '未分组') return -1
      return a.localeCompare(b, 'zh')
    })
  }, [views])

  const online = views.filter((v) => v.status === 'online').length
  const down = views.filter((v) => v.status === 'offline' || v.status === 'error').length

  return { servers, loading, collecting, load, collectAll, views, groups, online, down }
}

/**
 * 服务器列表页（/servers）：直达按「厂商 · 地区」分组的服务器卡片与日常增删改查。
 */
export default function Servers() {
  const navigate = useNavigate()
  const { token } = theme.useToken()
  const { message } = AntdApp.useApp()
  const { servers, loading, collecting, load, collectAll, groups, online, down } = useServersData()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ServerItem | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)

  /** 全部服务器已有标签去重，供编辑弹框下拉选择 */
  const tagOptions = useMemo(() => {
    const set = new Set<string>()
    for (const s of servers) s.tags.split(',').filter(Boolean).forEach((t) => set.add(t))
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh'))
  }, [servers])

  /** 复制 IP 到剪贴板（非安全上下文降级用隐藏 textarea） */
  const copyHost = async (host: string) => {
    try {
      await navigator.clipboard.writeText(host)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = host
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    message.success(`已复制 ${host}`)
  }

  const statusColor = (status?: string | null) =>
    status === 'online' ? token.colorSuccess
      : status === 'offline' ? token.colorError
        : status === 'error' ? token.colorWarning
          : token.colorTextQuaternary

  return (
    <div>
      <PageHeader
        eyebrow="SERVERS"
        label="服务器"
        title={servers.length > 0 ? `${servers.length} 台服务器，${online} 台在线` : '服务器'}
        meta={servers.length > 0 && (
          <span>
            {groups.length} 个分组
            {down > 0 && <span style={{ color: token.colorError }}> · {down} 台离线或异常</span>}
          </span>
        )}
        extra={
          <>
            <Button icon={<ReloadOutlined />} onClick={load}>刷新</Button>
            {hasPerm('act:servers.collect') && (
              <Button icon={<CloudSyncOutlined />} loading={collecting} onClick={collectAll}>采集全部</Button>
            )}
            {hasPerm('act:servers.create') && (
              <Button
                type="primary" icon={<PlusOutlined />}
                onClick={() => { setEditing(null); setFormOpen(true) }}
              >
                添加服务器
              </Button>
            )}
          </>
        }
      />

      <Spin spinning={loading}>
        {servers.length === 0 && !loading ? (
          <Empty description="还没有服务器" />
        ) : (
          groups.map(([groupName, items], gi) => (
            <section key={groupName} style={{ marginBottom: 32 }}>
              {/* 分组标题：离自己的卡片近（12），离上一组远（32） */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <span className="glow-dot" style={{ color: GROUP_COLORS[gi % GROUP_COLORS.length] }} />
                <span style={{ fontSize: 14, fontWeight: 500, color: token.colorText }}>{groupName}</span>
                <span style={{ ...numStyle, fontSize: 12, color: token.colorTextTertiary }}>{items.length} 台</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 16 }}>
                {items.map(({ s, sum, status, cpuPct, memPct, diskPct, memUsedMb, lastAt }) => {
                  const tags = s.tags.split(',').filter(Boolean)
                  const isHover = hovered === s.id
                  const isDown = status === 'offline' || status === 'error'
                  const downColor = status === 'offline' ? token.colorError : token.colorWarning
                  return (
                    <article
                      key={s.id}
                      onClick={() => navigate(`/servers/${s.id}`)}
                      onMouseEnter={() => setHovered(s.id)}
                      onMouseLeave={() => setHovered((h) => (h === s.id ? null : h))}
                      className="glass glass-hover"
                      style={{
                        display: 'flex', flexDirection: 'column', gap: 16, padding: 20, cursor: 'pointer',
                        ...(isDown && {
                          borderColor: tint(downColor, 0.5),
                          boxShadow: `inset 0 0 40px ${tint(downColor, 0.08)}, 0 0 24px ${tint(downColor, 0.1)}`,
                        }),
                      }}
                    >
                      {/* 名称行：状态点 + 名称；右侧 IP（等宽，点击复制） */}
                      <header style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <Tooltip title={status ? STATUS_TEXT[status] : '未采集'}>
                          <span
                            className={`glow-dot ${status === 'online' ? 'live' : status ? 'down' : ''}`}
                            style={{ color: statusColor(status), ['--d' as string]: `${(s.id % 7) * 0.4}s` }}
                          />
                        </Tooltip>
                        <span
                          title={s.name}
                          style={{
                            fontSize: 15, lineHeight: '20px', fontWeight: 500, color: token.colorText,
                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          }}
                        >
                          {s.name}
                        </span>
                        {hasPerm('act:servers.update') && (
                          <Tooltip title="编辑">
                            <Button
                              type="text" size="small" icon={<EditOutlined />}
                              style={{
                                flex: 'none', color: token.colorTextTertiary,
                                opacity: isHover ? 1 : 0, transition: `opacity 150ms ${EASE}`,
                              }}
                              onClick={(e) => {
                                e.stopPropagation()
                                setEditing(s)
                                setFormOpen(true)
                              }}
                            />
                          </Tooltip>
                        )}
                        <Tooltip title="复制 IP">
                          <span
                            onClick={(e) => { e.stopPropagation(); copyHost(s.host) }}
                            style={{
                              ...monoStyle, flex: 'none', marginLeft: 'auto', fontSize: 12,
                              display: 'inline-flex', alignItems: 'center', gap: 6,
                              color: token.colorTextTertiary,
                            }}
                          >
                            {s.host}
                            <CopyOutlined style={{ fontSize: 12 }} />
                          </span>
                        </Tooltip>
                      </header>

                      {status === 'online' && sum?.os ? (
                        <>
                          <div
                            title={`${sum.os} · 已运行 ${sum.uptime} · 负载 ${sum.load}`}
                            style={{
                              fontSize: 12, lineHeight: '16px', color: token.colorTextTertiary, marginTop: -8,
                              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                            }}
                          >
                            {sum.os} · 运行 {uptimeText(sum.uptime)} · 负载 {sum.load}
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
                            <Reading label="CPU" pct={cpuPct} detail={sum.cpus ? `${sum.cpus} 核` : null} />
                            <Reading
                              label="内存" pct={memPct}
                              detail={sum.mem_total_mb ? `${gbText(memUsedMb)}/${gbText(sum.mem_total_mb)}G` : null}
                            />
                            <Reading
                              label="磁盘" pct={diskPct}
                              detail={sum.disk_root ? sum.disk_root.split(' (')[0] : null}
                            />
                          </div>

                          {/* 自动识别到的服务（来自最近一次完整采集，不依赖手写备注） */}
                          {sum.services && sum.services.length > 0 && (
                            <ServiceTags services={sum.services} max={6} />
                          )}
                        </>
                      ) : (
                        <div style={{ fontSize: 13, color: token.colorTextSecondary, minHeight: 64 }}>
                          {status === 'offline' || status === 'error'
                            ? `${STATUS_TEXT[status]}，检查网络或 SSH 凭据`
                            : '还没有采集过'}
                        </div>
                      )}

                      {/* 脚注：手写标签在左，端口/容器数与采集时间在右 */}
                      <footer
                        style={{
                          display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12,
                          marginTop: 'auto', paddingTop: 12, fontSize: 12, lineHeight: '16px',
                          borderTop: `1px solid ${token.colorBorderSecondary}`, color: token.colorTextTertiary,
                        }}
                      >
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {tags.join(' · ')}
                        </span>
                        <span style={{ ...numStyle, flex: 'none' }}>
                          {status === 'online' && sum?.listen_ports != null && (
                            <>
                              端口 {sum.listen_ports}
                              {sum.docker_count != null && ` · 容器 ${sum.docker_running}/${sum.docker_count}`}
                              {' · '}
                            </>
                          )}
                          {lastAt ? dayjs(lastAt).format('MM-DD HH:mm') : ''}
                        </span>
                      </footer>
                    </article>
                  )
                })}
              </div>
            </section>
          ))
        )}
      </Spin>

      <ServerFormModal
        open={formOpen}
        server={editing}
        tagOptions={tagOptions}
        onClose={() => setFormOpen(false)}
        onSaved={load}
      />
    </div>
  )
}

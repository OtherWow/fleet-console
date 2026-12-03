import { CloudSyncOutlined, ReloadOutlined } from '@ant-design/icons'
import { Button, Empty, Spin, theme } from 'antd'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'
import FleetOrb, { type FleetGroup } from '../components/FleetOrb'
import ServiceTags from '../components/ServiceTags'
import { PageHeader, StatusText } from '../components/ui'
import { hasPerm } from '../store/auth'
import { monoStyle, numStyle } from '../theme/tokens'
import { ServerDetailDrawer } from './ServerDetail'
import { Meter, STATUS_TEXT, gbText, uptimeText, useHealthColor, useServersData } from './Servers'

/** 信息卡里的紧凑读数：标签 + 百分比一行，下面量表和用量 */
function TipReading({ label, pct, detail }: { label: string; pct?: number | null; detail?: string | null }) {
  const { token } = theme.useToken()
  const health = useHealthColor()
  const has = pct != null && !Number.isNaN(pct)
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <span style={{ fontSize: 12, lineHeight: '16px', color: token.colorTextTertiary }}>{label}</span>
        <span
          style={{
            ...numStyle, fontSize: 14, lineHeight: '16px', fontWeight: 500,
            color: !has ? token.colorTextQuaternary : pct >= 60 ? health(pct) : token.colorText,
          }}
        >
          {has ? `${Math.round(pct)}%` : '–'}
        </span>
      </div>
      <Meter pct={pct} />
      <div
        style={{
          ...numStyle, fontSize: 11, lineHeight: '16px', color: token.colorTextTertiary, marginTop: 4,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}
      >
        {detail || '–'}
      </div>
    </div>
  )
}

/**
 * 总览页（/）：无滚动条的一屏居中星图大盘。
 * 悬停节点弹出预览信息卡，单击节点直接从右侧滑出 85% 宽度的服务器详情抽屉。
 */
export default function Dashboard() {
  const { token } = theme.useToken()
  const { servers, loading, collecting, load, collectAll, views, groups, online, down } = useServersData()
  const [drawerId, setDrawerId] = useState<number | null>(null)

  /** 顶部副标题用的一行轻量汇总：应用数、基础设施数、负载偏高机器 */
  const overview = useMemo(() => {
    let apps = 0
    let infra = 0
    for (const v of views) {
      for (const svc of v.sum?.services ?? []) {
        if (svc.role === 'app') apps += 1
        else infra += 1
      }
    }
    const live = views.filter((v) => v.status === 'online')
    const worst = (v: (typeof views)[number]) => Math.max(v.cpuPct ?? 0, v.memPct ?? 0, v.diskPct ?? 0)
    return {
      apps,
      infra,
      hot: live.filter((v) => worst(v) >= 85),
      warm: live.filter((v) => worst(v) >= 60 && worst(v) < 85),
    }
  }, [views])

  /** 星图用的数据：分组顺序与服务器列表页一致，颜色也按同一顺序取 */
  const fleet = useMemo<FleetGroup[]>(() => groups.map(([name, items]) => ({
    name,
    nodes: items.map((v) => ({
      id: v.s.id, name: v.s.name, status: v.status,
      worst: Math.max(v.cpuPct ?? 0, v.memPct ?? 0, v.diskPct ?? 0),
    })),
  })), [groups])

  /** 按分组排列的服务器 ID 列表，供详情抽屉「上一台 / 下一台」切换 */
  const orderedIds = useMemo(
    () => groups.flatMap(([, items]) => items.map((v) => v.s.id)),
    [groups],
  )

  /** 星图节点的悬停信息卡 */
  const renderTip = (id: number) => {
    const v = views.find((x) => x.s.id === id)
    if (!v) return null
    const { s, sum, status } = v
    const isOnline = status === 'online'
    const services = sum?.services ?? []
    const apps = services.filter((x) => x.role === 'app')
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span
              style={{
                fontSize: 14, lineHeight: '20px', fontWeight: 500, color: token.colorText,
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}
            >
              {s.name}
            </span>
            <span style={{ flex: 'none', fontSize: 12, color: token.colorTextSecondary }}>
              <StatusText status={status} still />
            </span>
          </div>
          <div style={{ ...monoStyle, fontSize: 12, lineHeight: '16px', color: token.colorTextTertiary, marginTop: 4 }}>
            {s.host}
          </div>
        </div>

        {isOnline && sum?.os ? (
          <>
            <div className="fleet-tip-grid">
              <TipReading label="CPU" pct={v.cpuPct} detail={sum.cpus ? `${sum.cpus} 核` : null} />
              <TipReading
                label="内存" pct={v.memPct}
                detail={sum.mem_total_mb ? `${gbText(v.memUsedMb)}/${gbText(sum.mem_total_mb)}G` : null}
              />
              <TipReading label="磁盘" pct={v.diskPct} detail={sum.disk_root ? sum.disk_root.split(' (')[0] : null} />
            </div>
            <div style={{ ...numStyle, fontSize: 12, lineHeight: '16px', color: token.colorTextTertiary }}>
              {sum.os} · 运行 {uptimeText(sum.uptime)} · 负载 {sum.load}
            </div>
            {services.length > 0 && (
              <div>
                <div style={{ ...numStyle, fontSize: 12, lineHeight: '16px', color: token.colorTextTertiary, marginBottom: 8 }}>
                  {apps.length} 个应用 · {services.length - apps.length} 个基础设施
                </div>
                <ServiceTags services={apps.length > 0 ? apps : services} max={4} />
              </div>
            )}
          </>
        ) : (
          <div style={{ fontSize: 13, color: token.colorTextSecondary }}>
            {status === 'offline' || status === 'error'
              ? `${STATUS_TEXT[status]}，检查网络或 SSH 凭据`
              : '还没有采集过'}
          </div>
        )}

        <div className="fleet-tip-foot">
          <span>{v.lastAt ? `采集于 ${dayjs(v.lastAt).format('MM-DD HH:mm')}` : '未采集'}</span>
          <span>点击查看详情</span>
        </div>
      </div>
    )
  }

  const busyList = [...overview.hot, ...overview.warm]

  return (
    <div className="overview-stage">
      <PageHeader
        hero
        eyebrow="OVERVIEW"
        label="总览"
        title={servers.length > 0 ? `${servers.length} 台服务器，${online} 台在线` : '总览'}
        meta={servers.length > 0 && (
          <span>
            {groups.length} 个分组
            {overview.apps > 0 && ` · ${overview.apps} 个应用`}
            {overview.infra > 0 && ` · ${overview.infra} 个基础设施`}
            {busyList.length > 0 && (
              <span
                title={busyList.map((v) => v.s.name).join('、')}
                style={{ color: overview.hot.length > 0 ? token.colorError : token.colorWarning }}
              >
                {` · ${busyList.length} 台负载偏高`}
              </span>
            )}
            {down > 0 && <span style={{ color: token.colorError }}>{` · ${down} 台离线或异常`}</span>}
          </span>
        )}
        extra={
          <>
            <Button icon={<ReloadOutlined />} onClick={load}>刷新</Button>
            {hasPerm('act:servers.collect') && (
              <Button type="primary" icon={<CloudSyncOutlined />} loading={collecting} onClick={collectAll}>
                采集全部
              </Button>
            )}
          </>
        }
      />

      <Spin spinning={loading} wrapperClassName="overview-spin">
        <div className="overview-body">
          {servers.length === 0 && !loading ? (
            <Empty description="还没有服务器" />
          ) : (
            servers.length > 0 && (
              <FleetOrb
                groups={fleet}
                onOpen={(id) => setDrawerId(id)}
                renderTip={renderTip}
              />
            )
          )}
        </div>
      </Spin>

      <ServerDetailDrawer
        serverId={drawerId}
        serverIds={orderedIds}
        onSwitch={setDrawerId}
        onClose={() => setDrawerId(null)}
        onChanged={load}
      />
    </div>
  )
}

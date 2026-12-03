import { CloudSyncOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import {
  Alert, App as AntdApp, Button, Input, Segmented, Space, Table, Tooltip, Typography, theme,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errMsg } from '../api/client'
import { KIND_TEXT, serviceSource } from '../components/ServiceTags'
import { Chip, KindMark, Mono, PageHeader, RunDot } from '../components/ui'
import { hasPerm } from '../store/auth'
import { monoStyle } from '../theme/tokens'
import type { ServerItem, ServiceInfo } from '../types'

interface Row extends ServiceInfo {
  key: string
  serverId: number
  serverName: string
  host: string
  group: string
  collectedAt?: string | null
}

type RoleFilter = 'all' | 'app' | 'infra'

/**
 * 服务分布：把所有服务器上自动识别到的服务摊平成一张表，回答"某个服务部署在哪台机器上"。
 * 数据来自各服务器最近一次完整采集的摘要（GET /api/servers），不依赖手写备注。
 */
export default function ServiceMap() {
  const { message } = AntdApp.useApp()
  const { token } = theme.useToken()
  const [servers, setServers] = useState<ServerItem[]>([])
  const [loading, setLoading] = useState(true)
  const [collecting, setCollecting] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [role, setRole] = useState<RoleFilter>('all')

  const load = useCallback(async () => {
    setLoading(true)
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

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    for (const s of servers) {
      const list = s.last_summary?.services ?? []
      list.forEach((svc, i) => out.push({
        ...svc,
        key: `${s.id}-${i}`,
        serverId: s.id,
        serverName: s.name,
        host: s.host,
        group: [s.provider, s.region].filter(Boolean).join(' · '),
        collectedAt: s.last_summary_at ?? s.last_collected_at,
      }))
    }
    return out
  }, [servers])

  /** 还没有服务清单的服务器（老快照 / 离线 / 从未采集） */
  const missing = useMemo(
    () => servers.filter((s) => !s.last_summary?.services),
    [servers],
  )

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return rows.filter((r) => {
      if (role !== 'all' && r.role !== role) return false
      if (!kw) return true
      return [
        r.name, r.serverName, r.host, r.detail, r.dir, r.repo, r.project, r.unit,
        r.ports.join(' '),
      ].some((v) => v && v.toLowerCase().includes(kw))
    })
  }, [rows, keyword, role])

  const columns: ColumnsType<Row> = [
    {
      title: '服务',
      dataIndex: 'name',
      sorter: (a, b) => a.name.localeCompare(b.name),
      defaultSortOrder: 'ascend',
      render: (v: string, r) => (
        <Space size={8}>
          <RunDot running={r.running} />
          <Typography.Text type={r.role === 'app' ? undefined : 'secondary'}>{v}</Typography.Text>
          {r.project && r.project !== v && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.project}</Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: '类别',
      dataIndex: 'role',
      width: 100,
      render: (v: Row['role']) => (v === 'app' ? <Chip tone="accent">应用</Chip> : (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>基础设施</Typography.Text>
      )),
    },
    {
      title: '服务器',
      dataIndex: 'serverName',
      sorter: (a, b) => a.serverName.localeCompare(b.serverName, 'zh'),
      render: (v: string, r) => (
        <Space size={8} wrap>
          <Link to={`/servers/${r.serverId}`}>{v}</Link>
          <Mono>{r.host}</Mono>
        </Space>
      ),
    },
    {
      title: '端口',
      dataIndex: 'ports',
      width: 160,
      render: (v: number[], r) =>
        v.length === 0 ? (
          <Typography.Text type="secondary">-</Typography.Text>
        ) : (
          <Tooltip title={r.public ? '对外监听' : '仅本机监听'}>
            <span>
              <span style={monoStyle}>{v.join(', ')}</span>
              {!r.public && <Typography.Text type="secondary" style={{ fontSize: 12 }}> 本机</Typography.Text>}
            </span>
          </Tooltip>
        ),
    },
    {
      title: '运行方式',
      dataIndex: 'kind',
      width: 110,
      filters: Object.entries(KIND_TEXT).map(([value, text]) => ({ value, text })),
      onFilter: (value, r) => r.kind === value,
      render: (v: Row['kind']) => (
        <Space size={8}>
          <KindMark kind={v} />
          {KIND_TEXT[v]}
        </Space>
      ),
    },
    {
      title: '来源（仓库 / 目录 / 镜像）',
      ellipsis: true,
      render: (_, r) => {
        const src = serviceSource(r)
        return src ? (
          <Tooltip title={[r.repo, r.dir, r.detail].filter(Boolean).join('\n')} styles={{ root: { whiteSpace: 'pre-line', maxWidth: 520 } }}>
            <span><Mono>{src}</Mono></span>
          </Tooltip>
        ) : '-'
      },
    },
    {
      title: '采集于',
      dataIndex: 'collectedAt',
      width: 120,
      render: (v?: string | null) => <Mono>{v ? dayjs(v).format('MM-DD HH:mm') : '-'}</Mono>,
    },
  ]

  const appCount = rows.filter((r) => r.role === 'app').length

  return (
    <div>
      <PageHeader
        eyebrow="SERVICES"
        label="服务分布"
        title={rows.length > 0 ? `${rows.length} 个服务，分布在 ${servers.length} 台服务器` : '服务分布'}
        meta={rows.length > 0 && `${appCount} 个应用 · ${rows.length - appCount} 个基础设施`}
        extra={
          <>
            <Button icon={<ReloadOutlined />} onClick={load}>刷新</Button>
            {hasPerm('act:servers.collect') && (
              <Button icon={<CloudSyncOutlined />} loading={collecting} onClick={collectAll}>采集全部</Button>
            )}
          </>
        }
      />

      <div className="toolbar">
        <Segmented<RoleFilter>
          value={role}
          onChange={setRole}
          options={[
            { value: 'all', label: '全部' },
            { value: 'app', label: '应用' },
            { value: 'infra', label: '基础设施' },
          ]}
        />
        <Input
          allowClear prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />} style={{ width: 240 }}
          placeholder="搜索"
          value={keyword} onChange={(e) => setKeyword(e.target.value)}
        />
      </div>

      {missing.length > 0 && !loading && (
        <Alert
          type="warning" showIcon style={{ marginBottom: 12 }}
          title={`${missing.length} 台服务器还没有服务清单：${missing.map((s) => s.name).join('、')}`}
          description="可能是离线、从未采集，或最近一次采集早于本功能上线。点「采集全部」后会出现在表里。"
        />
      )}

      <Table<Row>
        rowKey="key"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={filtered}
        pagination={{ pageSize: 50, showSizeChanger: true, showTotal: (t) => `共 ${t} 项` }}
      />
    </div>
  )
}

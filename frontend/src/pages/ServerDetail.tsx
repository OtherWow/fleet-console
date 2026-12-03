import {
  CloudSyncOutlined, CodeOutlined, ExportOutlined, LeftOutlined, RightOutlined,
} from '@ant-design/icons'
import {
  App as AntdApp, Button, Card, Descriptions, Drawer, Input, Space, Spin,
  Table, Tabs, Tooltip, Typography, theme,
} from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, errMsg } from '../api/client'
import MetricsTrend from '../components/MetricsTrend'
import { ServiceLogDrawer, ServiceRowActions, canOperate, canViewLogs } from '../components/ServiceOps'
import { KIND_TEXT, serviceSource } from '../components/ServiceTags'
import { Chip, KindMark, Mono, PageHeader, RunDot, StatusText } from '../components/ui'
import WebTerminal from '../components/WebTerminal'
import { hasPerm } from '../store/auth'
import { monoStyle } from '../theme/tokens'
import type { ServerItem, ServiceInfo, ServiceOpLog, Snapshot } from '../types'

const RAW_SECTIONS: [string, string][] = [
  ['system', '系统信息'],
  ['cpu_mem', 'CPU与内存'],
  ['disk', '磁盘'],
  ['ports', '监听端口'],
  ['docker', 'Docker 容器'],
  ['services', '运行中的服务'],
  ['top_procs', '内存 TOP 进程'],
  ['crontab', 'crontab'],
  ['procs', '服务进程明细'],
  ['pm2', 'pm2 应用'],
  ['sites', '站点域名'],
]

/** 独立详情页与右侧详情抽屉共用的数据与操作逻辑 */
function useServerDetail(serverId: number | null, onChanged?: () => void) {
  const { message } = AntdApp.useApp()
  const [server, setServer] = useState<ServerItem | null>(null)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [detail, setDetail] = useState<Snapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const [note, setNote] = useState('')
  const [tags, setTags] = useState('')
  const [termOpen, setTermOpen] = useState(false)
  const [logService, setLogService] = useState<ServiceInfo | null>(null)
  const [ops, setOps] = useState<ServiceOpLog[]>([])

  const load = useCallback(async () => {
    if (serverId == null) return
    setLoading(true)
    try {
      const [{ data: srv }, { data: snaps }] = await Promise.all([
        api.get<ServerItem>(`/api/servers/${serverId}`),
        api.get<Snapshot[]>(`/api/servers/${serverId}/snapshots`),
      ])
      // 操作记录读不到不影响页面其余部分
      api.get<ServiceOpLog[]>(`/api/servers/${serverId}/services/ops`).then((r) => setOps(r.data)).catch(() => {})
      setServer(srv)
      setNote(srv.note)
      setTags(srv.tags)
      setSnapshots(snaps)
      const latest = snaps.find((s) => s.status === 'online') ?? snaps[0]
      if (latest) {
        const { data } = await api.get<Snapshot>(`/api/servers/${serverId}/snapshots/${latest.id}`)
        setDetail(data)
      } else {
        setDetail(null)
      }
    } catch (e) {
      message.error(errMsg(e, '加载失败'))
    } finally {
      setLoading(false)
    }
  }, [serverId, message])

  useEffect(() => {
    if (serverId == null) {
      setServer(null)
      setSnapshots([])
      setDetail(null)
      setOps([])
      return
    }
    load()
  }, [serverId, load])

  const collect = async () => {
    if (serverId == null) return
    setCollecting(true)
    try {
      await api.post(`/api/servers/${serverId}/collect`)
      message.success('采集完成')
      await load()
      onChanged?.()
    } catch (e) {
      message.error(errMsg(e, '采集失败'))
    } finally {
      setCollecting(false)
    }
  }

  /** 重启 / 停止 / 启动之后：重新采集一次，让服务清单反映最新状态 */
  const afterServiceAction = async () => {
    if (serverId == null) return
    if (!hasPerm('act:servers.collect')) {
      await load()
      onChanged?.()
      return
    }
    setCollecting(true)
    try {
      await api.post(`/api/servers/${serverId}/collect`)
    } catch {
      // 采集失败不盖过操作成功的提示，清单稍后会由定时采集更新
    } finally {
      setCollecting(false)
    }
    await load()
    onChanged?.()
  }

  const saveNote = async () => {
    if (serverId == null) return
    try {
      await api.put(`/api/servers/${serverId}/note`, { note, tags })
      message.success('备注已保存')
      onChanged?.()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const viewSnapshot = async (snap: Snapshot) => {
    if (serverId == null) return
    try {
      const { data } = await api.get<Snapshot>(`/api/servers/${serverId}/snapshots/${snap.id}`)
      setDetail(data)
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  return {
    server, snapshots, detail, loading, collecting,
    note, setNote, tags, setTags,
    termOpen, setTermOpen, logService, setLogService, ops,
    collect, afterServiceAction, saveNote, viewSnapshot,
  }
}

/** 详情主体：基本信息卡片 + 多页签 + 日志抽屉 + 终端抽屉 */
function ServerDetailBody({ serverId, state }: {
  serverId: number
  state: ReturnType<typeof useServerDetail>
}) {
  const { token } = theme.useToken()
  const {
    server, snapshots, detail,
    note, setNote, tags, setTags,
    termOpen, setTermOpen, logService, setLogService, ops,
    afterServiceAction, saveNote, viewSnapshot,
  } = state

  if (!server) return null

  // 服务清单跟随当前展示的快照（点历史快照可回看当时部署了什么）
  const services = detail?.summary?.services ?? server.last_summary?.services
  const domains = detail?.summary?.domains ?? server.last_summary?.domains ?? []
  const latestOnline = snapshots.find((s) => s.status === 'online')
  const showOps = (canViewLogs() || canOperate()) && (!detail || detail.id === latestOnline?.id)

  return (
    <>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 4 }}>
          <Descriptions.Item label="用户">{server.username}</Descriptions.Item>
          <Descriptions.Item label="认证">{server.auth_type === 'key' ? '私钥' : '密码'}</Descriptions.Item>
          <Descriptions.Item label="最后采集">
            {server.last_collected_at ? dayjs(server.last_collected_at).format('YYYY-MM-DD HH:mm:ss') : '-'}
          </Descriptions.Item>
          {server.last_summary?.os && (
            <>
              <Descriptions.Item label="系统">{server.last_summary.os}</Descriptions.Item>
              <Descriptions.Item label="运行">{server.last_summary.uptime}</Descriptions.Item>
              <Descriptions.Item label="内存">
                {server.last_summary.mem_used_mb}/{server.last_summary.mem_total_mb} MB ({server.last_summary.mem_pct}%)
              </Descriptions.Item>
              <Descriptions.Item label="根分区">{server.last_summary.disk_root}</Descriptions.Item>
            </>
          )}
        </Descriptions>
      </Card>

      <Tabs
        items={[
          {
            key: 'services',
            label: `部署的服务${services ? ` (${services.length})` : ''}`,
            children: services ? (
              <>
                {domains.length > 0 && (
                  <div style={{ marginBottom: 12 }}>
                    <Typography.Text type="secondary" style={{ marginRight: 8 }}>站点域名</Typography.Text>
                    <Space size={8} wrap>{domains.map((d) => <Chip key={d} mono>{d}</Chip>)}</Space>
                  </div>
                )}
                <Table<ServiceInfo>
                  rowKey={(r) => `${r.kind}:${r.name}:${r.ports.join(',')}:${r.dir ?? ''}`}
                  size="small"
                  pagination={false}
                  dataSource={services}
                  locale={{ emptyText: '没有识别到系统自带以外的服务' }}
                  columns={[
                    {
                      title: '服务',
                      dataIndex: 'name',
                      render: (v: string, r) => (
                        <Space size={8}>
                          <RunDot running={r.running} />
                          <Typography.Text type={r.role === 'app' ? undefined : 'secondary'}>{v}</Typography.Text>
                        </Space>
                      ),
                    },
                    {
                      title: '类别',
                      dataIndex: 'role',
                      width: 100,
                      render: (v: ServiceInfo['role']) => (v === 'app' ? <Chip tone="accent">应用</Chip> : (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>基础设施</Typography.Text>
                      )),
                    },
                    {
                      title: '端口',
                      dataIndex: 'ports',
                      width: 180,
                      render: (v: number[], r) => (
                        v.length ? (
                          <span>
                            <span style={monoStyle}>{v.join(', ')}</span>
                            {!r.public && <Typography.Text type="secondary" style={{ fontSize: 12 }}> 本机</Typography.Text>}
                          </span>
                        ) : '-'
                      ),
                    },
                    {
                      title: '运行方式', dataIndex: 'kind', width: 120,
                      render: (v: ServiceInfo['kind']) => (
                        <Space size={8}>
                          <KindMark kind={v} />
                          {KIND_TEXT[v]}
                        </Space>
                      ),
                    },
                    {
                      title: '来源（仓库 / 目录 / 镜像）',
                      ellipsis: true,
                      render: (_, r) => (
                        <Mono title={[r.repo, r.dir, r.detail].filter(Boolean).join('\n')}>
                          {serviceSource(r) || '-'}
                        </Mono>
                      ),
                    },
                    {
                      title: '状态', dataIndex: 'status', width: 170, ellipsis: true,
                      render: (v: string | undefined, r) => v || (r.running ? '运行中' : '未运行'),
                    },
                    // 只在看最新快照时给操作按钮：历史快照里的服务现在未必还在
                    ...(showOps
                      ? [{
                          title: '操作',
                          width: 190,
                          render: (_: unknown, r: ServiceInfo) => (
                            <ServiceRowActions
                              serverId={serverId} service={r}
                              onLogs={setLogService} onDone={afterServiceAction}
                            />
                          ),
                        }]
                      : []),
                  ]}
                />
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
                  由最近一次完整采集自动识别，系统每 12 小时重采一次
                </Typography.Paragraph>
              </>
            ) : (
              <Typography.Text type="secondary">
                还没有服务清单，点右上角「立即采集」生成。
              </Typography.Text>
            ),
          },
          {
            key: 'trend',
            label: '性能趋势',
            children: <MetricsTrend serverId={serverId} />,
          },
          {
            key: 'runtime',
            label: '运行内容',
            children: detail?.raw ? (
              <Tabs
                tabPosition="left"
                items={RAW_SECTIONS.filter(([k]) => detail.raw?.[k]).map(([k, title]) => ({
                  key: k,
                  label: title,
                  children: (
                    <pre
                      style={{
                        background: token.colorFillTertiary,
                        color: token.colorText,
                        padding: 12,
                        borderRadius: token.borderRadius,
                        overflow: 'auto',
                        maxHeight: 480,
                        fontSize: 12,
                        margin: 0,
                      }}
                    >
                      {detail.raw![k]}
                    </pre>
                  ),
                }))}
              />
            ) : (
              <Typography.Text type="secondary">
                {detail?.error ? `采集失败: ${detail.error}` : '暂无采集数据'}
              </Typography.Text>
            ),
          },
          {
            key: 'note',
            label: '业务备注',
            children: (
              <Space direction="vertical" style={{ width: '100%', maxWidth: 720 }}>
                <div>
                  <Typography.Text type="secondary">标签（逗号分隔）</Typography.Text>
                  <Input
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                    disabled={!hasPerm('act:servers.note')}
                    placeholder="如: 腾讯云,生产"
                  />
                </div>
                <div>
                  <Typography.Text type="secondary">备注</Typography.Text>
                  <Input.TextArea
                    rows={6}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    disabled={!hasPerm('act:servers.note')}
                    placeholder="记录这台服务器跑了什么业务、负责人、注意事项…"
                  />
                </div>
                {hasPerm('act:servers.note') && (
                  <Button type="primary" onClick={saveNote}>
                    保存
                  </Button>
                )}
              </Space>
            ),
          },
          {
            key: 'ops',
            label: `操作记录${ops.length ? ` (${ops.length})` : ''}`,
            children: (
              <Table<ServiceOpLog>
                rowKey="id"
                size="small"
                dataSource={ops}
                pagination={{ pageSize: 15, hideOnSinglePage: true }}
                locale={{ emptyText: '还没有人在这台服务器上重启或启停过服务' }}
                columns={[
                  {
                    title: '时间', dataIndex: 'created_at', width: 170,
                    render: (v: string) => <Mono>{dayjs(v).format('YYYY-MM-DD HH:mm:ss')}</Mono>,
                  },
                  { title: '操作人', dataIndex: 'username', width: 120 },
                  { title: '服务', dataIndex: 'service', render: (v: string, r) => (
                    <Space size={8}><KindMark kind={r.kind} />{v}</Space>
                  ) },
                  {
                    title: '操作', dataIndex: 'action', width: 90,
                    render: (v: ServiceOpLog['action']) => ({ restart: '重启', stop: '停止', start: '启动' })[v] ?? v,
                  },
                  {
                    title: '结果', dataIndex: 'ok', width: 150,
                    render: (v: boolean, r) => (
                      <Chip tone={v ? 'positive' : 'negative'}>{v ? `成功${r.state ? ` · ${r.state}` : ''}` : '失败'}</Chip>
                    ),
                  },
                  {
                    title: '输出', dataIndex: 'output', ellipsis: true,
                    render: (v: string) => (v ? <Mono title={v}>{v}</Mono> : '-'),
                  },
                ]}
              />
            ),
          },
          {
            key: 'history',
            label: `历史快照 (${snapshots.length})`,
            children: (
              <Table
                rowKey="id"
                size="small"
                dataSource={snapshots}
                pagination={{ pageSize: 15 }}
                onRow={(record) => ({
                  onClick: () => viewSnapshot(record),
                  style: { cursor: 'pointer' },
                })}
                columns={[
                  {
                    title: '采集时间',
                    dataIndex: 'collected_at',
                    render: (v: string) => <Mono>{dayjs(v).format('YYYY-MM-DD HH:mm:ss')}</Mono>,
                  },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    render: (v: string) => <StatusText status={v} still />,
                  },
                  {
                    title: '负载',
                    render: (_, r) => r.summary?.load ?? '-',
                  },
                  {
                    title: '内存',
                    render: (_, r) => (r.summary?.mem_pct != null ? `${r.summary.mem_pct}%` : '-'),
                  },
                  {
                    title: '容器',
                    render: (_, r) =>
                      r.summary?.docker_count == null ? '-' : `${r.summary.docker_running}/${r.summary.docker_count}`,
                  },
                  {
                    title: '错误',
                    dataIndex: 'error',
                    ellipsis: true,
                    render: (v: string) => v || '-',
                  },
                ]}
              />
            ),
          },
        ]}
      />
      {detail && (
        <div style={{ marginTop: 12 }}>
          <Mono>快照 #{detail.id} · {dayjs(detail.collected_at).format('YYYY-MM-DD HH:mm:ss')}</Mono>
        </div>
      )}

      <ServiceLogDrawer serverId={serverId} service={logService} onClose={() => setLogService(null)} />

      <WebTerminal
        open={termOpen}
        serverId={serverId}
        serverName={server.name}
        host={server.host}
        onClose={() => setTermOpen(false)}
      />
    </>
  )
}

/**
 * 右侧滑出的服务器详情抽屉（在总览星图等页面原地查看/操作，无需整页跳转，按 Esc 秒关）。
 */
export function ServerDetailDrawer({
  serverId,
  serverIds,
  onSwitch,
  onClose,
  onChanged,
}: {
  serverId: number | null
  /** 传入列表时抽屉右上角支持上一台/下一台快速切换 */
  serverIds?: number[]
  onSwitch?: (id: number) => void
  onClose: () => void
  onChanged?: () => void
}) {
  const navigate = useNavigate()
  const state = useServerDetail(serverId, onChanged)
  const { server, loading, collecting, setTermOpen, collect } = state

  const idx = serverId != null && serverIds ? serverIds.indexOf(serverId) : -1
  const canSwitch = !!(serverIds && serverIds.length > 1 && onSwitch && idx >= 0)
  const step = (delta: number) => {
    if (!canSwitch || !serverIds || !onSwitch) return
    const next = (idx + delta + serverIds.length) % serverIds.length
    onSwitch(serverIds[next])
  }

  const groupLabel = server ? [server.provider, server.region].filter(Boolean).join(' · ') : ''

  return (
    <Drawer
      open={serverId != null}
      onClose={onClose}
      placement="right"
      width="85%"
      destroyOnHidden
      title={
        server ? (
          <Space size={10} wrap>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{server.name}</span>
            <StatusText status={server.last_status} />
            <Mono>{server.host}:{server.port}</Mono>
            {groupLabel && <Chip>{groupLabel}</Chip>}
          </Space>
        ) : (
          '服务器详情'
        )
      }
      extra={
        server && (
          <Space size={8}>
            {canSwitch && (
              <Space.Compact size="small">
                <Tooltip title="上一台">
                  <Button icon={<LeftOutlined />} onClick={() => step(-1)} />
                </Tooltip>
                <Tooltip title="下一台">
                  <Button icon={<RightOutlined />} onClick={() => step(1)} />
                </Tooltip>
              </Space.Compact>
            )}
            {hasPerm('act:servers.ssh') && (
              <Button size="small" icon={<CodeOutlined />} onClick={() => setTermOpen(true)}>
                打开终端
              </Button>
            )}
            {hasPerm('act:servers.collect') && (
              <Button size="small" type="primary" icon={<CloudSyncOutlined />} loading={collecting} onClick={collect}>
                立即采集
              </Button>
            )}
            <Tooltip title="在独立页面打开">
              <Button
                size="small"
                type="text"
                icon={<ExportOutlined />}
                onClick={() => {
                  const target = server.id
                  onClose()
                  navigate(`/servers/${target}`)
                }}
              />
            </Tooltip>
          </Space>
        )
      }
      styles={{ body: { padding: '16px 24px 28px' } }}
    >
      <Spin spinning={loading}>
        {serverId != null && server ? (
          <ServerDetailBody serverId={serverId} state={state} />
        ) : (
          <div style={{ minHeight: 200 }} />
        )}
      </Spin>
    </Drawer>
  )
}

/** 独立详情页路由（/servers/:id） */
export default function ServerDetail() {
  const { id } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const numId = id ? Number(id) : null
  const state = useServerDetail(numId)
  const { server, loading, collecting, setTermOpen, collect } = state

  if (!server && loading) return <Spin style={{ display: 'block', marginTop: 100 }} />
  if (!server || numId == null) return null

  return (
    <Spin spinning={loading}>
      <PageHeader
        eyebrow="SERVER"
        label={[server.provider, server.region].filter(Boolean).join(' · ') || '服务器'}
        title={server.name}
        after={<StatusText status={server.last_status} />}
        onBack={() => (location.key !== 'default' ? navigate(-1) : navigate('/servers'))}
        meta={<span style={monoStyle}>{server.host}:{server.port}</span>}
        extra={
          <>
            {hasPerm('act:servers.ssh') && (
              <Button icon={<CodeOutlined />} onClick={() => setTermOpen(true)}>
                打开终端
              </Button>
            )}
            {hasPerm('act:servers.collect') && (
              <Button type="primary" icon={<CloudSyncOutlined />} loading={collecting} onClick={collect}>
                立即采集
              </Button>
            )}
          </>
        }
      />

      <ServerDetailBody serverId={numId} state={state} />
    </Spin>
  )
}

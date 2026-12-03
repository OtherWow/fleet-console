import { ReloadOutlined } from '@ant-design/icons'
import { App as AntdApp, Button, Drawer, Popconfirm, Segmented, Space, Spin, Tooltip } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errMsg } from '../api/client'
import { hasPerm } from '../store/auth'
import type { ServiceInfo } from '../types'
import { Mono } from './ui'

/**
 * 服务的日常运维操作：看日志、重启、停止 / 启动（后端 service_ops.py）。
 * 只有 docker / systemd / pm2 支持；手动启动的进程没有可靠的管理命令。
 * 权限：act:servers.svc_logs 看日志，act:servers.svc_op 启停。
 */

type Action = 'restart' | 'stop' | 'start'
const ACTION_TEXT: Record<Action, string> = { restart: '重启', stop: '停止', start: '启动' }

interface ActionResult {
  ok: boolean
  exit_code: number
  state: string
  output: string
}

const refOf = (s: ServiceInfo) => ({ kind: s.kind, name: s.name, unit: s.unit ?? '' })

export const canViewLogs = () => hasPerm('act:servers.svc_logs')
export const canOperate = () => hasPerm('act:servers.svc_op')

/** 服务列表每行的操作按钮 */
export function ServiceRowActions({ serverId, service, onLogs, onDone }: {
  serverId: number
  service: ServiceInfo
  /** 点「日志」 */
  onLogs: (s: ServiceInfo) => void
  /** 启停成功后回调（刷新服务清单） */
  onDone: () => void
}) {
  const { message, modal } = AntdApp.useApp()
  const [busy, setBusy] = useState<Action | null>(null)

  if (service.kind === 'process') {
    return (
      <Tooltip title="手动启动的进程没有可用的管理命令，请用终端处理">
        <span style={{ color: 'var(--faint)' }}>–</span>
      </Tooltip>
    )
  }

  const run = async (action: Action) => {
    setBusy(action)
    try {
      const { data } = await api.post<ActionResult>(`/api/servers/${serverId}/services/action`, {
        ...refOf(service), action,
      })
      if (data.ok) {
        message.success(`${service.name} 已${ACTION_TEXT[action]}${data.state ? `，当前状态 ${data.state}` : ''}`)
        onDone()
      } else {
        modal.error({
          title: `${ACTION_TEXT[action]} ${service.name} 失败`,
          width: 640,
          content: (
            <pre style={{ margin: 0, maxHeight: 320, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap' }}>
              {data.output || `退出码 ${data.exit_code}`}
            </pre>
          ),
        })
      }
    } catch (e) {
      message.error(errMsg(e, `${ACTION_TEXT[action]}失败`))
    } finally {
      setBusy(null)
    }
  }

  const infraNote = service.role === 'infra' ? '这是基础设施，依赖它的应用会受影响。' : ''
  const toggle: Action = service.running ? 'stop' : 'start'

  return (
    <Space size={8}>
      {canViewLogs() && (
        <Button size="small" onClick={() => onLogs(service)}>日志</Button>
      )}
      {canOperate() && (
        <>
          <Popconfirm
            title={`重启 ${service.name}？`}
            description={`重启期间服务会短暂中断。${infraNote}`}
            okText="重启" onConfirm={() => run('restart')}
          >
            <Button size="small" loading={busy === 'restart'} disabled={busy !== null}>重启</Button>
          </Popconfirm>
          {toggle === 'stop' ? (
            <Popconfirm
              title={`停止 ${service.name}？`}
              description={`停止后不会自动恢复，需要手动启动。${infraNote}`}
              okText="停止" okButtonProps={{ danger: true }} onConfirm={() => run('stop')}
            >
              <Button size="small" danger loading={busy === 'stop'} disabled={busy !== null}>停止</Button>
            </Popconfirm>
          ) : (
            <Button size="small" loading={busy === 'start'} disabled={busy !== null} onClick={() => run('start')}>
              启动
            </Button>
          )}
        </>
      )}
    </Space>
  )
}

const LINE_OPTIONS = [200, 500, 1000]

/** 日志抽屉：最近 N 行，手动刷新 */
export function ServiceLogDrawer({ serverId, service, onClose }: {
  serverId: number
  service: ServiceInfo | null
  onClose: () => void
}) {
  const { message } = AntdApp.useApp()
  const [lines, setLines] = useState(200)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const box = useRef<HTMLPreElement>(null)

  const load = useCallback(async () => {
    if (!service) return
    setLoading(true)
    try {
      const { data } = await api.post<{ output: string }>(`/api/servers/${serverId}/services/logs`, {
        ...refOf(service), lines,
      })
      setText(data.output)
      // 最新的日志在最下面
      requestAnimationFrame(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight })
    } catch (e) {
      message.error(errMsg(e, '读取日志失败'))
    } finally {
      setLoading(false)
    }
  }, [serverId, service, lines, message])

  useEffect(() => {
    setText('')
    load()
  }, [load])

  return (
    <Drawer
      title={
        <Space size={12}>
          <span>日志 · {service?.name}</span>
          {service && <Mono>{service.kind === 'systemd' ? service.unit : service.kind}</Mono>}
        </Space>
      }
      extra={
        <Space size={8}>
          <Segmented
            size="small" value={lines} onChange={setLines}
            options={LINE_OPTIONS.map((n) => ({ value: n, label: `${n} 行` }))}
          />
          <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={load}>刷新</Button>
        </Space>
      }
      placement="right" width="70%" open={!!service} onClose={onClose} destroyOnHidden
      styles={{ body: { padding: 16, display: 'flex', flexDirection: 'column' } }}
    >
      <Spin spinning={loading && !text} wrapperClassName="log-spin">
        <pre ref={box} className="log-box">
          {text || (loading ? '' : '没有日志输出')}
        </pre>
      </Spin>
    </Drawer>
  )
}

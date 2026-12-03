import { PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { App as AntdApp, Button, Drawer, Form, Input, Modal, Popconfirm, Radio, Space, Tooltip, Typography } from 'antd'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errMsg } from '../api/client'
import { getAuth, hasPerm } from '../store/auth'
import type { QuickCommand } from '../types'

interface Props {
  open: boolean
  serverId: number
  serverName: string
  host: string
  onClose: () => void
}

const PANEL_KEY = 'terminal.quickPanel'

/** 网页 SSH 终端：xterm.js ←→ WebSocket ←→ 后端 paramiko 交互式 shell；底部是常用命令 */
export default function WebTerminal({ open, serverId, serverName, host, onClose }: Props) {
  const { message } = AntdApp.useApp()
  // 用回调 ref 把 box 元素存进 state：抽屉展开动画结束后 box 才挂载，
  // 以 [open, box] 为依赖可确定性触发初始化，避免依赖计时轮询导致永久黑屏。
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const statusRef = useRef<HTMLSpanElement>(null)
  // 终端和连接放在 ref 里，常用命令点击时要用
  const termRef = useRef<Terminal | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem(PANEL_KEY) !== '0')
  // 连接断了（网络抖动、后端重启）不用关掉抽屉再开：加一就重新建一次连接
  const [attempt, setAttempt] = useState(0)

  const setStatus = (t: string, color: string) => {
    if (statusRef.current) {
      statusRef.current.textContent = t
      statusRef.current.style.color = color
    }
  }

  useEffect(() => {
    if (!open || !box) return

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'Consolas, "Courier New", monospace',
      theme: { background: '#1e1e1e', foreground: '#d4d4d4' },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(box)

    // 立即给出可见反馈，避免连接期间（跨境 SSH 握手可能 3~9 秒）一片漆黑
    term.writeln(`\x1b[90m正在连接 ${serverName} (${host}) …\x1b[0m`)

    // WebSocket 无法携带 Authorization 头，token 走 query
    const token = getAuth()?.token ?? ''
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const { cols, rows } = term
    const url = `${proto}://${location.host}/api/servers/${serverId}/ssh`
      + `?token=${encodeURIComponent(token)}&cols=${cols}&rows=${rows}`
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    termRef.current = term
    wsRef.current = ws
    setStatus('连接中…', '#faad14')

    const decoder = new TextDecoder()
    let firstData = true
    ws.onopen = () => {
      setStatus('通道已建立，登录中…', '#faad14')
      term.focus()
    }
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        // 文本帧仅用于错误提示
        try {
          const obj = JSON.parse(ev.data)
          if (obj.type === 'error') term.write(`\r\n\x1b[31m[错误] ${obj.data}\x1b[0m\r\n`)
        } catch {
          term.write(ev.data)
        }
      } else {
        if (firstData) {
          firstData = false
          setStatus('已连接', '#52c41a')
        }
        term.write(decoder.decode(ev.data))
      }
    }
    ws.onclose = (ev) => {
      setStatus('已断开', '#ff4d4f')
      term.write(`\r\n\x1b[33m[连接已关闭${ev.code ? ` code ${ev.code}` : ''}]\x1b[0m\r\n`)
    }
    ws.onerror = () => {
      setStatus('连接错误', '#ff4d4f')
      term.write('\r\n\x1b[31m[连接出错，请检查网络或服务器状态]\x1b[0m\r\n')
    }

    const onData = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }))
      }
    })

    const doFit = () => {
      try {
        fit.fit()
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }))
        }
      } catch {
        // ignore
      }
    }
    // box 随抽屉展开动画增大、窗口缩放、底部常用命令栏收起展开或换行而变化，用 ResizeObserver 自动重新 fit，
    // 保证终端始终填满可用区域（避免只占顶部一小块）
    const ro = new ResizeObserver(() => doFit())
    ro.observe(box)

    return () => {
      ro.disconnect()
      onData.dispose()
      ws.close()
      term.dispose()
      termRef.current = null
      wsRef.current = null
    }
  }, [open, box, serverId, serverName, host, attempt])

  /** 把命令填进终端输入行：不带回车，要不要执行由用户决定 */
  const fill = (command: string) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      message.warning('终端还没连上，稍等一下再点')
      return
    }
    ws.send(JSON.stringify({ type: 'input', data: command }))
    termRef.current?.focus()
  }

  const togglePanel = () => {
    setPanelOpen((v) => {
      localStorage.setItem(PANEL_KEY, v ? '0' : '1')
      return !v
    })
  }

  return (
    <Drawer
      title={
        <span>
          终端 · {serverName}{' '}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {host}
          </Typography.Text>{' '}
          <span ref={statusRef} style={{ fontSize: 12, marginLeft: 8 }} />
        </span>
      }
      extra={
        <Space size={8}>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => setAttempt((n) => n + 1)}>重新连接</Button>
          <Button size="small" onClick={togglePanel}>{panelOpen ? '收起常用命令' : '常用命令'}</Button>
        </Space>
      }
      placement="right"
      width="90%"
      open={open}
      onClose={onClose}
      destroyOnHidden
      styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column' } }}
    >
      <div style={{ flex: 1, minHeight: 0, padding: 8, background: '#1e1e1e' }}>
        <div ref={setBox} style={{ width: '100%', height: '100%' }} />
      </div>
      {panelOpen && <QuickCommandBar serverId={serverId} serverName={serverName} onPick={fill} />}
    </Drawer>
  )
}

interface FormValues {
  name: string
  command: string
  scope: 'global' | 'server'
}

/** 底部常用命令栏：只显示名字，悬停看具体命令，点一下填进终端。本机专用的排在全局的前面 */
function QuickCommandBar({ serverId, serverName, onPick }: {
  serverId: number
  serverName: string
  onPick: (command: string) => void
}) {
  const { message } = AntdApp.useApp()
  const [items, setItems] = useState<QuickCommand[]>([])
  // undefined = 没在编辑；null = 新增；否则是正在编辑的那一条
  const [editing, setEditing] = useState<QuickCommand | null | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  // 管理模式：点命令是修改它，而不是填进终端
  const [managing, setManaging] = useState(false)
  const [form] = Form.useForm<FormValues>()
  const canManage = hasPerm('act:servers.quick_cmd')

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<QuickCommand[]>('/api/quick-commands', { params: { server_id: serverId } })
      setItems(data)
    } catch (e) {
      message.error(errMsg(e, '读取常用命令失败'))
    }
  }, [serverId, message])

  useEffect(() => {
    load()
  }, [load])

  const openEdit = (item: QuickCommand | null) => {
    setEditing(item)
    form.setFieldsValue(
      item
        ? { name: item.name, command: item.command, scope: item.server_id == null ? 'global' : 'server' }
        : { name: '', command: '', scope: 'global' },
    )
  }

  const save = async () => {
    const v = await form.validateFields()
    const body = { name: v.name, command: v.command, server_id: v.scope === 'server' ? serverId : null }
    setSaving(true)
    try {
      if (editing) await api.put(`/api/quick-commands/${editing.id}`, body)
      else await api.post('/api/quick-commands', body)
      setEditing(undefined)
      await load()
    } catch (e) {
      message.error(errMsg(e, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (item: QuickCommand) => {
    try {
      await api.delete(`/api/quick-commands/${item.id}`)
      setEditing(undefined)
      await load()
    } catch (e) {
      message.error(errMsg(e, '删除失败'))
    }
  }

  // 这台服务器专用的排前面
  const sorted = [...items.filter((x) => x.server_id != null), ...items.filter((x) => x.server_id == null)]

  return (
    <div className="cmd-bar">
      <span className="cmd-bar-title">{managing ? '点命令修改' : '常用命令'}</span>
      <div className="cmd-bar-list">
        {sorted.length === 0 && (
          <span className="cmd-empty">{canManage ? '还没有常用命令，点右边「添加」存一条' : '还没有常用命令'}</span>
        )}
        {sorted.map((item) => (
          <Tooltip
            key={item.id}
            placement="top"
            title={
              <div className="cmd-tip">
                <code>{item.command}</code>
                <small>{item.server_id == null ? '全局' : '只在这台服务器'} · {managing ? '点击修改' : '点击填入终端，回车才执行'}</small>
              </div>
            }
          >
            <button
              type="button"
              className={`cmd-chip${item.server_id != null ? ' own' : ''}${managing ? ' managing' : ''}`}
              onClick={() => (managing ? openEdit(item) : onPick(item.command))}
            >
              {item.name}
            </button>
          </Tooltip>
        ))}
      </div>
      {canManage && (
        <Space size={8} style={{ flex: 'none' }}>
          <Button size="small" icon={<PlusOutlined />} onClick={() => openEdit(null)}>添加</Button>
          {sorted.length > 0 && (
            <Button size="small" type={managing ? 'primary' : 'default'} onClick={() => setManaging((v) => !v)}>
              {managing ? '完成' : '管理'}
            </Button>
          )}
        </Space>
      )}

      <Modal
        title={editing ? '编辑常用命令' : '添加常用命令'}
        open={editing !== undefined}
        onCancel={() => setEditing(undefined)}
        destroyOnHidden
        footer={
          <div style={{ display: 'flex', gap: 8 }}>
            {editing && (
              <Popconfirm
                title={`删除「${editing.name}」？`}
                description={editing.server_id == null ? '这是全局命令，所有服务器的终端里都会消失。' : undefined}
                okText="删除" okButtonProps={{ danger: true }} onConfirm={() => remove(editing)}
              >
                <Button danger>删除</Button>
              </Popconfirm>
            )}
            <span style={{ flex: 1 }} />
            <Button onClick={() => setEditing(undefined)}>取消</Button>
            <Button type="primary" loading={saving} onClick={save}>保存</Button>
          </div>
        }
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true, message: '起个名字，方便辨认' }]}>
            <Input maxLength={40} placeholder="比如：看 Nginx 报错" />
          </Form.Item>
          <Form.Item
            name="command" label="命令"
            rules={[{ required: true, whitespace: true, message: '填上要执行的命令' }]}
            extra="只写一行。点击时原样填进终端，不会自动回车。"
          >
            <Input
              maxLength={2000} spellCheck={false} placeholder="tail -n 200 /var/log/nginx/error.log"
              style={{ fontFamily: "ui-monospace, 'Cascadia Mono', Consolas, monospace" }}
            />
          </Form.Item>
          <Form.Item name="scope" label="在哪里显示" style={{ marginBottom: 0 }}>
            <Radio.Group
              options={[
                { value: 'global', label: '全局（所有服务器）' },
                { value: 'server', label: `只在 ${serverName}` },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

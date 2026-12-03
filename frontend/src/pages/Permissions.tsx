import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons'
import {
  App as AntdApp, Button, Card, Col, Empty, Form, Input, InputNumber,
  Modal, Popconfirm, Row, Select, Space, Table, Typography,
} from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { api, errMsg } from '../api/client'
import { Chip, Mono, PageHeader } from '../components/ui'
import { hasPerm } from '../store/auth'
import type { PermAction, PermPage, PermTree } from '../types'

/** 请求方法的标签色按"会不会改数据"分：只读中性，写入用强调色，删除用红色 */
const METHOD_TONE: Record<string, 'neutral' | 'accent' | 'negative'> = {
  GET: 'neutral', POST: 'accent', PUT: 'accent', PATCH: 'accent', DELETE: 'negative', '*': 'accent',
}
const METHOD_OPTIONS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', '*'].map((m) => ({ value: m }))

function MethodTag({ method }: { method: string }) {
  return <Chip mono tone={METHOD_TONE[method] ?? 'neutral'} style={{ minWidth: 52, justifyContent: 'center' }}>{method}</Chip>
}

/** 弹窗内的接口编辑器：动态增删行，路径支持通配符 * */
function EndpointsEditor() {
  return (
    <Form.Item label="挂载的接口（路径支持通配符 *，方法 * 表示任意）">
      <Form.List name="endpoints">
        {(fields, { add, remove }) => (
          <>
            {fields.map(({ key, name }) => (
              <Space key={key} style={{ display: 'flex', marginBottom: 8 }} align="baseline">
                <Form.Item name={[name, 'method']} noStyle initialValue="GET">
                  <Select style={{ width: 100 }} options={METHOD_OPTIONS} />
                </Form.Item>
                <Form.Item
                  name={[name, 'path']} noStyle
                  rules={[{ required: true, message: '请输入路径' }]}
                >
                  <Input style={{ width: 320 }} placeholder="/api/xxx/{id} 或 /api/xxx/*" />
                </Form.Item>
                <MinusCircleOutlined onClick={() => remove(name)} style={{ cursor: 'pointer' }} />
              </Space>
            ))}
            <Button type="dashed" block icon={<PlusOutlined />} onClick={() => add({ method: 'GET', path: '' })}>
              添加接口
            </Button>
          </>
        )}
      </Form.List>
    </Form.Item>
  )
}

export default function Permissions() {
  const { message } = AntdApp.useApp()
  const canManage = hasPerm('act:perms.manage')
  const [tree, setTree] = useState<PermTree>({ pages: [] })
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<number | null>(null)

  const [pageModal, setPageModal] = useState<{ open: boolean; editing: PermPage | null }>({ open: false, editing: null })
  const [actionModal, setActionModal] = useState<{ open: boolean; editing: PermAction | null }>({ open: false, editing: null })
  const [pageForm] = Form.useForm()
  const [actionForm] = Form.useForm()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get<PermTree>('/api/perms/tree')
      setTree(data)
      setSelectedId((prev) => prev ?? data.pages[0]?.id ?? null)
    } catch (e) {
      message.error(errMsg(e, '加载失败'))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    load()
  }, [load])

  const selected = tree.pages.find((p) => p.id === selectedId) ?? null
  const actionCount = tree.pages.reduce((n, p) => n + p.actions.length, 0)

  // ---------- 页面 ----------
  const openPageModal = (page: PermPage | null) => {
    pageForm.resetFields()
    if (page) {
      pageForm.setFieldsValue({
        code: page.code, name: page.name, path: page.path, sort: page.sort,
        endpoints: page.endpoints.map((e) => ({ method: e.method, path: e.path })),
      })
    }
    setPageModal({ open: true, editing: page })
  }

  const savePage = async () => {
    const values = await pageForm.validateFields()
    values.endpoints = (values.endpoints ?? []).filter((e: { path?: string }) => e?.path)
    try {
      if (pageModal.editing) {
        await api.put(`/api/perms/pages/${pageModal.editing.id}`, values)
      } else {
        await api.post('/api/perms/pages', values)
      }
      message.success('已保存')
      setPageModal({ open: false, editing: null })
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const deletePage = async (page: PermPage) => {
    try {
      await api.delete(`/api/perms/pages/${page.id}`)
      message.success('页面已删除')
      setSelectedId(null)
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  // ---------- 动作 ----------
  const openActionModal = (action: PermAction | null) => {
    actionForm.resetFields()
    if (action) {
      actionForm.setFieldsValue({
        code: action.code, name: action.name,
        endpoints: action.endpoints.map((e) => ({ method: e.method, path: e.path })),
      })
    }
    setActionModal({ open: true, editing: action })
  }

  const saveAction = async () => {
    const values = await actionForm.validateFields()
    values.endpoints = (values.endpoints ?? []).filter((e: { path?: string }) => e?.path)
    try {
      if (actionModal.editing) {
        await api.put(`/api/perms/actions/${actionModal.editing.id}`, values)
      } else {
        await api.post('/api/perms/actions', { ...values, page_id: selectedId })
      }
      message.success('已保存')
      setActionModal({ open: false, editing: null })
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const deleteAction = async (action: PermAction) => {
    try {
      await api.delete(`/api/perms/actions/${action.id}`)
      message.success('动作已删除')
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const endpointList = (eps: { id: number; method: string; path: string }[]) => (
    <Space direction="vertical" size={4} style={{ width: '100%' }}>
      {eps.map((ep) => (
        <Space key={ep.id} size={8}>
          <MethodTag method={ep.method} />
          <span className="meta-mono" style={{ color: 'var(--text)' }}>{ep.path}</span>
        </Space>
      ))}
      {eps.length === 0 && <Typography.Text type="secondary" style={{ fontSize: 12 }}>（未挂载接口）</Typography.Text>}
    </Space>
  )

  return (
    <div>
      <PageHeader
        eyebrow="ACCESS"
        label="权限"
        title={tree.pages.length > 0 ? `${tree.pages.length} 个页面，${actionCount} 个动作` : '权限'}
        meta="页面控制菜单可见，动作控制页面内的按钮"
        extra={canManage && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openPageModal(null)}>
            新建页面
          </Button>
        )}
      />

      <Row gutter={16}>
        {/* 左侧：菜单页面列表 */}
        <Col xs={24} md={8} lg={7} xl={6}>
          <Card size="small" title="菜单页面" loading={loading}>
            <div className="pick-list">
              {tree.pages.map((p) => (
                <button
                  key={p.id} type="button"
                  className={`pick-row${p.id === selectedId ? ' active' : ''}`}
                  onClick={() => setSelectedId(p.id)}
                >
                  <span className="pick-row-top">
                    {p.name}
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>{p.actions.length} 个动作</span>
                  </span>
                  <Mono>{p.code}</Mono>
                </button>
              ))}
            </div>
          </Card>
        </Col>

        {/* 右侧：选中页面的动作与接口 */}
        <Col xs={24} md={16} lg={17} xl={18}>
          {selected ? (
            <div style={{ display: 'grid', gap: 16 }}>
              <Card
                size="small"
                title={
                  <Space>
                    {selected.name}
                    <Mono>{selected.code}</Mono>
                    {selected.path && <Chip mono>{selected.path}</Chip>}
                  </Space>
                }
                extra={canManage && (
                  <Space>
                    <Button size="small" onClick={() => openPageModal(selected)}>编辑</Button>
                    <Popconfirm
                      title={`删除页面 ${selected.name}？`}
                      description="其下所有动作与接口挂载将一并删除，并从角色/用户授权中移除"
                      onConfirm={() => deletePage(selected)}
                    >
                      <Button size="small" danger>删除</Button>
                    </Popconfirm>
                  </Space>
                )}
              >
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>页面级接口（拥有页面权限即可访问）</Typography.Text>
                <div style={{ marginTop: 8 }}>{endpointList(selected.endpoints)}</div>
              </Card>

              <Card
                size="small"
                title={`${selected.actions.length} 个动作`}
                extra={canManage && (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => openActionModal(null)}>
                    新建动作
                  </Button>
                )}
              >
                <Table
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={selected.actions}
                  columns={[
                    {
                      title: '动作',
                      dataIndex: 'name',
                      width: 220,
                      render: (v: string, a) => (
                        <div>
                          <div>{v}</div>
                          <Mono>{a.code}</Mono>
                        </div>
                      ),
                    },
                    {
                      title: '挂载的接口',
                      render: (_, a) => endpointList(a.endpoints),
                    },
                    ...(canManage
                      ? [{
                          title: '操作',
                          width: 140,
                          render: (_: unknown, a: PermAction) => (
                            <Space>
                              <Button size="small" onClick={() => openActionModal(a)}>编辑</Button>
                              <Popconfirm title={`删除动作 ${a.name}？`} onConfirm={() => deleteAction(a)}>
                                <Button size="small" danger>删除</Button>
                              </Popconfirm>
                            </Space>
                          ),
                        }]
                      : []),
                  ]}
                />
              </Card>
            </div>
          ) : (
            <Card><Empty description="选择左侧页面查看动作与接口" /></Card>
          )}
        </Col>
      </Row>

      {/* 页面编辑弹窗（含接口编辑） */}
      <Modal
        title={pageModal.editing ? `编辑页面 — ${pageModal.editing.name}` : '新建页面'}
        open={pageModal.open}
        onOk={savePage}
        onCancel={() => setPageModal({ open: false, editing: null })}
        width={620}
        destroyOnHidden
      >
        <Form form={pageForm} layout="vertical" initialValues={{ sort: 0, endpoints: [] }}>
          <div style={{ display: 'flex', gap: 12 }}>
            <Form.Item
              name="code" label="权限码" style={{ flex: 1 }}
              rules={[
                { required: true, message: '请输入权限码' },
                { pattern: /^page:[\w.-]+$/, message: '格式: page:xxx' },
              ]}
            >
              <Input placeholder="如: page:monitor" disabled={!!pageModal.editing} />
            </Form.Item>
            <Form.Item name="name" label="页面名称" style={{ flex: 1 }} rules={[{ required: true }]}>
              <Input placeholder="如: 监控中心" />
            </Form.Item>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <Form.Item name="path" label="前端路由" style={{ flex: 1 }}>
              <Input placeholder="如: /monitor" />
            </Form.Item>
            <Form.Item name="sort" label="排序" style={{ width: 100 }}>
              <InputNumber style={{ width: '100%' }} />
            </Form.Item>
          </div>
          <EndpointsEditor />
        </Form>
      </Modal>

      {/* 动作编辑弹窗（含接口编辑） */}
      <Modal
        title={actionModal.editing ? `编辑动作 — ${actionModal.editing.name}` : `新建动作（挂在 ${selected?.name ?? ''} 下）`}
        open={actionModal.open}
        onOk={saveAction}
        onCancel={() => setActionModal({ open: false, editing: null })}
        width={620}
        destroyOnHidden
      >
        <Form form={actionForm} layout="vertical" initialValues={{ endpoints: [] }}>
          <div style={{ display: 'flex', gap: 12 }}>
            <Form.Item
              name="code" label="权限码" style={{ flex: 1 }}
              rules={[
                { required: true, message: '请输入权限码' },
                { pattern: /^act:[\w.-]+$/, message: '格式: act:xxx' },
              ]}
            >
              <Input placeholder="如: act:monitor.export" disabled={!!actionModal.editing} />
            </Form.Item>
            <Form.Item name="name" label="动作名称" style={{ flex: 1 }} rules={[{ required: true }]}>
              <Input placeholder="如: 导出报表" />
            </Form.Item>
          </div>
          <EndpointsEditor />
        </Form>
      </Modal>
    </div>
  )
}

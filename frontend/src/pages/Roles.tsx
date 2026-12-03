import { LockOutlined, PlusOutlined } from '@ant-design/icons'
import {
  App as AntdApp, Button, Form, Input, Modal, Popconfirm, Space, Table,
  Tree, Typography,
} from 'antd'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api/client'
import { Chip, PageHeader } from '../components/ui'
import { hasPerm } from '../store/auth'
import type { PermTree, RoleItem } from '../types'

export default function Roles() {
  const { message } = AntdApp.useApp()
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [tree, setTree] = useState<PermTree>({ pages: [] })
  const [loading, setLoading] = useState(true)
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState<RoleItem | null>(null)
  const [checked, setChecked] = useState<string[]>([])
  const [form] = Form.useForm()

  /** code → 名称，用于表格里展示权限标签 */
  const codeLabel = useMemo(() => {
    const map: Record<string, string> = {}
    for (const p of tree.pages) {
      map[p.code] = `页面:${p.name}`
      for (const a of p.actions) map[a.code] = `${p.name}·${a.name}`
    }
    return map
  }, [tree])

  /** 权限树（页面为父节点、动作为子节点，独立勾选） */
  const treeData = useMemo(
    () =>
      tree.pages.map((p) => ({
        title: `${p.name}（${p.code}）`,
        key: p.code,
        children: p.actions.map((a) => ({
          title: `${a.name}（${a.code}）`,
          key: a.code,
        })),
      })),
    [tree],
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [{ data: rs }, { data: t }] = await Promise.all([
        api.get<RoleItem[]>('/api/roles'),
        api.get<PermTree>('/api/perms/tree'),
      ])
      setRoles(rs)
      setTree(t)
    } catch (e) {
      message.error(errMsg(e, '加载失败'))
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    load()
  }, [load])

  const openEdit = (role: RoleItem | null) => {
    setEditing(role)
    form.resetFields()
    if (role) form.setFieldsValue({ name: role.name, description: role.description })
    setChecked(role?.permissions ?? [])
    setEditOpen(true)
  }

  const save = async () => {
    const values = await form.validateFields()
    try {
      const payload = { ...values, permissions: checked }
      if (editing) {
        await api.put(`/api/roles/${editing.id}`, payload)
        message.success('角色已更新')
      } else {
        await api.post('/api/roles', payload)
        message.success('角色已创建')
      }
      setEditOpen(false)
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const remove = async (role: RoleItem) => {
    try {
      await api.delete(`/api/roles/${role.id}`)
      message.success('已删除')
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const isAdminRole = (r: RoleItem) => r.is_builtin && r.name === '管理员'
  const canCreate = hasPerm('act:roles.create')
  const canUpdate = hasPerm('act:roles.update')
  const canDelete = hasPerm('act:roles.delete')
  const builtinCount = roles.filter((r) => r.is_builtin).length

  return (
    <div>
      <PageHeader
        eyebrow="ROLES"
        label="角色"
        title={roles.length > 0 ? `${roles.length} 个角色` : '角色'}
        meta={roles.length > 0 && `${builtinCount} 个内置 · ${roles.length - builtinCount} 个自定义`}
        extra={canCreate && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>
            新建角色
          </Button>
        )}
      />

      <Table
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={roles}
        pagination={false}
        columns={[
          { title: 'ID', dataIndex: 'id', width: 60 },
          {
            title: '角色名',
            dataIndex: 'name',
            width: 160,
            render: (v: string, r) => (
              <Space>
                {v}
                {r.is_builtin && (
                  <Chip>{isAdminRole(r) && <LockOutlined />}内置</Chip>
                )}
              </Space>
            ),
          },
          { title: '说明', dataIndex: 'description', width: 220 },
          {
            title: '权限',
            dataIndex: 'permissions',
            render: (v: string[], r) =>
              isAdminRole(r) ? (
                <Chip tone="accent">全部权限</Chip>
              ) : (
                <Space size={4} wrap>
                  {v.map((code) => (
                    <Chip key={code} tone={code.startsWith('page:') ? 'accent' : 'neutral'}>
                      {codeLabel[code] ?? code}
                    </Chip>
                  ))}
                </Space>
              ),
          },
          { title: '使用人数', dataIndex: 'user_count', width: 90 },
          {
            title: '操作',
            width: 160,
            render: (_, r) => (
              <Space>
                {canUpdate && (
                  <Button size="small" disabled={isAdminRole(r)} onClick={() => openEdit(r)}>
                    编辑
                  </Button>
                )}
                {canDelete && (
                  <Popconfirm
                    title={`删除角色 ${r.name}？`}
                    onConfirm={() => remove(r)}
                    disabled={r.is_builtin}
                  >
                    <Button size="small" danger disabled={r.is_builtin}>
                      删除
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={editing ? `编辑角色 — ${editing.name}` : '新建角色'}
        open={editOpen}
        onOk={save}
        onCancel={() => setEditOpen(false)}
        width={560}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item name="name" label="角色名" rules={[{ required: true, message: '请输入角色名' }]}>
            <Input disabled={!!editing?.is_builtin} placeholder="如: 运维、实习生" />
          </Form.Item>
          <Form.Item name="description" label="说明">
            <Input placeholder="这个角色是做什么的" />
          </Form.Item>
        </Form>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          权限（页面控制菜单可见，动作控制页面内按钮，独立勾选）：
        </Typography.Text>
        <Tree
          checkable
          checkStrictly
          defaultExpandAll
          selectable={false}
          treeData={treeData}
          checkedKeys={{ checked, halfChecked: [] }}
          onCheck={(keys) => {
            const arr = Array.isArray(keys) ? keys : keys.checked
            setChecked(arr as string[])
          }}
          style={{ marginTop: 8, padding: 8 }}
        />
      </Modal>
    </div>
  )
}

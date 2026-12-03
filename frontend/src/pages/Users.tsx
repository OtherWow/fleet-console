import { PlusOutlined } from '@ant-design/icons'
import {
  App as AntdApp, Button, Form, Input, Modal, Popconfirm, Radio, Select, Space,
  Switch, Table, Tooltip, Typography,
} from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, errMsg } from '../api/client'
import { Chip, Mono, PageHeader } from '../components/ui'
import { getAuth, hasPerm } from '../store/auth'
import type { PermKey, PermTree, RoleItem, UserItem } from '../types'

/** 个人权限三态：跟随角色 / 额外允许 / 明确拒绝 */
type Override = 'inherit' | 'allow' | 'deny'

/** 权限树拍平成行：页面行 + 其下动作行 */
interface PermRow {
  key: PermKey
  label: string
  isPage: boolean
}

export default function Users() {
  const { message } = AntdApp.useApp()
  const [users, setUsers] = useState<UserItem[]>([])
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [tree, setTree] = useState<PermTree>({ pages: [] })
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [resetUser, setResetUser] = useState<UserItem | null>(null)
  const [permUser, setPermUser] = useState<UserItem | null>(null)
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  const [form] = Form.useForm()
  const [resetForm] = Form.useForm()
  const me = getAuth()

  const canCreate = hasPerm('act:users.create')
  const canUpdate = hasPerm('act:users.update')
  const canDelete = hasPerm('act:users.delete')
  const activeCount = users.filter((u) => u.is_active).length

  const roleOptions = useMemo(
    () => roles.map((r) => ({ value: r.id, label: r.name })),
    [roles],
  )
  const rolePermsById = useMemo(
    () => Object.fromEntries(roles.map((r) => [r.id, new Set(r.permissions)])),
    [roles],
  )
  const permRows: PermRow[] = useMemo(
    () =>
      tree.pages.flatMap((p) => [
        { key: p.code, label: `${p.name}（页面）`, isPage: true },
        ...p.actions.map((a) => ({ key: a.code, label: `└ ${a.name}`, isPage: false })),
      ]),
    [tree],
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [{ data: us }, { data: rs }, { data: t }] = await Promise.all([
        api.get<UserItem[]>('/api/users'),
        api.get<RoleItem[]>('/api/roles'),
        api.get<PermTree>('/api/perms/tree'),
      ])
      setUsers(us)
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

  const createUser = async () => {
    const values = await form.validateFields()
    try {
      await api.post('/api/users', values)
      message.success('用户已创建')
      setCreateOpen(false)
      form.resetFields()
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const changeRoles = async (user: UserItem, roleIds: number[]) => {
    if (roleIds.length === 0) {
      message.warning('至少保留一个角色')
      return
    }
    try {
      await api.put(`/api/users/${user.id}`, { role_ids: roleIds })
      message.success('角色已更新')
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const toggleActive = async (user: UserItem, active: boolean) => {
    try {
      await api.put(`/api/users/${user.id}`, { is_active: active })
      message.success(active ? '已启用' : '已停用')
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const resetPassword = async () => {
    const values = await resetForm.validateFields()
    try {
      await api.put(`/api/users/${resetUser!.id}`, { password: values.password })
      message.success('密码已重置')
      setResetUser(null)
      resetForm.resetFields()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const removeUser = async (user: UserItem) => {
    try {
      await api.delete(`/api/users/${user.id}`)
      message.success('已删除')
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const openPermModal = (user: UserItem) => {
    const state: Record<string, Override> = {}
    for (const row of permRows) {
      state[row.key] = user.perm_deny.includes(row.key)
        ? 'deny'
        : user.perm_allow.includes(row.key)
          ? 'allow'
          : 'inherit'
    }
    setOverrides(state)
    setPermUser(user)
  }

  const savePerms = async () => {
    const allow = Object.entries(overrides).filter(([, v]) => v === 'allow').map(([k]) => k)
    const deny = Object.entries(overrides).filter(([, v]) => v === 'deny').map(([k]) => k)
    try {
      await api.put(`/api/users/${permUser!.id}`, { perm_allow: allow, perm_deny: deny })
      message.success('个人权限已保存')
      setPermUser(null)
      await load()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  const permUserRolePerms: Set<PermKey> = permUser?.active_role_id
    ? rolePermsById[permUser.active_role_id] ?? new Set()
    : new Set()

  return (
    <div>
      <PageHeader
        eyebrow="USERS"
        label="用户"
        title={users.length > 0 ? `${users.length} 个用户` : '用户'}
        meta={users.length > 0 && (
          `${activeCount} 个启用${users.length > activeCount ? ` · ${users.length - activeCount} 个停用` : ''} · ${roles.length} 个角色`
        )}
        extra={canCreate && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建用户
          </Button>
        )}
      />

      <Table
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={users}
        pagination={false}
        columns={[
          { title: 'ID', dataIndex: 'id', width: 60 },
          {
            title: '用户名',
            dataIndex: 'username',
            render: (v: string, r) => (
              <Space>
                {v}
                {r.username === me?.username && <Chip>当前</Chip>}
              </Space>
            ),
          },
          {
            title: '角色（多选）',
            dataIndex: 'role_ids',
            width: 240,
            render: (v: number[], r) =>
              !canUpdate ? (
                <Space size={4} wrap>
                  {r.role_names.map((n) => (
                    <Chip key={n} tone={n === r.active_role_name ? 'accent' : 'neutral'}>{n}</Chip>
                  ))}
                </Space>
              ) : (
                <Select
                  size="small"
                  mode="multiple"
                  value={v}
                  style={{ minWidth: 200 }}
                  onChange={(roleIds) => changeRoles(r, roleIds as number[])}
                  options={roleOptions}
                  placeholder="选择角色"
                />
              ),
          },
          {
            title: '激活角色',
            dataIndex: 'active_role_name',
            width: 110,
            render: (v: string) => <Chip tone="accent">{v}</Chip>,
          },
          {
            title: '个人权限',
            width: 150,
            render: (_, r) => (
              <Space size={4}>
                {r.perm_allow.length > 0 && <Chip tone="positive" mono>+{r.perm_allow.length}</Chip>}
                {r.perm_deny.length > 0 && <Chip tone="negative" mono>-{r.perm_deny.length}</Chip>}
                {r.perm_allow.length + r.perm_deny.length === 0 && (
                  <Typography.Text type="secondary">跟随角色</Typography.Text>
                )}
              </Space>
            ),
          },
          {
            title: '状态',
            dataIndex: 'is_active',
            width: 70,
            render: (v: boolean, r) => (
              <Switch
                size="small"
                checked={v}
                disabled={r.username === me?.username || !canUpdate}
                onChange={(checked) => toggleActive(r, checked)}
              />
            ),
          },
          {
            title: '创建时间',
            dataIndex: 'created_at',
            width: 150,
            render: (v: string) => <Mono>{dayjs(v).format('YYYY-MM-DD HH:mm')}</Mono>,
          },
          {
            title: '操作',
            render: (_, r) => (
              <Space>
                {canUpdate && (
                  <Tooltip title="配置个人权限（在角色之外单独允许/拒绝）">
                    <Button
                      size="small"
                      disabled={r.username === 'admin'}
                      onClick={() => openPermModal(r)}
                    >
                      权限
                    </Button>
                  </Tooltip>
                )}
                {canUpdate && (
                  <Button size="small" onClick={() => setResetUser(r)}>
                    重置密码
                  </Button>
                )}
                {canDelete && r.username !== me?.username && r.username !== 'admin' && (
                  <Popconfirm title={`删除用户 ${r.username}？`} onConfirm={() => removeUser(r)}>
                    <Button size="small" danger>
                      删除
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />

      {/* 新建用户 */}
      <Modal
        title="新建用户"
        open={createOpen}
        onOk={createUser}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item name="username" label="用户名" rules={[{ required: true, min: 2 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="password" label="初始密码" rules={[{ required: true, min: 6 }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="role_ids" label="角色（可多选，第一个为默认激活角色）" rules={[{ required: true, message: '请选择角色' }]}>
            <Select mode="multiple" options={roleOptions} placeholder="选择角色" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 重置密码 */}
      <Modal
        title={`重置密码 — ${resetUser?.username ?? ''}`}
        open={!!resetUser}
        onOk={resetPassword}
        onCancel={() => setResetUser(null)}
        destroyOnHidden
      >
        <Form form={resetForm} layout="vertical">
          <Form.Item name="password" label="新密码" rules={[{ required: true, min: 6 }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 个人权限配置 */}
      <Modal
        title={`个人权限 — ${permUser?.username ?? ''}（激活角色: ${permUser?.active_role_name ?? '-'}）`}
        open={!!permUser}
        onOk={savePerms}
        onCancel={() => setPermUser(null)}
        width={680}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          生效权限 = (角色权限 + 额外允许) − 明确拒绝。页面码控制菜单可见，动作码控制按钮。
        </Typography.Paragraph>
        <Table
          rowKey="key"
          size="small"
          pagination={false}
          dataSource={permRows}
          columns={[
            {
              title: '权限节点',
              dataIndex: 'label',
              render: (v: string, row) => (
                <Space size={6}>
                  <Typography.Text strong={row.isPage}>{v}</Typography.Text>
                  <Mono>{row.key}</Mono>
                </Space>
              ),
            },
            {
              title: '角色是否包含',
              width: 110,
              render: (_, row) =>
                permUserRolePerms.has(row.key) ? <Chip tone="accent">包含</Chip> : <Chip>不含</Chip>,
            },
            {
              title: '个人配置',
              width: 280,
              render: (_, row) => (
                <Radio.Group
                  size="small"
                  value={overrides[row.key] ?? 'inherit'}
                  onChange={(e) => setOverrides((prev) => ({ ...prev, [row.key]: e.target.value }))}
                  options={[
                    { value: 'inherit', label: '跟随角色' },
                    { value: 'allow', label: '额外允许' },
                    { value: 'deny', label: '明确拒绝' },
                  ]}
                  optionType="button"
                />
              ),
            },
          ]}
        />
      </Modal>
    </div>
  )
}

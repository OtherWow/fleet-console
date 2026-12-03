import { App as AntdApp, AutoComplete, Form, Input, InputNumber, Modal, Select } from 'antd'
import { useEffect } from 'react'
import { api, errMsg } from '../api/client'
import type { ServerItem } from '../types'

interface Props {
  open: boolean
  /** 传入则为编辑，否则为新增 */
  server?: ServerItem | null
  /** 已有标签候选（供下拉选择/搜索，也可自由输入新标签） */
  tagOptions?: string[]
  onClose: () => void
  onSaved: () => void
}

export default function ServerFormModal({ open, server, tagOptions = [], onClose, onSaved }: Props) {
  const [form] = Form.useForm()
  const { message } = AntdApp.useApp()
  const isEdit = !!server

  useEffect(() => {
    if (open) {
      form.resetFields()
      if (server) {
        form.setFieldsValue({
          name: server.name, host: server.host, port: server.port,
          provider: server.provider, region: server.region,
          username: server.username, auth_type: server.auth_type,
          tags: server.tags.split(',').filter(Boolean), note: server.note,
        })
      }
    }
  }, [open, server, form])

  const submit = async () => {
    const values = await form.validateFields()
    // 标签在表单里是数组，后端存逗号分隔字符串
    values.tags = ((values.tags ?? []) as string[]).map((t) => t.trim()).filter(Boolean).join(',')
    try {
      if (isEdit) {
        // 编辑时凭据留空表示不修改
        if (!values.secret) delete values.secret
        await api.put(`/api/servers/${server!.id}`, values)
      } else {
        await api.post('/api/servers', values)
      }
      message.success(isEdit ? '已保存' : '已添加')
      onSaved()
      onClose()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  return (
    <Modal
      title={isEdit ? `编辑服务器 — ${server!.name}` : '添加服务器'}
      open={open}
      onOk={submit}
      onCancel={onClose}
      width={520}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" initialValues={{ port: 22, username: 'root', auth_type: 'password' }}>
        <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
          <Input placeholder="如: web-prod-01" />
        </Form.Item>
        <Form.Item name="host" label="主机地址" rules={[{ required: true, message: '请输入 IP 或域名' }]}>
          <Input placeholder="IP 或域名" />
        </Form.Item>
        <div style={{ display: 'flex', gap: 12 }}>
          <Form.Item name="provider" label="厂商" style={{ flex: 1 }}>
            <AutoComplete
              placeholder="如: 腾讯云"
              options={['腾讯云', '阿里云', 'AWS', '华为云', 'Azure', '自建机房'].map((v) => ({ value: v }))}
              filterOption={(input, option) => (option?.value ?? '').includes(input)}
            />
          </Form.Item>
          <Form.Item name="region" label="地区" style={{ flex: 1 }}>
            <AutoComplete
              placeholder="如: 东京"
              options={['东京', '香港', '新加坡', '上海', '北京', '广州', '硅谷'].map((v) => ({ value: v }))}
              filterOption={(input, option) => (option?.value ?? '').includes(input)}
            />
          </Form.Item>
        </div>
        <div style={{ display: 'flex', gap: 12 }}>
          <Form.Item name="port" label="SSH 端口" style={{ flex: 1 }} rules={[{ required: true }]}>
            <InputNumber min={1} max={65535} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="username" label="登录用户" style={{ flex: 1 }} rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="auth_type" label="认证方式" style={{ flex: 1 }}>
            <Select
              options={[
                { value: 'password', label: '密码' },
                { value: 'key', label: '私钥' },
              ]}
            />
          </Form.Item>
        </div>
        <Form.Item
          noStyle
          shouldUpdate={(prev, cur) => prev.auth_type !== cur.auth_type}
        >
          {({ getFieldValue }) =>
            getFieldValue('auth_type') === 'key' ? (
              <Form.Item
                name="secret"
                label={isEdit ? '私钥（留空则不修改）' : '私钥'}
                rules={isEdit ? [] : [{ required: true, message: '请粘贴私钥内容' }]}
              >
                <Input.TextArea rows={4} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
              </Form.Item>
            ) : (
              <Form.Item
                name="secret"
                label={isEdit ? '密码（留空则不修改）' : '密码'}
                rules={isEdit ? [] : [{ required: true, message: '请输入密码' }]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            )
          }
        </Form.Item>
        <Form.Item name="tags" label="标签">
          <Select
            mode="tags"
            placeholder="从已有标签选择，或输入新标签后回车"
            options={tagOptions.map((t) => ({ value: t }))}
            tokenSeparators={[',', '，']}
            optionFilterProp="value"
          />
        </Form.Item>
        <Form.Item name="note" label="业务备注">
          <Input.TextArea rows={3} placeholder="这台服务器是干什么的、注意事项等" />
        </Form.Item>
      </Form>
    </Modal>
  )
}

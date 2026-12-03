import { App as AntdApp, Form, Input, Modal } from 'antd'
import { api, errMsg } from '../api/client'

interface Props {
  open: boolean
  onClose: () => void
  /** 强制修改密码时不允许关闭 */
  forced?: boolean
  onSuccess?: () => void
}

export default function ChangePasswordModal({ open, onClose, forced, onSuccess }: Props) {
  const [form] = Form.useForm()
  const { message } = AntdApp.useApp()

  const submit = async () => {
    const values = await form.validateFields()
    try {
      await api.post('/api/auth/change-password', {
        old_password: values.old_password,
        new_password: values.new_password,
      })
      message.success('密码修改成功')
      form.resetFields()
      onSuccess?.()
      onClose()
    } catch (e) {
      message.error(errMsg(e))
    }
  }

  return (
    <Modal
      title={forced ? '首次登录，请修改初始密码' : '修改密码'}
      open={open}
      onOk={submit}
      onCancel={forced ? undefined : onClose}
      closable={!forced}
      maskClosable={false}
      cancelButtonProps={forced ? { style: { display: 'none' } } : undefined}
      destroyOnHidden
    >
      <Form form={form} layout="vertical">
        <Form.Item name="old_password" label="原密码" rules={[{ required: true, message: '请输入原密码' }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item
          name="new_password"
          label="新密码"
          rules={[
            { required: true, message: '请输入新密码' },
            { min: 6, message: '至少 6 位' },
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirm"
          label="确认新密码"
          dependencies={['new_password']}
          rules={[
            { required: true, message: '请再次输入新密码' },
            ({ getFieldValue }) => ({
              validator(_, value) {
                if (!value || getFieldValue('new_password') === value) return Promise.resolve()
                return Promise.reject(new Error('两次输入不一致'))
              },
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </Form>
    </Modal>
  )
}

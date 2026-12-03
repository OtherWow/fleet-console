import { Button, Result, Typography } from 'antd'
import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  /** 变化时自动清除错误（通常传 location.pathname，切换路由后恢复） */
  resetKey?: unknown
  children: ReactNode
}
interface State {
  error: Error | null
}

/**
 * 页面级错误边界：单个页面渲染崩溃时兜底展示，避免整个应用白屏。
 * 路由切换（resetKey 变化）后自动重置，用户可离开出错页面继续使用。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null })
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('页面渲染出错:', error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <Result
          status="error"
          title="页面出错了"
          subTitle="该页面渲染时发生异常，你可以重试或切换到其他页面。"
          extra={[
            <Button key="retry" type="primary" onClick={() => this.setState({ error: null })}>
              重试
            </Button>,
            <Button key="reload" onClick={() => window.location.reload()}>
              刷新页面
            </Button>,
          ]}
        >
          <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
            {this.state.error.message}
          </Typography.Paragraph>
        </Result>
      )
    }
    return this.props.children
  }
}

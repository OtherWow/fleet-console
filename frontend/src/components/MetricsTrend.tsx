import { App as AntdApp, Empty, Segmented, Space, Spin, Typography, theme } from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useState } from 'react'
import {
  CartesianGrid, Line, LineChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api, errMsg } from '../api/client'
import { isLightColor } from '../theme/tokens'
import type { MetricPoint } from '../types'

type Range = '1h' | '6h' | '24h' | '7d'
const RANGES: { label: string; value: Range }[] = [
  { label: '近 1 小时', value: '1h' },
  { label: '近 6 小时', value: '6h' },
  { label: '近 24 小时', value: '24h' },
  { label: '近 7 天', value: '7d' },
]

// 曲线颜色取自站内同一组标识色（与星图分组、运行方式一致），亮色模式下加深
const SERIES = { cpu: '#ecc98f', mem: '#acd6e8', disk: '#c3bcf2', rx: '#ace0cf', tx: '#e3b3c4' }

export default function MetricsTrend({ serverId }: { serverId: number }) {
  const { token } = theme.useToken()
  const { message } = AntdApp.useApp()
  const [range, setRange] = useState<Range>('24h')
  const [data, setData] = useState<MetricPoint[]>([])
  const [loading, setLoading] = useState(true)
  const light = isLightColor(token.colorBgLayout)
  const COLORS = Object.fromEntries(
    Object.entries(SERIES).map(([k, c]) => [k, light ? `color-mix(in srgb, ${c} 45%, #1f2937)` : c]),
  ) as typeof SERIES

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get<MetricPoint[]>(`/api/servers/${serverId}/metrics`, {
        params: { range },
      })
      setData(data)
    } catch (e) {
      message.error(errMsg(e, '加载趋势失败'))
    } finally {
      setLoading(false)
    }
  }, [serverId, range, message])

  useEffect(() => {
    load()
  }, [load])

  // 7 天跨度显示日期，其余只显示时分
  const fmt = range === '7d' ? 'MM-DD HH:mm' : 'HH:mm'
  const rows = data.map((d) => ({ ...d, t: dayjs(d.collected_at).format(fmt) }))

  const axis = { stroke: token.colorTextTertiary, fontSize: 12 }
  const tooltipStyle = {
    background: token.colorBgElevated,
    border: `1px solid ${token.colorBorderSecondary}`,
    borderRadius: token.borderRadius,
    color: token.colorText,
  }

  const chart = (
    lines: { key: keyof MetricPoint; name: string; color: string }[],
    unit: string,
    yDomain: [number | string, number | string],
  ) => (
    <ResponsiveContainer width="100%" height={280}>
      <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={token.colorBorderSecondary} />
        <XAxis dataKey="t" tick={axis} minTickGap={40} />
        <YAxis tick={axis} domain={yDomain} width={52} unit={unit} />
        <Tooltip
          contentStyle={tooltipStyle}
          labelStyle={{ color: token.colorTextSecondary }}
          formatter={(v, n) => [v == null ? '无数据' : `${v}${unit}`, n]}
        />
        <Legend />
        {lines.map((l) => (
          <Line
            key={l.key as string}
            type="monotone"
            dataKey={l.key as string}
            name={l.name}
            stroke={l.color}
            dot={false}
            strokeWidth={2}
            connectNulls={false}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  )

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Space style={{ justifyContent: 'space-between', width: '100%' }}>
        <Segmented
          options={RANGES}
          value={range}
          onChange={(v) => setRange(v as Range)}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          每 5 分钟自动采集，共 {data.length} 个数据点
        </Typography.Text>
      </Space>

      <Spin spinning={loading}>
        {!loading && data.length === 0 ? (
          <Empty description="暂无趋势数据，等定时采集积累后自动显示（每 5 分钟一个点）" />
        ) : (
          <Space direction="vertical" size={24} style={{ width: '100%' }}>
            <div>
              <Typography.Text strong>资源使用率</Typography.Text>
              {chart(
                [
                  { key: 'cpu_pct', name: 'CPU', color: COLORS.cpu },
                  { key: 'mem_pct', name: '内存', color: COLORS.mem },
                  { key: 'disk_pct', name: '磁盘', color: COLORS.disk },
                ],
                '%',
                [0, 100],
              )}
            </div>
            <div>
              <Typography.Text strong>网络速率</Typography.Text>
              {chart(
                [
                  { key: 'net_rx_kbps', name: '入 (下行)', color: COLORS.rx },
                  { key: 'net_tx_kbps', name: '出 (上行)', color: COLORS.tx },
                ],
                ' KB/s',
                [0, 'auto'],
              )}
            </div>
          </Space>
        )}
      </Spin>
    </Space>
  )
}

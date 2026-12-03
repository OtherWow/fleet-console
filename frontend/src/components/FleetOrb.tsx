import { theme } from 'antd'
import { type ReactNode, useMemo, useState } from 'react'
import FleetCanvas, { type CanvasGroup } from './FleetCanvas'
import OrbCanvas from './OrbCanvas'
import { MONO, isLightColor } from '../theme/tokens'

/** 分组（厂商·地区）的标识色：柔和的浅色系，循环取用 */
export const GROUP_COLORS = ['#c3bcf2', '#ace0cf', '#ecc98f', '#acd6e8', '#e3b3c4', '#d9dad6']

export interface FleetNode {
  id: number
  name: string
  status?: string | null
  /** 三项占用率里最高的那个，用来决定节点大小上的告警环 */
  worst?: number | null
}

export interface FleetGroup {
  name: string
  nodes: FleetNode[]
}

/** 光球：见 OrbCanvas。accent 参数保留兼容，光球自身用固定的金 / 红橙配色 */
export function Orb({ size = 200, light = false }: { size?: number; accent?: string; light?: boolean }) {
  return <OrbCanvas size={size} light={light} />
}

const VB_W = 1200
const CX = VB_W / 2
/** 每个节点占的行高、分组之间的间隔、分组最小高度（viewBox 单位） */
const ROW = 26
const GAP = 22
const MIN_SLOT = 64

/**
 * 服务器星图（总览页）：中心是光球，每个「厂商 · 地区」分组是一个枢纽，
 * 组内每台服务器是枢纽外侧的一个节点；连线上有光点从光球流向各组。
 * 鼠标停在节点上弹出预览信息卡；单击节点直接滑出右侧详情抽屉。
 */
export default function FleetOrb({
  groups,
  onOpen,
  renderTip,
}: {
  groups: FleetGroup[]
  onOpen: (id: number) => void
  /** 悬停信息卡的内容；不传就没有信息卡 */
  renderTip?: (id: number) => ReactNode
}) {
  const { token } = theme.useToken()
  const [hover, setHover] = useState<number | null>(null)
  // 分组色是给深色底配的浅色；亮色模式下压深一些，保证在白底上读得清
  const light = isLightColor(token.colorBgLayout)
  const ink = (c: string) => (light ? `color-mix(in srgb, ${c} 45%, #1f2937)` : c)

  const { layout, height } = useMemo(() => {
    const slot = (g: FleetGroup) => Math.max(g.nodes.length * ROW, MIN_SLOT)
    // 大的分组先放，每次放到当前较矮的一侧；颜色仍按原始顺序取，和下面的卡片分组对应
    const sides: { gi: number; h: number }[][] = [[], []]
    const used = [0, 0]
    groups
      .map((g, gi) => ({ gi, h: slot(g) }))
      .sort((x, y) => y.h - x.h || x.gi - y.gi)
      .forEach((it) => {
        const k = used[0] <= used[1] ? 0 : 1
        sides[k].push(it)
        used[k] += it.h + GAP
      })
    const h = Math.max(380, Math.max(...used) - GAP + 90)
    const cy = h / 2
    const out: {
      name: string; color: string; hx: number; hy: number; mx: number; my: number; path: string; right: boolean; below: boolean
      nodes: (FleetNode & { x: number; y: number })[]
    }[] = []
    sides.forEach((list, k) => {
      const dir = k === 0 ? 1 : -1
      // 同侧按原始顺序自上而下排
      list.sort((x, y) => x.gi - y.gi)
      let y = cy - (used[k] - GAP) / 2
      for (const it of list) {
        const g = groups[it.gi]
        const hy = y + it.h / 2
        y += it.h + GAP
        // 枢纽落在以光球为中心的椭圆上：越靠上下两端越往中间收
        const t = (hy - cy) / (h / 2 + 60)
        const hx = CX + dir * Math.max(240, 330 * Math.sqrt(1 - t * t))
        const count = g.nodes.length
        const nodes = g.nodes.map((node, i) => ({
          ...node,
          // 一行一个，中间的往外鼓成一道弧
          x: hx + dir * (72 + 34 * Math.sin((Math.PI * (i + 0.5)) / count)),
          y: hy + (i - (count - 1) / 2) * ROW,
        }))
        const mx = (CX + hx) / 2
        const my = (cy + hy) / 2 - 30 * dir
        out.push({
          name: g.name, color: GROUP_COLORS[it.gi % GROUP_COLORS.length], hx, hy, mx, my, nodes,
          path: `M${CX},${cy} Q${mx},${my} ${hx},${hy}`, right: dir === 1, below: hy > cy + 1,
        })
      }
    })
    return { layout: out, height: h }
  }, [groups])
  const CY = height / 2

  const hovered = useMemo(() => {
    if (hover == null) return null
    for (const g of layout) {
      const n = g.nodes.find((x) => x.id === hover)
      if (n) return { x: n.x, y: n.y, right: g.right }
    }
    return null
  }, [hover, layout])
  const tip = hovered && renderTip ? renderTip(hover!) : null

  const statusColor = (s?: string | null) =>
    s === 'online' ? token.colorSuccess : s === 'offline' ? token.colorError : s === 'error' ? token.colorWarning : token.colorTextQuaternary

  // 交给图形层的数据：只在布局或配色变化时重建，悬停不触发动画重启
  const canvasGroups = useMemo<CanvasGroup[]>(() => layout.map((g) => ({
    color: ink(g.color), hx: g.hx, hy: g.hy, mx: g.mx, my: g.my, right: g.right,
    nodes: g.nodes.map((n) => {
      const w = n.status === 'online' ? n.worst ?? 0 : 0
      return { id: n.id, x: n.x, y: n.y, color: statusColor(n.status), online: n.status === 'online', load: w >= 85 ? 2 : w >= 60 ? 1 : 0 }
    }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [layout, light, token.colorSuccess, token.colorError, token.colorWarning, token.colorTextQuaternary])

  const yRatio = hovered ? hovered.y / height : 0.5
  const isMid = yRatio >= 0.42 && yRatio <= 0.58

  return (
    <div className="fleet" style={{ ['--fleet-ar' as string]: (VB_W / height).toFixed(4) }}>
      {/* 图形层：光带、弧线、流动光点、枢纽线框球、服务器晶体 */}
      <FleetCanvas
        groups={canvasGroups} vbW={VB_W} vbH={height} cx={CX} cy={CY} hover={hover} light={light}
        accent={token.colorPrimary} warn={token.colorWarning} danger={token.colorError}
      />

      {/* 光球叠在中心 */}
      <div className="fleet-orb" style={{ left: `${(CX / VB_W) * 100}%`, top: `${(CY / height) * 100}%` }}>
        <Orb size={340} light={light} />
      </div>

      {/* 文字与点击区域 */}
      <svg viewBox={`0 0 ${VB_W} ${height}`} className="fleet-svg" role="img" aria-label="服务器星图">
        {layout.map((g) => g.nodes.map((n) => {
          const on = hover === n.id
          return (
            <g
              key={n.id}
              className="fleet-node"
              transform={`translate(${n.x},${n.y})`}
              onClick={() => {
                setHover(null)
                onOpen(n.id)
              }}
              onMouseEnter={() => setHover(n.id)}
              onMouseLeave={() => setHover(null)}
            >
              <circle r="16" fill="transparent" />
              <text
                x={g.right ? 18 : -18} y="4" textAnchor={g.right ? 'start' : 'end'}
                fontSize="12" fill={on ? token.colorText : token.colorTextSecondary}
                className="fleet-label"
              >
                {n.name}
              </text>
            </g>
          )
        }))}

        {/* 分组标签：写在枢纽靠光球的一侧，上半区在枢纽上方、下半区在下方，避开连线和节点 */}
        {layout.map((g) => (
          <text
            key={g.name} x={g.hx + (g.right ? 18 : -18)} y={g.hy + (g.below ? 36 : -26)}
            textAnchor={g.right ? 'end' : 'start'} pointerEvents="none"
            fontSize="12" fontWeight="500" fill={ink(g.color)} className="fleet-label"
          >
            {g.name}
            <tspan dx="6" fontFamily={MONO} fontSize="11" fill={token.colorTextTertiary}>{g.nodes.length}</tspan>
          </text>
        ))}
      </svg>

      {/* 悬停信息卡：不接收鼠标事件，单击节点直接滑出右侧详情抽屉 */}
      {hovered && tip && (
        <div
          key={hover}
          className={`fleet-tip glass${isMid ? ' mid' : ''}`}
          style={{
            ...(hovered.right
              ? { right: `calc(${100 - (hovered.x / VB_W) * 100}% + 20px)` }
              : { left: `calc(${(hovered.x / VB_W) * 100}% + 20px)` }),
            ...(!isMid && (hovered.y < CY
              ? { top: `max(0px, calc(${(hovered.y / height) * 100}% - 20px))` }
              : { bottom: `max(0px, calc(${100 - (hovered.y / height) * 100}% - 20px))` })),
          }}
        >
          {tip}
        </div>
      )}
    </div>
  )
}

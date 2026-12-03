import { useEffect, useRef } from 'react'

/**
 * 服务器星图的图形层（Canvas）：光球→枢纽的光带、枢纽→服务器的弧线、流动的数据光点、
 * 枢纽的迷你线框球、服务器节点的旋转晶体。文字和点击区域仍由上层 SVG 负责。
 * 坐标沿用 SVG 的 viewBox 单位，绘制时按容器实际宽度缩放。
 * 动画循环先排下一帧再执行本帧；prefers-reduced-motion 时只画静帧。
 */

type V3 = [number, number, number]

export interface CanvasNode {
  id: number
  x: number
  y: number
  color: string
  online: boolean
  /** 0 正常 / 1 偏高 / 2 过高 */
  load: 0 | 1 | 2
}

export interface CanvasGroup {
  color: string
  hx: number
  hy: number
  /** 光球 → 枢纽的二次曲线控制点 */
  mx: number
  my: number
  right: boolean
  nodes: CanvasNode[]
}

interface Props {
  groups: CanvasGroup[]
  vbW: number
  vbH: number
  cx: number
  cy: number
  hover: number | null
  light: boolean
  accent: string
  warn: string
  danger: string
}

/** 把任意 CSS 颜色转成 rgb 三元组（借 canvas 解析，兼容 color-mix 等写法） */
const rgbCache = new Map<string, [number, number, number]>()
function toRGB(color: string): [number, number, number] {
  const hit = rgbCache.get(color)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = c.height = 1
  const x = c.getContext('2d')!
  x.fillStyle = '#000'
  x.fillStyle = color
  x.fillRect(0, 0, 1, 1)
  const d = x.getImageData(0, 0, 1, 1).data
  const v: [number, number, number] = [d[0], d[1], d[2]]
  rgbCache.set(color, v)
  return v
}
const rgba = (c: [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`
const mixWhite = (c: [number, number, number], k: number): [number, number, number] =>
  [c[0] + (255 - c[0]) * k, c[1] + (255 - c[1]) * k, c[2] + (255 - c[2]) * k]

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** 一次细分的二十面体（42 点），做枢纽的迷你线框球 */
function miniSphere() {
  const t = (1 + Math.sqrt(5)) / 2
  const verts: V3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
    [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => norm(v as V3))
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  const cache = new Map<string, number>()
  const mid = (a: number, b: number) => {
    const k = a < b ? `${a}_${b}` : `${b}_${a}`
    let i = cache.get(k)
    if (i === undefined) {
      const p = verts[a], q = verts[b]
      i = verts.push(norm([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2])) - 1
      cache.set(k, i)
    }
    return i
  }
  const edges = new Set<string>()
  const add = (a: number, b: number) => edges.add(a < b ? `${a}_${b}` : `${b}_${a}`)
  for (const [a, b, c] of faces) {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
    for (const [p, q, r] of [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]) { add(p, q); add(q, r); add(r, p) }
  }
  return { verts, edges: [...edges].map((k) => k.split('_').map(Number) as [number, number]) }
}
const SPHERE = miniSphere()
/** 八面体：服务器节点的小晶体 */
const OCTA = {
  verts: [[0, 1.25, 0], [0, -1.25, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as V3[],
  edges: [[0, 2], [0, 3], [0, 4], [0, 5], [1, 2], [1, 3], [1, 4], [1, 5], [2, 4], [4, 3], [3, 5], [5, 2]] as [number, number][],
}

const rot = (v: V3, ry: number, rx: number): V3 => {
  const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx)
  const x1 = v[0] * cy + v[2] * sy
  const z1 = -v[0] * sy + v[2] * cy
  return [x1, v[1] * cx - z1 * sx, v[1] * sx + z1 * cx]
}

const qpt = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, t: number) => {
  const m = 1 - t
  return [m * m * x0 + 2 * m * t * x1 + t * t * x2, m * m * y0 + 2 * m * t * y1 + t * t * y2]
}

/** 枢纽 → 服务器弧线的控制点：往外侧轻轻鼓起 */
const spokeCtrl = (g: CanvasGroup, n: CanvasNode) => {
  const dx = n.x - g.hx, dy = n.y - g.hy
  return [g.hx + dx * 0.5 - dy * 0.12 * (g.right ? 1 : -1), g.hy + dy * 0.5 + Math.abs(dx) * 0.04]
}

export default function FleetCanvas({ groups, vbW, vbH, cx, cy, hover, light, accent, warn, danger }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const live = useRef({ hover })
  live.current.hover = hover

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    let scale = 1, dpr = 1

    const resize = () => {
      const w = canvas.clientWidth
      if (!w) return
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      scale = (w / vbW) * dpr
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round((w / vbW) * vbH * dpr)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    const acc = toRGB(accent)
    const warnC = toRGB(warn), dangerC = toRGB(danger)
    const gs = groups.map((g, gi) => ({
      ...g,
      c: toRGB(g.color),
      seed: gi * 1.7,
      nodes: g.nodes.map((n, ni) => ({ ...n, c: toRGB(n.color), seed: (n.id * 0.73 + ni * 1.31) % 6.28, ctrl: spokeCtrl(g, n) })),
    }))
    // 深色底用叠加发光；浅色底用普通混合，避免发白
    const blend: GlobalCompositeOperation = light ? 'source-over' : 'lighter'

    let raf = 0
    let last = performance.now()
    let time = reduced ? 6 : 0

    const step = (now: number) => {
      const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05)
      last = now
      if (!reduced) time += dt
      const hv = live.current.hover
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      const px = 1 / scale * dpr // 1 个 CSS 像素在 viewBox 里的长度
      ctx.lineCap = 'round'

      // 1. 光球 → 枢纽的光带
      for (const g of gs) {
        const grad = ctx.createLinearGradient(cx, cy, g.hx, g.hy)
        grad.addColorStop(0, rgba(g.c, 0))
        grad.addColorStop(0.35, rgba(g.c, light ? 0.35 : 0.25))
        grad.addColorStop(1, rgba(g.c, light ? 0.85 : 0.75))
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.quadraticCurveTo(g.mx, g.my, g.hx, g.hy)
        ctx.strokeStyle = rgba(g.c, light ? 0.06 : 0.07); ctx.lineWidth = 7 * px; ctx.stroke()
        ctx.strokeStyle = grad; ctx.lineWidth = 1.2 * px; ctx.stroke()
      }

      // 2. 枢纽 → 服务器的弧线（起点枢纽色，终点状态色）
      for (const g of gs) {
        for (const n of g.nodes) {
          const on = hv === n.id
          const grad = ctx.createLinearGradient(g.hx, g.hy, n.x, n.y)
          grad.addColorStop(0, rgba(g.c, on ? 0.9 : light ? 0.5 : 0.42))
          grad.addColorStop(1, rgba(n.c, on ? 0.9 : light ? 0.35 : 0.22))
          ctx.beginPath(); ctx.moveTo(g.hx, g.hy); ctx.quadraticCurveTo(n.ctrl[0], n.ctrl[1], n.x, n.y)
          ctx.strokeStyle = grad; ctx.lineWidth = (on ? 1.3 : 0.9) * px; ctx.stroke()
        }
      }

      ctx.save()
      ctx.globalCompositeOperation = blend
      // 3. 流动光点：光球 → 枢纽（主题色彗星），枢纽 → 服务器（数据包）
      const comet = (pts: (t: number) => number[], t: number, c: [number, number, number], size: number, alpha: number) => {
        for (let k = 0; k < 7; k++) {
          const tt = t - k * 0.018
          if (tt < 0 || tt > 1) continue
          const [x, y] = pts(tt)
          const a = alpha * (1 - k / 7) * Math.sin(Math.PI * Math.min(1, t * 1.1))
          const r = size * (1 - k * 0.1) * px
          const gl = ctx.createRadialGradient(x, y, 0, x, y, r * 3)
          gl.addColorStop(0, rgba(k === 0 ? mixWhite(c, 0.6) : c, a))
          gl.addColorStop(1, rgba(c, 0))
          ctx.fillStyle = gl
          ctx.fillRect(x - r * 3, y - r * 3, r * 6, r * 6)
        }
      }
      for (const g of gs) {
        for (let k = 0; k < 2; k++) {
          const T = 3.8 + (g.seed % 1.5)
          const t = ((time + g.seed + k * T / 2) % T) / T
          comet((u) => qpt(cx, cy, g.mx, g.my, g.hx, g.hy, u), t, acc, 2.4, light ? 0.8 : 0.95)
        }
        for (const n of g.nodes) {
          const T = 2.6 + (n.seed % 1.8)
          const t = ((time + n.seed) % (T * 1.6)) / T // 每轮之间留一段空闲
          if (t <= 1) comet((u) => qpt(g.hx, g.hy, n.ctrl[0], n.ctrl[1], n.x, n.y, u), t, mixWhite(n.c, 0.2), 1.5, light ? 0.7 : 0.85)
        }
      }
      ctx.restore()

      // 4. 枢纽：迷你线框球 + 轨道环 + 发光内核
      for (const g of gs) {
        const R = 13
        ctx.save()
        ctx.globalCompositeOperation = blend
        const halo = ctx.createRadialGradient(g.hx, g.hy, 0, g.hx, g.hy, R * 2.6)
        halo.addColorStop(0, rgba(g.c, light ? 0.22 : 0.32))
        halo.addColorStop(1, rgba(g.c, 0))
        ctx.fillStyle = halo
        ctx.fillRect(g.hx - R * 2.6, g.hy - R * 2.6, R * 5.2, R * 5.2)
        ctx.restore()

        const ry = time * 0.5 + g.seed, rx = -0.4 + Math.sin(time * 0.3 + g.seed) * 0.15
        const P = SPHERE.verts.map((v) => rot(v, ry, rx))
        ctx.lineWidth = 0.6 * px
        for (const [a, b] of SPHERE.edges) {
          const z = (P[a][2] + P[b][2]) / 2
          ctx.strokeStyle = rgba(light ? g.c : mixWhite(g.c, 0.15), 0.18 + (z + 1) * 0.3)
          ctx.beginPath()
          ctx.moveTo(g.hx + P[a][0] * R, g.hy + P[a][1] * R)
          ctx.lineTo(g.hx + P[b][0] * R, g.hy + P[b][1] * R)
          ctx.stroke()
        }
        // 倾斜的轨道环 + 环上一颗小卫星
        const tilt = 0.35, orbitR = R * 1.65, ang = time * 0.9 + g.seed
        ctx.beginPath()
        ctx.ellipse(g.hx, g.hy, orbitR, orbitR * tilt, -0.35, 0, Math.PI * 2)
        ctx.strokeStyle = rgba(g.c, light ? 0.45 : 0.35); ctx.lineWidth = 0.7 * px; ctx.stroke()
        const sx = Math.cos(ang) * orbitR, sy = Math.sin(ang) * orbitR * tilt
        const sxr = g.hx + sx * Math.cos(-0.35) - sy * Math.sin(-0.35)
        const syr = g.hy + sx * Math.sin(-0.35) + sy * Math.cos(-0.35)
        ctx.fillStyle = rgba(mixWhite(g.c, 0.5), 0.95)
        ctx.beginPath(); ctx.arc(sxr, syr, 1.6 * px, 0, Math.PI * 2); ctx.fill()

        ctx.save()
        ctx.globalCompositeOperation = blend
        const core = ctx.createRadialGradient(g.hx, g.hy, 0, g.hx, g.hy, R * 0.75)
        core.addColorStop(0, rgba([255, 255, 255], light ? 0.9 : 1))
        core.addColorStop(0.3, rgba(g.c, 0.9))
        core.addColorStop(1, rgba(g.c, 0))
        ctx.fillStyle = core
        ctx.beginPath(); ctx.arc(g.hx, g.hy, R * 0.75, 0, Math.PI * 2); ctx.fill()
        ctx.restore()
      }

      // 5. 服务器节点：旋转小晶体 + 亮芯 + 在线波纹 / 负载告警环
      for (const g of gs) {
        for (const n of g.nodes) {
          const on = hv === n.id
          const s = on ? 1.3 : 1
          const blink = n.online ? 1 : 0.45 + 0.55 * Math.abs(Math.sin(time * 2.2 + n.seed))
          ctx.save()
          ctx.globalCompositeOperation = blend
          const bloom = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, 13 * s)
          bloom.addColorStop(0, rgba(n.c, (light ? 0.3 : 0.42) * blink))
          bloom.addColorStop(1, rgba(n.c, 0))
          ctx.fillStyle = bloom
          ctx.fillRect(n.x - 13 * s, n.y - 13 * s, 26 * s, 26 * s)
          if (n.online && !reduced) {
            const u = ((time + n.seed) % 3.2) / 3.2
            ctx.beginPath(); ctx.arc(n.x, n.y, (5 + u * 11) * s, 0, Math.PI * 2)
            ctx.strokeStyle = rgba(n.c, 0.55 * (1 - u)); ctx.lineWidth = 0.8 * px; ctx.stroke()
          }
          ctx.restore()

          if (n.load) {
            const c = n.load === 2 ? dangerC : warnC
            ctx.save()
            ctx.translate(n.x, n.y); ctx.rotate(time * 0.8)
            ctx.setLineDash([2.5, 2.5]); ctx.lineWidth = 1.1 * px
            ctx.strokeStyle = rgba(c, 0.9)
            ctx.beginPath(); ctx.arc(0, 0, 10.5 * s, 0, Math.PI * 2); ctx.stroke()
            ctx.restore()
          }

          const R = 5.2 * s
          const P = OCTA.verts.map((v) => rot(v, time * 0.9 + n.seed, 0.5))
          ctx.lineWidth = 0.75 * px
          for (const [a, b] of OCTA.edges) {
            const z = (P[a][2] + P[b][2]) / 2
            ctx.strokeStyle = rgba(light ? n.c : mixWhite(n.c, 0.25), (0.35 + (z + 1) * 0.32) * blink)
            ctx.beginPath()
            ctx.moveTo(n.x + P[a][0] * R, n.y + P[a][1] * R)
            ctx.lineTo(n.x + P[b][0] * R, n.y + P[b][1] * R)
            ctx.stroke()
          }
          ctx.save()
          ctx.globalCompositeOperation = blend
          const core = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, 3 * s)
          core.addColorStop(0, rgba([255, 255, 255], blink))
          core.addColorStop(0.45, rgba(n.c, 0.9 * blink))
          core.addColorStop(1, rgba(n.c, 0))
          ctx.fillStyle = core
          ctx.beginPath(); ctx.arc(n.x, n.y, 3 * s, 0, Math.PI * 2); ctx.fill()
          ctx.restore()
        }
      }
    }

    let warned = false
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      try { step(now) } catch (err) { if (!warned) { warned = true; console.error(err) } }
    }
    if (reduced) {
      // 静帧；悬停变化时由下一次 effect 重画
      step(performance.now())
      const id = window.setInterval(() => step(performance.now()), 250)
      return () => { window.clearInterval(id); ro.disconnect() }
    }
    raf = requestAnimationFrame(frame)
    return () => { cancelAnimationFrame(raf); ro.disconnect() }
  }, [groups, vbW, vbH, cx, cy, light, accent, warn, danger])

  return <canvas ref={ref} className="fleet-canvas" aria-hidden />
}

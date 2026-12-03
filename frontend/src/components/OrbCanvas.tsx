import { useEffect, useRef } from 'react'

/**
 * 光球（Canvas 程序化绘制，自研几何，不使用任何外部视频/图片素材）：
 * - 外壳：二次细分的二十面体，顶点做了随机扰动，形成不规则的测地线框，缓慢三维转动；
 * - 顶点：一部分是红橙色的发光节点，随时间明灭；
 * - 内核：一团更小、更密的暗色网格，反向转动；
 * - 热点：外壳上两三处区域周期性地被点亮，金色的碎裂线条 + 光晕；
 * - 火花：金色光点从球体边缘缓慢飘散。
 * 深色底时在球后铺一层银灰光盘，让深色线框能被看清（和参考效果一致）。
 * 动画循环先排下一帧再执行本帧，某一帧出错不会停住；prefers-reduced-motion 时只画静帧。
 */

type V3 = [number, number, number]

/** 可复现的伪随机数，保证每次刷新形状一致 */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** 二十面体细分出球面网格，返回顶点和去重后的边 */
function icosphere(level: number) {
  const t = (1 + Math.sqrt(5)) / 2
  const verts: V3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => norm(v as V3))
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  for (let l = 0; l < level; l++) {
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
    const next: number[][] = []
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    faces = next
  }
  const seen = new Set<string>()
  const edges: [number, number][] = []
  for (const f of faces) {
    for (let k = 0; k < 3; k++) {
      const a = f[k], b = f[(k + 1) % 3]
      const key = a < b ? `${a}_${b}` : `${b}_${a}`
      if (!seen.has(key)) { seen.add(key); edges.push([a, b]) }
    }
  }
  return { verts, edges }
}

interface Geometry {
  shell: { p: V3[]; dir: V3[]; edges: [number, number][]; hot: number[]; phase: number[] }
  core: { p: V3[]; edges: [number, number][] }
  hotspots: V3[]
  shards: { a: V3; b: V3; h: number }[]
}

function buildGeometry(): Geometry {
  const r = rng(20261120)
  // 外壳：扰动后的测地线框，部分边随机删掉，制造参差的轮廓
  const ico = icosphere(2)
  const p = ico.verts.map((v) => {
    const j: V3 = norm([v[0] + (r() - 0.5) * 0.16, v[1] + (r() - 0.5) * 0.16, v[2] + (r() - 0.5) * 0.16])
    const rad = 0.86 + r() * 0.2 + (r() < 0.12 ? 0.08 : 0)
    return [j[0] * rad, j[1] * rad, j[2] * rad] as V3
  })
  const edges = ico.edges.filter(() => r() > 0.1)
  const hotspots: V3[] = [norm([-0.55, -0.5, 0.65]), norm([0.25, 0.75, 0.55]), norm([0.8, 0.1, -0.55])]
  const dir = p.map((v) => norm(v))
  const hot = p.map(() => (r() < 0.18 ? 1 : r() < 0.1 ? 2 : 0))
  const phase = p.map(() => r() * Math.PI * 2)

  // 内核：一团随机点，连最近的几个邻居
  const cp: V3[] = []
  for (let i = 0; i < 70; i++) {
    const d = norm([r() - 0.5, r() - 0.5, r() - 0.5])
    const rad = 0.18 + Math.cbrt(r()) * 0.2
    cp.push([d[0] * rad, d[1] * rad, d[2] * rad])
  }
  const ce: [number, number][] = []
  cp.forEach((a, i) => {
    cp.map((b, j) => ({ j, d: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) }))
      .filter((x) => x.j > i)
      .sort((x, y) => x.d - y.d)
      .slice(0, 3)
      .forEach((x) => ce.push([i, x.j]))
  })

  // 热点处的碎裂线条：在热点方向的小锥体内、外壳内侧随机连线
  const shards: Geometry['shards'] = []
  hotspots.forEach((h, hi) => {
    const pts: V3[] = []
    for (let i = 0; i < 16; i++) {
      const d = norm([h[0] + (r() - 0.5) * 0.55, h[1] + (r() - 0.5) * 0.55, h[2] + (r() - 0.5) * 0.55])
      const rad = 0.62 + r() * 0.3
      pts.push([d[0] * rad, d[1] * rad, d[2] * rad])
    }
    for (let i = 0; i < 22; i++) {
      const a = pts[Math.floor(r() * pts.length)], b = pts[Math.floor(r() * pts.length)]
      if (a !== b) shards.push({ a, b, h: hi })
    }
  })
  return { shell: { p, dir, edges, hot, phase }, core: { p: cp, edges: ce }, hotspots, shards }
}

let GEO: Geometry | null = null

interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; s: number }

export default function OrbCanvas({ size = 200, light = false }: { size?: number; light?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    GEO ??= buildGeometry()
    const g = GEO
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const W = Math.round(size * dpr)
    canvas.width = W
    canvas.height = W
    const C = W / 2
    const R = W * 0.3 // 球体半径（画布四周留给光盘和火花）
    const FOV = 3.2

    const sparks: Spark[] = []
    const rand = rng(7)
    const spawn = (): Spark => {
      const d = norm([rand() - 0.5, rand() - 0.65, rand() - 0.5])
      const rad = 0.8 + rand() * 0.2
      const max = 2.5 + rand() * 3.5
      return {
        x: d[0] * rad, y: d[1] * rad, z: d[2] * rad,
        vx: d[0] * 0.05 + (rand() - 0.5) * 0.03, vy: d[1] * 0.05 + 0.04, vz: d[2] * 0.05,
        life: reduced ? rand() * max : 0, max, s: 0.6 + rand() * 1.6,
      }
    }
    for (let i = 0; i < 26; i++) { const s = spawn(); s.life = rand() * s.max; sparks.push(s) }

    // 颜色
    const lineRGB = light ? '40, 42, 46' : '22, 22, 22'
    const gold = '255, 196, 110'
    const ember = '255, 92, 56'

    let raf = 0
    let last = performance.now()
    let time = reduced ? 8 : 0

    const project = (v: V3, ry: number, rx: number) => {
      // 先绕 Y 再绕 X 旋转，再透视投影
      const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx)
      const x1 = v[0] * cy + v[2] * sy
      const z1 = -v[0] * sy + v[2] * cy
      const y2 = v[1] * cx - z1 * sx
      const z2 = v[1] * sx + z1 * cx
      const k = FOV / (FOV - z2)
      return { x: C + x1 * R * k, y: C + y2 * R * k, z: z2, k }
    }

    const step = (now: number) => {
      const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05)
      last = now
      if (!reduced) time += dt
      const ry = time * 0.16
      const rx = -0.32 + Math.sin(time * 0.11) * 0.12
      ctx.clearRect(0, 0, W, W)

      // 背后的银灰光盘（深色底）/ 浅灰阴影（浅色底）
      const disc = ctx.createRadialGradient(C, C, 0, C, C, C)
      if (light) {
        disc.addColorStop(0, 'rgba(120, 126, 136, 0.18)')
        disc.addColorStop(0.55, 'rgba(140, 146, 156, 0.08)')
        disc.addColorStop(1, 'rgba(160, 166, 176, 0)')
      } else {
        const b = 1 + Math.sin(time * 1.15) * 0.06
        disc.addColorStop(0, `rgba(200, 201, 197, ${0.62 * b})`)
        disc.addColorStop(0.42, `rgba(176, 177, 173, ${0.42 * b})`)
        disc.addColorStop(0.7, 'rgba(120, 121, 118, 0.14)')
        disc.addColorStop(1, 'rgba(80, 81, 78, 0)')
      }
      ctx.fillStyle = disc
      ctx.fillRect(0, 0, W, W)

      // 热点强度：各自错开相位地亮起又熄灭
      const heat = g.hotspots.map((_, i) => {
        const s = Math.sin(time * 0.55 + i * 2.1)
        return Math.max(0, s) ** 1.6
      })
      const heatAt = (d: V3) => {
        let h = 0
        g.hotspots.forEach((hp, i) => {
          const dot = d[0] * hp[0] + d[1] * hp[1] + d[2] * hp[2]
          h = Math.max(h, heat[i] * Math.max(0, (dot - 0.82) / 0.18))
        })
        return h
      }

      // 内核（反向慢转），画在外壳之前
      const cp = g.core.p.map((v) => project(v, -time * 0.3, rx * 0.6 + 0.4))
      ctx.lineWidth = 0.7 * dpr
      for (const [a, b] of g.core.edges) {
        const A = cp[a], B = cp[b]
        ctx.strokeStyle = `rgba(${lineRGB}, ${0.4 + (A.z + B.z) * 0.4})`
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke()
      }
      for (let i = 0; i < cp.length; i += 4) {
        const P = cp[i]
        ctx.fillStyle = `rgba(${ember}, ${0.45 + 0.35 * Math.sin(time * 2 + i)})`
        ctx.beginPath(); ctx.arc(P.x, P.y, 1.1 * dpr, 0, Math.PI * 2); ctx.fill()
      }

      // 外壳：先背面后正面
      const sp = g.shell.p.map((v) => project(v, ry, rx))
      const ordered = g.shell.edges
        .map((e) => ({ e, z: (sp[e[0]].z + sp[e[1]].z) / 2 }))
        .sort((x, y) => x.z - y.z)
      for (const { e, z } of ordered) {
        const A = sp[e[0]], B = sp[e[1]]
        const front = (z + 1) / 2 // 0 背 → 1 前
        ctx.lineWidth = (0.55 + front * 0.75) * dpr
        ctx.strokeStyle = `rgba(${lineRGB}, ${0.22 + front * 0.68})`
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke()
      }

      // 热点：叠加模式下画金色碎裂线 + 光晕 + 外壳边描亮
      ctx.save()
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter'
      g.hotspots.forEach((hp, i) => {
        if (heat[i] < 0.02) return
        const P = project([hp[0] * 0.8, hp[1] * 0.8, hp[2] * 0.8], ry, rx)
        const depth = (P.z + 1) / 2
        const rad = R * (0.34 + heat[i] * 0.16)
        const glow = ctx.createRadialGradient(P.x, P.y, 0, P.x, P.y, rad)
        glow.addColorStop(0, `rgba(255, 236, 190, ${0.75 * heat[i] * (0.35 + depth * 0.65)})`)
        glow.addColorStop(0.35, `rgba(${gold}, ${0.38 * heat[i] * (0.35 + depth * 0.65)})`)
        glow.addColorStop(1, `rgba(${gold}, 0)`)
        ctx.fillStyle = glow
        ctx.fillRect(P.x - rad, P.y - rad, rad * 2, rad * 2)
      })
      ctx.lineCap = 'round'
      for (const s of g.shards) {
        const h = heat[s.h]
        if (h < 0.05) continue
        const A = project(s.a, ry, rx), B = project(s.b, ry, rx)
        const depth = ((A.z + B.z) / 2 + 1) / 2
        const a = h * (0.3 + depth * 0.7)
        ctx.lineWidth = 3.2 * dpr
        ctx.strokeStyle = `rgba(${gold}, ${0.22 * a})`
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke()
        ctx.lineWidth = 1.1 * dpr
        ctx.strokeStyle = `rgba(255, 240, 205, ${0.95 * a})`
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke()
      }
      for (const [a, b] of g.shell.edges) {
        const h = Math.min(heatAt(g.shell.dir[a]), heatAt(g.shell.dir[b]))
        if (h < 0.05) continue
        const A = sp[a], B = sp[b]
        ctx.lineWidth = 1.3 * dpr
        ctx.strokeStyle = `rgba(${gold}, ${0.85 * h})`
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke()
      }
      ctx.restore()

      // 顶点：深色小点；一部分是明灭的红橙 / 金色节点
      sp.forEach((P, i) => {
        const front = (P.z + 1) / 2
        const kind = g.shell.hot[i]
        const h = heatAt(g.shell.dir[i])
        if (kind === 0 && h < 0.1) {
          ctx.fillStyle = `rgba(${lineRGB}, ${0.3 + front * 0.6})`
          ctx.beginPath(); ctx.arc(P.x, P.y, (0.9 + front * 0.7) * dpr, 0, Math.PI * 2); ctx.fill()
          return
        }
        const tw = 0.55 + 0.45 * Math.sin(time * 1.7 + g.shell.phase[i])
        const col = kind === 2 || h > 0.3 ? gold : ember
        const a = Math.min(1, (0.35 + front * 0.65) * Math.max(tw, h))
        const r = (1.1 + front * 1.1) * dpr
        const halo = ctx.createRadialGradient(P.x, P.y, 0, P.x, P.y, r * 4)
        halo.addColorStop(0, `rgba(${col}, ${a * 0.55})`)
        halo.addColorStop(1, `rgba(${col}, 0)`)
        ctx.fillStyle = halo
        ctx.fillRect(P.x - r * 4, P.y - r * 4, r * 8, r * 8)
        ctx.fillStyle = `rgba(${col}, ${a})`
        ctx.beginPath(); ctx.arc(P.x, P.y, r, 0, Math.PI * 2); ctx.fill()
      })

      // 火花：从下半部飘出，越飘越暗
      ctx.save()
      ctx.globalCompositeOperation = light ? 'source-over' : 'lighter'
      for (let i = 0; i < sparks.length; i++) {
        const s = sparks[i]
        if (!reduced) {
          s.life += dt
          s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt
          if (s.life >= s.max) { sparks[i] = spawn(); continue }
        }
        const P = project([s.x, s.y, s.z], ry * 0.3, rx)
        const u = s.life / s.max
        const a = Math.sin(Math.PI * u) * (0.5 + (P.z + 1) / 4)
        // 火花飘到离镜头很近时 k 会超过 1.5，算出来的半径是负数，createRadialGradient 会抛异常
        const r = Math.max(0.2, s.s * dpr * (1 + (1 - P.k) * 2))
        const halo = ctx.createRadialGradient(P.x, P.y, 0, P.x, P.y, r * 3.5)
        halo.addColorStop(0, `rgba(${i % 3 === 0 ? ember : gold}, ${a})`)
        halo.addColorStop(1, `rgba(${gold}, 0)`)
        ctx.fillStyle = halo
        ctx.fillRect(P.x - r * 3.5, P.y - r * 3.5, r * 7, r * 7)
      }
      ctx.restore()
    }

    if (reduced) {
      step(performance.now())
      return
    }
    let warned = false
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      try { step(now) } catch (err) { if (!warned) { warned = true; console.error(err) } }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [size, light])

  return <canvas ref={ref} className="orb" aria-hidden />
}

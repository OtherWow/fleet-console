import { useEffect, useRef } from 'react'

interface Node {
  x: number
  y: number
  vx: number
  vy: number
  r: number
}

interface Pulse {
  a: number
  b: number
  t: number
  speed: number
}

/**
 * 全屏背景：缓慢漂移的节点 + 近邻连线 + 偶尔沿连线跑过的光点，表示"一张互相连着的机器网络"。
 * 纯装饰，不代表真实拓扑；固定在页面底层，不接收鼠标事件。
 * 标签页不可见时暂停；系统开了"减少动态效果"时只画一帧静态图。
 */
export default function NetworkCanvas({ accent, dark, density = 1 }: { accent: string; dark: boolean; density?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const ink = dark ? '214,216,212' : '60,64,72'
    const m = accent.replace('#', '')
    const gold = `${parseInt(m.slice(0, 2), 16)},${parseInt(m.slice(2, 4), 16)},${parseInt(m.slice(4, 6), 16)}`
    const LINK = 150

    let w = 0
    let h = 0
    let nodes: Node[] = []
    let pulses: Pulse[] = []
    let raf = 0
    let last = 0

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = Math.max(24, Math.min(110, Math.round((w * h) / 17000 * density)))
      nodes = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.16,
        vy: (Math.random() - 0.5) * 0.16,
        r: 0.8 + Math.random() * 1.6,
      }))
      pulses = []
    }

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, w, h)
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'

      for (const n of nodes) {
        n.x += n.vx * dt
        n.y += n.vy * dt
        if (n.x < -20) n.x = w + 20
        if (n.x > w + 20) n.x = -20
        if (n.y < -20) n.y = h + 20
        if (n.y > h + 20) n.y = -20
      }

      // 连线：越近越亮
      ctx.lineWidth = 1
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]
          const b = nodes[j]
          const dx = a.x - b.x
          const dy = a.y - b.y
          const d2 = dx * dx + dy * dy
          if (d2 > LINK * LINK) continue
          const k = 1 - Math.sqrt(d2) / LINK
          ctx.strokeStyle = `rgba(${ink},${(k * (dark ? 0.16 : 0.12)).toFixed(3)})`
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
          // 偶尔在一条连线上发出一个光点
          if (!reduce && pulses.length < 14 && Math.random() < 0.00035 * dt) {
            pulses.push({ a: i, b: j, t: 0, speed: 0.0006 + Math.random() * 0.0008 })
          }
        }
      }

      // 节点：小亮点 + 一圈柔光
      for (const n of nodes) {
        const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r * 5)
        g.addColorStop(0, `rgba(${ink},${dark ? 0.5 : 0.3})`)
        g.addColorStop(1, `rgba(${ink},0)`)
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r * 5, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = `rgba(${ink},${dark ? 0.75 : 0.45})`
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2)
        ctx.fill()
      }

      // 光点：沿连线从一端跑到另一端，主题色
      pulses = pulses.filter((p) => {
        p.t += p.speed * dt
        if (p.t >= 1) return false
        const a = nodes[p.a]
        const b = nodes[p.b]
        const x = a.x + (b.x - a.x) * p.t
        const y = a.y + (b.y - a.y) * p.t
        const fade = Math.sin(p.t * Math.PI)
        const g = ctx.createRadialGradient(x, y, 0, x, y, 9)
        g.addColorStop(0, `rgba(${gold},${(0.9 * fade).toFixed(3)})`)
        g.addColorStop(1, `rgba(${gold},0)`)
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, 9, 0, Math.PI * 2)
        ctx.fill()
        return true
      })
    }

    const tick = (now: number) => {
      const dt = Math.min(50, now - (last || now))
      last = now
      draw(dt)
      raf = requestAnimationFrame(tick)
    }

    const start = () => {
      cancelAnimationFrame(raf)
      last = 0
      if (reduce) draw(0)
      else raf = requestAnimationFrame(tick)
    }
    const onVisibility = () => {
      if (document.hidden) cancelAnimationFrame(raf)
      else start()
    }

    resize()
    start()
    const onResize = () => {
      resize()
      if (reduce) draw(0)
    }
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [accent, dark, density])

  return <canvas ref={ref} className="network-canvas" aria-hidden />
}

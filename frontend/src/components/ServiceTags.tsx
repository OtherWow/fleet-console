import { Tooltip } from 'antd'
import type { ServiceInfo } from '../types'

export const KIND_TEXT: Record<ServiceInfo['kind'], string> = {
  docker: 'Docker',
  systemd: 'systemd',
  pm2: 'pm2',
  process: '手动进程',
}

/** 服务的"来源"说明：仓库 > 目录 > 镜像/命令行 */
export function serviceSource(s: ServiceInfo): string {
  return s.repo || s.dir || s.detail || ''
}

function tipOf(s: ServiceInfo): string {
  const lines = [
    `${s.role === 'app' ? '应用' : '基础设施'} · ${KIND_TEXT[s.kind]}${s.running ? '' : ' · 未运行'}`,
    s.ports.length ? `端口 ${s.ports.join(', ')}${s.public ? '（对外监听）' : '（仅本机）'}` : '不监听端口',
    s.repo ? `仓库 ${s.repo}` : '',
    s.dir ? `目录 ${s.dir}` : '',
    s.detail ? s.detail : '',
  ]
  return lines.filter(Boolean).join('\n')
}

/**
 * 自动识别到的服务清单（卡片上的重点内容）。
 * 应用（我们自己部署的）用强调色浅底，基础设施用中性细线，一眼分出哪些是"我们的"；
 * 端口等宽弱化。max 限制个数，超出折叠成 +N。标签样式是全站统一的 .chip（index.css）。
 */
export default function ServiceTags({ services, max }: { services: ServiceInfo[]; max?: number }) {
  const shown = max ? services.slice(0, max) : services
  const rest = services.length - shown.length
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      {shown.map((s, i) => {
        const tone = !s.running ? ' off' : s.role === 'app' ? ' accent' : ''
        return (
          <Tooltip
            key={`${s.kind}:${s.name}:${i}`}
            title={<span style={{ whiteSpace: 'pre-line', fontSize: 12 }}>{tipOf(s)}</span>}
          >
            <span className={`chip lg${tone}`}>
              {s.name}
              {s.ports.length > 0 && (
                <small>{s.ports.slice(0, 2).join('/')}{s.ports.length > 2 ? '…' : ''}</small>
              )}
            </span>
          </Tooltip>
        )
      })}
      {rest > 0 && (
        <Tooltip title={services.slice(shown.length).map((s) => s.name).join('、')}>
          <span className="meta-mono">+{rest}</span>
        </Tooltip>
      )}
    </div>
  )
}

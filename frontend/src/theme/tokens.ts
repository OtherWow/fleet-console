import { theme as antdTheme, type ThemeConfig } from 'antd'

/**
 * 设计方向（界面改造的依据，改样式前先读）：
 * - 产品：给小团队看自己十几台云服务器现在跑着什么、状态如何的内部面板
 * - 性格：安静、精密，像夜里的控制台——近黑的中性底，银灰为主，光只出现在有信息的地方
 * - 重点：每台机器上"跑着什么"的服务清单，和 CPU/内存/磁盘三个读数
 * - 标志：总览页的服务器星图（光球 + 分组枢纽 + 发光节点）、毛玻璃面板、悬浮胶囊导航
 *
 * 规则：外壳（背景/边框/文字）只用下面的中性色阶；颜色都有含义：
 * - 主题色（默认香槟金）= 点缀：小标题、当前项、连线上的光点、应用服务
 * - 绿/黄/红 = 健康度：状态点、读数量表（<60 绿、≥60 黄、≥85 红）
 * - 分组色 / 运行方式色 = 分类标识，只以小圆点、细线出现，不整块铺色
 * 毛玻璃、光球、顶栏等不走 AntD token 的样式在 index.css，颜色变量与这里保持一致。
 */

/** 等宽数字/标识：IP、端口、读数、时间 */
export const MONO =
  'ui-monospace, "SF Mono", "JetBrains Mono", "Cascadia Mono", "Roboto Mono", Consolas, monospace'

/** 等宽 + 表格数字，直接展开到 style 上。只用于纯标识（IP、端口、路径、时间），不要套在中文句子上 */
export const monoStyle = { fontFamily: MONO, fontVariantNumeric: 'tabular-nums' } as const

/** 中文和数字混排的行：保持正文字体，只让数字等宽对齐 */
export const numStyle = { fontVariantNumeric: 'tabular-nums' } as const

const FONT =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", ' +
  '"Helvetica Neue", Arial, sans-serif'

/** 统一缓动曲线：悬停/按下 150ms，弹层 200ms */
export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

interface Ramp {
  sider: string
  page: string
  card: string
  raised: string
  text: string
  textSecondary: string
  textMuted: string
  textFaint: string
  hairline: string
  hairlineStrong: string
  positive: string
  negative: string
  warning: string
}

const DARK: Ramp = {
  sider: '#0d0e0e',
  page: '#0d0e0e',
  card: '#171818',
  raised: '#222323',
  text: '#ecece9',
  textSecondary: '#a5a6a1',
  textMuted: '#8a8b85',
  textFaint: '#5e5f5a',
  hairline: 'rgba(228,228,222,0.11)',
  hairlineStrong: 'rgba(232,232,226,0.2)',
  positive: '#7fd6b2',
  negative: '#ff7385',
  warning: '#ecc98f',
}

const LIGHT: Ramp = {
  sider: '#ffffff',
  page: '#f1f2f4',
  card: '#ffffff',
  raised: '#f1f2f3',
  text: '#171717',
  textSecondary: '#525252',
  textMuted: '#737373',
  textFaint: '#a3a3a3',
  hairline: 'rgba(23,23,23,0.09)',
  hairlineStrong: 'rgba(23,23,23,0.2)',
  positive: '#16a34a',
  negative: '#dc2626',
  warning: '#b7791f',
}

/** 强调色上该放深色字还是白字（保证对比度） */
export function isLightColor(hex: string): boolean {
  const m = hex.replace('#', '')
  const r = parseInt(m.slice(0, 2), 16)
  const g = parseInt(m.slice(2, 4), 16)
  const b = parseInt(m.slice(4, 6), 16)
  return 0.299 * r + 0.587 * g + 0.114 * b > 160
}

/** 十六进制颜色 → 指定透明度的 rgba（给强调色/标识色做浅底） */
export function tint(hex: string, alpha: number): string {
  const m = hex.replace('#', '')
  const r = parseInt(m.slice(0, 2), 16)
  const g = parseInt(m.slice(2, 4), 16)
  const b = parseInt(m.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${alpha})`
}

/** 云厂商标识色：分组标题前的小色条用。未收录的厂商按名称稳定地取一个 */
const PROVIDER_COLORS: [RegExp, string][] = [
  [/腾讯|tencent/i, '#acd6e8'],
  [/aws|amazon/i, '#ecc98f'],
  [/阿里|aliyun|alibaba/i, '#f0b79a'],
  [/华为|huawei/i, '#e3b3c4'],
  [/google|gcp/i, '#ace0cf'],
  [/azure|微软/i, '#c3bcf2'],
]
const FALLBACK_COLORS = ['#c3bcf2', '#ace0cf', '#e3b3c4', '#d9dad6', '#acd6e8']

export function providerColor(name: string): string {
  for (const [re, color] of PROVIDER_COLORS) if (re.test(name)) return color
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FALLBACK_COLORS[h % FALLBACK_COLORS.length]
}

/** 运行方式标识色：服务表里运行方式前的小圆点 */
export const KIND_COLORS: Record<string, string> = {
  docker: '#acd6e8',
  systemd: '#ace0cf',
  pm2: '#c3bcf2',
  process: '#a5a6a1',
}

/** 亮色模式固定的主色（暗色用用户选的主题色） */
export const LIGHT_PRIMARY = '#1668dc'

export function buildTheme(mode: 'light' | 'dark', accent: string): ThemeConfig {
  const dark = mode === 'dark'
  const r = dark ? DARK : LIGHT
  // 亮色沿用原来的蓝色主色，暗色用用户选的主题色
  const primary = dark ? accent : LIGHT_PRIMARY
  const flat = 'none'
  return {
    algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: primary,
      colorInfo: primary,
      colorLink: r.text,
      colorLinkHover: primary,
      colorSuccess: r.positive,
      colorError: r.negative,
      colorWarning: r.warning,
      colorBgLayout: r.page,
      colorBgContainer: r.card,
      colorBgElevated: dark ? r.raised : r.card,
      colorFillTertiary: r.raised,
      colorFillQuaternary: dark ? 'rgba(237,237,237,0.04)' : 'rgba(23,23,23,0.02)',
      colorText: r.text,
      colorTextSecondary: r.textSecondary,
      colorTextTertiary: r.textMuted,
      colorTextQuaternary: r.textFaint,
      colorTextDescription: r.textMuted,
      colorTextHeading: r.text,
      colorBorder: r.hairlineStrong,
      colorBorderSecondary: r.hairline,
      colorSplit: r.hairline,
      fontFamily: FONT,
      fontFamilyCode: MONO,
      fontSize: 14,
      fontWeightStrong: 500,
      borderRadius: 10,
      borderRadiusSM: 6,
      borderRadiusLG: 16,
      controlHeight: 34,
      motionEaseInOut: EASE,
      motionEaseOut: EASE,
      // 暗色下层次靠色阶和细线，不靠阴影
      boxShadow: dark ? flat : '0 8px 24px rgba(0,0,0,0.06)',
      boxShadowSecondary: dark ? '0 8px 24px rgba(0,0,0,0.4)' : '0 8px 24px rgba(0,0,0,0.06)',
      boxShadowTertiary: dark ? flat : '0 1px 2px rgba(0,0,0,0.05)',
    },
    components: {
      Layout: {
        siderBg: r.sider,
        lightSiderBg: r.sider,
        headerBg: r.page,
        headerHeight: 56,
        headerPadding: '0 32px',
        bodyBg: r.page,
      },
      Menu: {
        itemHeight: 36,
        itemBorderRadius: 8,
        itemMarginInline: 12,
        itemMarginBlock: 2,
        iconSize: 16,
        // 当前项用一级色阶抬起，不用强调色整块着色
        darkItemBg: r.sider,
        darkSubMenuItemBg: r.sider,
        darkPopupBg: r.raised,
        darkItemColor: r.textSecondary,
        darkItemHoverColor: r.text,
        darkItemHoverBg: 'rgba(237,237,237,0.04)',
        darkItemSelectedBg: tint(primary, 0.14),
        darkItemSelectedColor: primary,
        itemBg: r.sider,
        subMenuItemBg: r.sider,
        itemColor: r.textSecondary,
        itemHoverColor: r.text,
        itemSelectedBg: tint(primary, 0.1),
        itemSelectedColor: primary,
        activeBarBorderWidth: 0,
      },
      Button: {
        fontWeight: 500,
        primaryShadow: flat,
        defaultShadow: flat,
        dangerShadow: flat,
        primaryColor: isLightColor(primary) ? '#171717' : '#ffffff',
        defaultBg: dark ? r.raised : r.card,
        defaultBorderColor: r.hairlineStrong,
        defaultColor: r.text,
        defaultHoverBg: dark ? '#2c2d2d' : r.raised,
        defaultHoverColor: r.text,
        defaultHoverBorderColor: r.hairlineStrong,
        defaultActiveBg: dark ? '#2c2d2d' : r.raised,
        defaultActiveColor: r.text,
        defaultActiveBorderColor: r.hairlineStrong,
      },
      Card: {
        headerBg: 'transparent',
        paddingLG: 20,
      },
      Table: {
        headerBg: 'transparent',
        headerColor: r.textMuted,
        headerSplitColor: 'transparent',
        headerSortActiveBg: 'transparent',
        headerSortHoverBg: 'transparent',
        bodySortBg: 'transparent',
        rowHoverBg: dark ? 'rgba(237,237,237,0.04)' : 'rgba(23,23,23,0.03)',
        borderColor: r.hairline,
        cellPaddingBlockSM: 10,
        cellPaddingInlineSM: 12,
      },
      Tag: {
        defaultBg: r.raised,
        defaultColor: r.textSecondary,
      },
      Tabs: {
        itemColor: r.textSecondary,
        itemSelectedColor: r.text,
        itemHoverColor: r.text,
        itemActiveColor: r.text,
        horizontalItemGutter: 24,
      },
      Segmented: {
        trackBg: r.raised,
        itemSelectedBg: dark ? '#363737' : r.card,
        itemColor: r.textSecondary,
        itemSelectedColor: r.text,
      },
      Input: {
        activeShadow: flat,
        colorBgContainer: dark ? r.raised : r.card,
      },
      Select: {
        colorBgContainer: dark ? r.raised : r.card,
      },
      Modal: {
        contentBg: dark ? r.card : r.card,
        headerBg: 'transparent',
      },
      Descriptions: {
        labelColor: r.textMuted,
      },
      Tooltip: {
        colorBgSpotlight: dark ? '#2c2d2d' : '#171717',
      },
    },
  }
}

import type { ReactNode } from 'react'
import type { Page } from './contracts.ts'
export type IconName =
  | 'home'
  | 'plus'
  | 'wave'
  | 'tag'
  | 'chart'
  | 'book'
  | 'settings'
  | 'bell'
  | 'arrow'
  | 'users'
  | 'clock'
  | 'lock'
  | 'play'
  | 'check'
  | 'chevron'
  | 'mic'
  | 'pause'
  | 'headphones'
  | 'spark'
  | 'eye'
  | 'download'
  | 'more'
  | 'calendar'
  | 'target'
  | 'info'
  | 'rotate'
  | 'send'

const iconPaths: Record<IconName, ReactNode> = {
  home: <><path d="M3 10.8 12 3l9 7.8" /><path d="M5.5 9.5V21h13V9.5M9 21v-7h6v7" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  wave: <><path d="M4 12v3M8 8v8M12 4v16M16 7v10M20 10v5" /></>,
  tag: <><path d="M20 13 13 20 4 11V4h7l9 9Z" /><path d="M8.5 8.5h.01" /></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
  book: <><path d="M4 5.5A3.5 3.5 0 0 1 7.5 2H11v17H7.5A3.5 3.5 0 0 0 4 22V5.5Z" /><path d="M20 5.5A3.5 3.5 0 0 0 16.5 2H13v17h3.5A3.5 3.5 0 0 1 20 22V5.5Z" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.09A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.6-1H3v-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6V3h4v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9a1.7 1.7 0 0 0 1.6 1h.09v4H21a1.7 1.7 0 0 0-1.6 1Z" /></>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 7h18s-3 0-3-7" /><path d="M10 19h4" /></>,
  arrow: <><path d="M5 12h14M14 7l5 5-5 5" /></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  lock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  play: <path d="m8 5 11 7-11 7V5Z" />,
  check: <path d="m5 12 4 4L19 6" />,
  chevron: <path d="m9 18 6-6-6-6" />,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></>,
  pause: <><path d="M9 6v12M15 6v12" /></>,
  headphones: <><path d="M4 14v-2a8 8 0 0 1 16 0v2" /><path d="M4 14h3v6H5a1 1 0 0 1-1-1v-5ZM20 14h-3v6h2a1 1 0 0 0 1-1v-5Z" /></>,
  spark: <><path d="m12 3 1.3 4.7L18 9l-4.7 1.3L12 15l-1.3-4.7L6 9l4.7-1.3L12 3Z" /><path d="m19 15 .6 2.4L22 18l-2.4.6L19 21l-.6-2.4L16 18l2.4-.6L19 15Z" /></>,
  eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" /></>,
  download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M5 21h14" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
  target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  rotate: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6.1 9A7 7 0 0 1 18.8 7L20 12M4 12l1.2 5A7 7 0 0 0 18 15" /></>,
  send: <><path d="m22 2-7 20-4-9-9-4 20-7Z" /><path d="M22 2 11 13" /></>,
}

export function Icon({ name, size = 20, className = '' }: { name: IconName; size?: number; className?: string }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{iconPaths[name]}</svg>
}

const nav: { id: Page; label: string; icon: IconName }[] = [
  { id: 'home', label: '首页', icon: 'home' },
  { id: 'create', label: '创建训练室', icon: 'plus' },
  { id: 'training', label: '训练中', icon: 'wave' },
  { id: 'feedback', label: '反馈标注', icon: 'tag' },
  { id: 'report', label: '复盘报告', icon: 'chart' },
]

const moduleNav: { id: Page; label: string; icon: IconName }[] = [
  { id: 'phrases', label: '语句库', icon: 'book' },
  { id: 'learning', label: '沟通方法学习', icon: 'spark' },
  { id: 'methods', label: '训练方式方法', icon: 'target' },
  { id: 'history', label: '历史记录', icon: 'calendar' },
]

export function AppShell({ page, setPage, nickname, onAccount, children }: { page: Page; setPage: (p: Page) => void; nickname: string | undefined; onAccount: () => void; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f6f7f3] text-[#26312d]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[232px] flex-col border-r border-[#e1e5df] bg-[#fbfcf9] px-4 py-6 lg:flex">
        <button onClick={() => setPage('home')} className="flex items-center gap-3 px-3 text-left">
          <span className="grid h-10 w-10 place-items-center rounded-[14px] bg-[#165f51] text-white shadow-sm"><Icon name="wave" size={21} /></span>
          <span><b className="block text-[16px] tracking-tight">回声训练室</b><small className="text-[10px] uppercase tracking-[.2em] text-[#87918c]">Echo Studio</small></span>
        </button>
        <nav className="mt-10 space-y-1">
          {nav.map((item) => <button key={item.id} onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined} className={`nav-item ${page === item.id ? 'nav-active' : ''}`}><Icon name={item.icon} size={18} /><span>{item.label}</span></button>)}
        </nav>
        <p className="mb-2 mt-6 px-3 text-[10px] font-semibold uppercase tracking-[.16em] text-[#a0a8a4]">工具与记录</p>
        <nav className="space-y-1">
          {moduleNav.map((item) => <button key={item.id} onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined} className={`nav-item ${page === item.id ? 'nav-active' : ''}`}><Icon name={item.icon} size={18} /><span>{item.label}</span>{item.id === 'learning' && <small className="ml-auto rounded bg-[#edf0ec] px-1.5 py-0.5 text-[8px] text-[#7d8782]">V2</small>}</button>)}
        </nav>
        <div className="mt-auto space-y-1 border-t border-[#e7e9e5] pt-4">
          <button onClick={() => setPage('methods')} className="nav-item"><Icon name="book" size={18} />使用指南</button>
          <button className="nav-item" onClick={onAccount}><Icon name="settings" size={18} />会话设置</button>
          <div className="mt-4 flex items-center gap-3 rounded-2xl bg-[#f0f2ed] p-3">
            <div className="grid h-9 w-9 place-items-center rounded-full bg-[#f1cfb7] text-sm font-semibold text-[#7d492c]">{nickname?.slice(0, 1) || '访'}</div>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{nickname || '访客'}</p><p className="text-[11px] text-[#8b948f]">{nickname ? '昵称会话' : '尚未登录'}</p></div>
            <Icon name="more" size={17} className="text-[#8b948f]" />
          </div>
        </div>
      </aside>
      <header className="app-header fixed inset-x-0 top-0 z-20 flex h-16 items-center justify-between border-b border-[#e1e5df] bg-[#fbfcf9]/95 px-5 backdrop-blur lg:left-[232px] lg:px-8">
        <div className="flex items-center gap-3 lg:hidden"><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#165f51] text-white"><Icon name="wave" size={19} /></span><b>回声训练室</b></div>
        <p className="hidden text-[13px] text-[#7a847f] lg:block">把“我以为我听懂了”，变成“我确认我听懂了”</p>
        <div className="ml-auto flex items-center gap-3"><button className="icon-button relative" aria-label="查看训练与留言" onClick={() => setPage('training')}><Icon name="bell" size={19} /></button><div className="hidden h-8 w-px bg-[#e1e5df] sm:block" /><button aria-label={nickname ? '退出登录' : '昵称登录'} onClick={onAccount} className="flex items-center gap-2 text-sm font-medium"><span className="grid h-8 w-8 place-items-center rounded-full bg-[#f1cfb7] text-xs text-[#7d492c]">{nickname?.slice(0, 1) || '访'}</span>{nickname || '昵称登录'} <Icon name="chevron" size={14} className="rotate-90 text-[#7a847f]" /></button></div>
      </header>
      <main className="app-main min-h-screen pt-16 lg:ml-[232px]">{children}</main>
      <nav className="mobile-tab fixed inset-x-3 bottom-3 z-40 flex justify-around rounded-2xl border border-[#dfe4de] bg-white/95 p-2 shadow-xl backdrop-blur lg:hidden">
        {[
          { id: 'home' as Page, label: '首页', icon: 'home' as IconName },
          { id: 'create' as Page, label: '创建', icon: 'plus' as IconName },
          { id: 'training' as Page, label: '训练', icon: 'wave' as IconName },
          { id: 'phrases' as Page, label: '工具箱', icon: 'book' as IconName },
          { id: 'history' as Page, label: '记录', icon: 'calendar' as IconName },
        ].map((item) => <button key={item.id} onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined} className={`flex min-w-14 flex-col items-center gap-1 rounded-xl px-2 py-1.5 text-[10px] ${page === item.id || (item.id === 'phrases' && ['learning','methods'].includes(page)) ? 'bg-[#e3eee9] text-[#165f51]' : 'text-[#7a847f]'}`}><Icon name={item.icon} size={18} />{item.label}</button>)}
      </nav>
    </div>
  )
}

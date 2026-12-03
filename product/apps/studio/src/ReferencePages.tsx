import type { Page } from './contracts.ts'
import { Icon, type IconName } from './Shell.tsx'
export function TrainingMethods({ setPage }: { setPage: (p: Page) => void }) {
  const methods = [
    ['两个人一起练','同步或留言式','可选择立即开始，双方在线后同步练习；也可以先不开始，录下留言让对方稍后复述。','users','两种启动方式','bg-[#f6e2d4] text-[#a45d36]'],
    ['一个人自己练','双座位自练','在座位 A 与 B 之间交棒，分别练习表达与倾听。','rotate','随时可练','bg-[#dfeee8] text-[#286657]'],
    ['青少年临时身份','监护人陪同','旧版亲子房间可以继续查看。','lock','家庭友好','bg-[#e5ebef] text-[#526d7b]'],
    ['和机器练习','素材复述','先听素材，再录下自己的复述并提交分析。','spark','低门槛','bg-[#f2ebd9] text-[#88733f]'],
  ]
  return <div className="page-wrap max-w-[1120px] pb-28">
    <div><p className="eyebrow">训练方式方法 · 用户指南</p><h1 className="page-title mt-2">训练方式，按你的情况选</h1><p className="mt-2 text-sm text-[#7d8782]">无论选哪一种，都遵循同一条路径：先复述，不评价；标清楚，再聊透。</p></div>
    <div className="mt-8 grid gap-4 md:grid-cols-2">{methods.map(([title,type,desc,icon,badge,color],i) => <article key={title} className={`card p-6 ${i === 0 ? 'md:col-span-2' : ''}`}><div className="flex items-start gap-4"><span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${color}`}><Icon name={icon as IconName} size={22} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold">{title}</h2><span className="rounded-full bg-[#eff2ee] px-2.5 py-1 text-[9px] text-[#78827d]">{badge}</span></div><p className="mt-1 text-xs font-medium text-[#477267]">{type}</p><p className="mt-3 text-sm leading-6 text-[#69746f]">{desc}</p>{i !== 2 && <button onClick={() => setPage('create')} className="mt-5 text-button">前往创建 <Icon name="arrow" size={14} /></button>}</div></div></article>)}</div>
    <section className="mt-7 rounded-[18px] border border-[#d9e3de] bg-[#edf4f0] p-6"><div className="flex gap-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-[#286657]"><Icon name="info" size={19} /></span><div><h3 className="text-sm font-semibold">双人练习的两种启动方式</h3><p className="mt-2 text-xs leading-6 text-[#5f7069]"><b>立即开始：</b>必须两人都在线，到齐后才能进入正式练习。<br /><b>稍后开始：</b>表达者先录下留言，复述者有空时再完成盲听与复述，之后仍由双方共同确认反馈。</p></div></div></section>
  </div>
}

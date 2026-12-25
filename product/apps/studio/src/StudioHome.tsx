import type { CSSProperties, ReactNode } from 'react';
import { Icon } from './Shell.tsx';
import { accuracy, modeLabel, recordDateLabel, recordTitle, type Activity, type TrainingRecord } from './studio-data.ts';

export function StudioHome({ nickname, activity, onStartGuide, guideBusy, guideError, onHistory, onReport, children }: {
  nickname: string | undefined;
  activity: Activity | null;
  onStartGuide: () => void;
  guideBusy: boolean;
  guideError: string;
  onHistory: () => void;
  onReport: (record: TrainingRecord) => void;
  children: ReactNode;
}) {
  const recent = activity?.recent ?? [];
  const today = new Date();
  const week = activity?.week;
  const score = week?.total ? `${Math.round(100 * week.accurate / week.total)}%` : '—';
  const minutes = week?.completedSeconds == null ? '—' :
    new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(week.completedSeconds / 60);

  return <div className="page-wrap">
    <section className="mb-8 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
      <div>
        <p className="eyebrow">{new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(today)}</p>
        <h1 className="page-title mt-2">{nickname ? `你好，${nickname}` : '回声训练室'}</h1>
        <p className="mt-2 text-sm text-[#7c8581]">今天也花几分钟，认真听见彼此。</p>
      </div>
    </section>
    <section className="grid gap-5 xl:grid-cols-[1.7fr_1fr]">
      <div className="hero-card relative overflow-hidden" aria-labelledby="beginner-title">
        <div className="relative z-10 max-w-md">
          <h2 id="beginner-title" className="text-[32px] font-bold leading-tight tracking-tight text-[#3d372f] sm:text-[40px]">新手引导</h2>
          <p className="mt-4 text-lg font-medium leading-relaxed text-[#766d64] sm:text-xl">从一句话，开始认真听见</p>
          <p className="mt-4 max-w-xs text-sm leading-7 text-[#766d64]">听机器说一句话，用自己的话复述，再看看反馈。轻松走完你的第一轮。</p>
          <ol className="mt-5 flex flex-wrap gap-x-4 gap-y-2 text-xs text-[#766d64]" aria-label="新手练习流程">
            {['听一句', '试着复述', '看看反馈'].map((step, index) => <li key={step} className="flex items-center gap-1.5"><span className="grid h-5 w-5 place-items-center rounded-full bg-white/70">{index + 1}</span>{step}</li>)}
          </ol>
          <button onClick={onStartGuide} disabled={guideBusy} className="primary-button mt-6">{guideBusy ? '正在准备…' : '开始训练'} <Icon name="arrow" size={17} /></button>
          {guideError && <p role="alert" className="mt-3 text-sm text-[#9a4c33]">{guideError}</p>}
        </div>
        <div className="echo-art" aria-hidden="true"><i /><i /><i /><i /></div>
      </div>
      <div className="card p-6">
        <div className="flex items-center justify-between"><div><p className="eyebrow">本周练习</p><p className="mt-2 text-3xl font-semibold tracking-tight">{week?.rounds ?? '—'} <span className="text-sm font-normal text-[#87908c]">轮</span></p></div><div className="donut" aria-hidden="true" style={{ '--studio-progress': week?.total ? score : '0%' } as CSSProperties}><span>{score}</span></div></div>
        <div className="my-5 h-px bg-[#e8ebe6]" />
        <div className="grid grid-cols-3 gap-2 text-center">
          <div><b className="block text-lg">{score}</b><small className="text-[#65706b]">人工准确度</small></div>
          <div><b className="block text-lg">{week?.audited ?? '—'}</b><small className="text-[#65706b]">已评定</small></div>
          <div><b className="block text-lg">{minutes}</b><small className="text-[#65706b]">练习分钟</small></div>
        </div>
        <div className="mt-6 rounded-xl bg-[#eef4f0] px-4 py-3 text-xs leading-5 text-[#486158]"><b>进步发现</b><br />{week?.total ? `本周报告中有 ${week.total} 个已核对要点。` : '完成练习并评定要点后，这里会显示你的审核结果。'}
          {week?.activityDates ? `其中 ${week.activityDates} 轮旧记录按活动时间计入。` : ''}</div>
      </div>
    </section>
    {children}
    <section className="mt-8 pb-10">
      <div className="section-head"><div><h2>最近训练</h2><p>每一次认真确认，都让理解更近一步</p></div><button onClick={onHistory} className="text-button">查看全部 <Icon name="arrow" size={15} /></button></div>
      <div className="card divide-y divide-[#e9ebe7] overflow-hidden">
        {recent.slice(0, 3).map(record => <button key={record.id} onClick={() => onReport(record)} className="flex w-full items-center gap-4 px-5 py-4 text-left transition hover:bg-[#fafbf8]">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#edf0eb] text-[#63706a]"><Icon name="check" size={16} /></span>
          <span className="min-w-0 flex-1"><b className="block truncate text-sm font-medium">{recordTitle(record)}</b><small className="mt-1 block text-[#65706b]">{recordDateLabel(record)} · {modeLabel(record.mode)}</small></span>
          <span className="hidden rounded-full bg-[#e2efe9] px-3 py-1 text-[11px] text-[#226555] sm:block">{accuracy(record)}</span>
          <Icon name="chevron" size={16} />
        </button>)}
        {!recent.length && <p className="px-5 py-4 text-sm text-[#65706b]">{nickname ? '暂无训练记录' : '登录后查看自己的训练记录'}</p>}
      </div>
    </section>
  </div>;
}

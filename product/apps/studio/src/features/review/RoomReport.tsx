import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { correspondingRetell, summarizePointReview } from '../../../../web/src/round-report.ts';
import { Icon, type IconName } from '../../Shell.tsx';
import { accuracy, dateLabel, manualAccuracy, modeLabel, type TrainingRecord } from '../../studio-data.ts';
import { ApiError, request } from '../../training-api.ts';
import { roomRequest, type Room } from '../room/room-api.ts';

type Role = 'speaker' | 'listener';
type Issue = {
  id: string;
  original: string;
  listenerQuote: string | null;
  tag: string | null;
  speakerConfirmed: boolean;
  listenerConfirmed: boolean;
};
type Details = {
  topic: string;
  focus: string;
  speaker: string;
  listener: string;
  speakerAudioId: string | null;
  listenerAudioId: string | null;
  hintLevel: number;
  roomId: string;
  mode: string;
  role: Role;
  archivedAt: string | null;
  lastActivityAt: string | null;
  replayUsed: boolean;
  keywordsUsed: boolean;
};
type ReportData = {
  version: number;
  provider: string;
  report: Details | null;
  issues: Issue[];
  transcripts: { speaker: string | null; listener: string | null } | null;
  wholeRoundFeedback: {
    retellTags: string[];
    expressionTags?: string[] | null;
    listenerSelfTags: string[] | null;
    note: string;
    accuratePointIds: string[] | null;
  } | null;
  adviceAccepted: boolean;
  listenerAdviceAccepted: boolean;
  advice?: { status: string; suggestions: Partial<Record<Role, { text: string; provider: string }>> } | null;
};

type ReportProps = {
  id: string;
  role?: Role;
  version?: number;
  sameDevice?: boolean;
  records?: readonly TrainingRecord[];
  onHome?: () => void;
  onCreate?: () => void;
  onTraining?: (roomId: string) => void;
};

const providers: Record<string, string> = {
  ark: '火山方舟', ark_partial: '部分使用字面匹配', rules: '字面匹配',
  rules_fallback: '降级为字面匹配', mock: '演示对照', no_points: '无可对照要点',
};

function ReportRecording({ roundId, audioId, label, transcript }: {
  roundId: string; audioId: string | null; label: string; transcript: string | null | undefined;
}) {
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!attempt || !audioId) return;
    const controller = new AbortController();
    void request<{ url: string }>(`/api/rounds/${roundId}/audio/${audioId}/access`, controller.signal)
      .then(value => { if (!controller.signal.aborted) setSource(value.url); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [attempt, audioId, roundId]);

  return <div className="min-w-0">
    <h3 className="mb-3 text-sm font-semibold">{label}</h3>
    {source ? <audio autoPlay controls preload="none" src={source} aria-label={label} className="w-full max-w-full"
      onError={() => { setSource(''); setError(true); }} />
      : audioId && <button type="button" className="secondary-button min-h-11" disabled={attempt > 0 && !error}
        onClick={() => { setError(false); setAttempt(attempt + 1); }}>
        <Icon name="play" size={15} />{attempt > 0 && !error ? '正在加载…' : `播放${label}`}
      </button>}
    {error && <p role="alert" className="mt-2 text-sm text-[#a75b35]">暂时无法播放，可以重试。</p>}
    {transcript && <details className="mt-2 text-sm leading-6 text-[#59655e]">
      <summary className="min-h-11 cursor-pointer py-2 font-medium">查看转写</summary>
      <p className="break-words">{transcript}</p>
    </details>}
  </div>;
}

function ReportTrend({ id, records, mode, role, date }: {
  id: string; records: readonly TrainingRecord[]; mode: string; role: Role; date: string | null;
}) {
  const qualified = date == null ? [] : records.filter(record => record.mode === mode && record.role === role &&
    record.accurate != null && !!record.total && record.total > 0 &&
    (record.id === id || record.dateKind === 'archive' && record.date && Date.parse(record.date) <= Date.parse(date))
  ).slice(0, 6).reverse();
  const points = qualified.length < 2 ? [] : qualified.map((record, index) => ({
    x: 10 + index * 580 / (qualified.length - 1), y: 10 + 170 * (1 - record.accurate! / record.total!),
  }));
  return <div className="card min-w-0 p-6">
    <div className="section-head !mb-4"><div><h2>完整度趋势</h2><p>同练法、同席位的人工评定</p></div></div>
    {qualified.length < 2 ? <p className="rounded-xl bg-[#f2f5f1] p-4 text-sm text-[#64706a]">有至少两轮同口径的人工评定后显示趋势。</p>
      : <figure>
        <div className="chart-area" aria-hidden="true">
          <div className="chart-y"><span>100%</span><span>75%</span><span>50%</span><span>25%</span><span>0%</span></div>
          <svg viewBox="0 0 600 190" preserveAspectRatio="none">
            <polyline points={points.map(point => `${point.x},${point.y}`).join(' ')} stroke="#27705f" fill="none" strokeWidth="3" vectorEffect="non-scaling-stroke" />
            {points.map(point => <circle key={point.x} r="4" cx={point.x} cy={point.y} fill="white" stroke="#27705f" strokeWidth="3" vectorEffect="non-scaling-stroke" />)}
          </svg>
        </div>
        <figcaption className="flex flex-wrap justify-between gap-2 text-xs text-[#59655e]">
          {qualified.map(record => <span className="whitespace-nowrap" key={record.id}>
            {new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(new Date(record.date!))} · {accuracy(record)}
          </span>)}
        </figcaption>
      </figure>}
  </div>;
}

export default function RoomReport({ id, role = 'speaker', version = 0, sameDevice = false, records = [], onHome, onCreate, onTraining }: ReportProps) {
  const [attempt, setAttempt] = useState(0);
  const [anonymous, setAnonymous] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [replayError, setReplayError] = useState('');
  const replayPending = useRef(false);
  const [loaded, setLoaded] = useState<{ id: string; version: number; attempt: number; data?: ReportData; error?: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const key = { id, version, attempt };
    void request<ReportData>(`/api/rounds/${encodeURIComponent(id)}/comparison`, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        if (!data.report) setLoaded({ ...key, error: '此轮尚未归档。' });
        else if (version > 0 && version !== data.version) setLoaded({ ...key, error: '报告版本已变化，请从历史记录重新打开。' });
        else setLoaded({ ...key, data });
      }).catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        const message = cause instanceof ApiError && cause.status === 403 ? '当前会话无权查看这份报告。'
          : cause instanceof ApiError && cause.status === 404 ? '没有找到这份归档报告。'
          : cause instanceof Error ? cause.message : '暂时无法读取报告。';
        setLoaded({ ...key, error: message });
      });
    return () => controller.abort();
  }, [id, version, attempt]);

  const current = loaded && loaded.id === id && loaded.version === version && loaded.attempt === attempt ? loaded : null;
  const result = current?.data;
  const report = result?.report;
  if (!result || !report) return <div className="page-wrap max-w-[1180px] pb-24">
    <p className="eyebrow">训练复盘</p><h1 className="page-title mt-2">本轮训练报告</h1>
    <div className="card mt-7 p-6">
      {current?.error ? <>
        <p role="alert" className="text-sm text-[#a75b35]">{current.error}</p>
        <button className="secondary-button mt-4 min-h-11" onClick={() => setAttempt(attempt + 1)}>重试</button>
      </> : <p className="text-sm" role="status">正在读取本轮报告…</p>}
    </div>
  </div>;

  const archivedRole = report.role ?? role;
  const localSeats = report.mode ? ['solo', 'teen'].includes(report.mode) : sameDevice;
  const seats = anonymous ? ['座位 A', '座位 B']
    : localSeats && report.mode !== 'teen' ? ['座位 A', '座位 B'] : [report.speaker, report.listener];
  const feedback = result.wholeRoundFeedback;
  const review = summarizePointReview(result.issues, feedback?.accuratePointIds);
  const score = manualAccuracy(review?.accurate ?? null, result.issues.length);
  const reviewCaption = review && review.total > 0 ? `${review.accurate} / ${review.total} 个要点`
    : result.issues.length === 0 ? '本轮没有可核对的要点' : '本轮未保存准确要点的人工审核';
  const accepted = archivedRole === 'speaker' ? result.adviceAccepted : result.listenerAdviceAccepted;
  const advice = result.advice?.suggestions[archivedRole];
  const missedPoints = review?.unselected ?? [];
  const paired = !anonymous && missedPoints.length > 0;
  const confirmedLegacy = result.issues.filter(issue => issue.tag && issue.speakerConfirmed && issue.listenerConfirmed);
  const tags = feedback?.retellTags ?? [...new Set(confirmedLegacy.flatMap(issue => issue.tag ?? []))];
  const mode = report.mode ? modeLabel(report.mode) : localSeats ? '单人练习' : '双人练习';
  const date = report.archivedAt ? dateLabel(report.archivedAt)
    : report.lastActivityAt ? `活动于 ${dateLabel(report.lastActivityAt)}` : '日期暂无';
  const hints = report.replayUsed || report.keywordsUsed
    ? [report.replayUsed && '重听', report.keywordsUsed && '关键词'].filter(Boolean).join('、')
    : report.hintLevel === 3 ? '关键词' : report.hintLevel === 2 ? '重听' : '初次聆听';
  const source = providers[result.provider] ?? '历史对照';
  const transcript = result.transcripts?.listener;
  const adviceSource = advice?.provider === 'ark' ? '火山方舟' : advice?.provider === 'rules' ? '规则建议' : advice?.provider;
  const exportLines = ['回声训练室 · 本轮报告', ...(!anonymous ? [report.topic] : []), `${date} · ${mode}`, seats.join(' / '),
    `人工准确度：${score}（${reviewCaption}）`, `对照来源：${source}`, `使用辅助：${hints}`];
  if (!anonymous && feedback) {
    exportLines.push(`给复述者贴的标签：${tags.join('、') || '无标注'}`);
    if (feedback.listenerSelfTags != null) exportLines.push(`复述者自评：${feedback.listenerSelfTags.join('、') || '无标注'}`);
    if (feedback.expressionTags?.length) exportLines.push(`表达者自评（旧版）：${feedback.expressionTags.join('、')}`);
    if (feedback.note) exportLines.push(`复述者澄清：${feedback.note}`);
  } else if (!anonymous && tags.length) exportLines.push(`旧版逐项已确认标签：${tags.join('、')}`);
  if (paired && review?.unselected.length) exportLines.push('人工未勾选要点', ...review.unselected.map(item =>
    `${item.original}\n复述对应句：${correspondingRetell(item.listenerQuote, transcript)}`));
  if (!anonymous && advice) exportLines.push(`练习建议（${adviceSource ?? '来源暂无'}）：${advice.text}`);
  if (accepted) exportLines.push('建议已采纳');
  const metrics: { label: string; value: string; note: string; icon: IconName; color: string }[] = [
    { label: '人工准确度', value: score, note: reviewCaption, icon: 'target', color: 'bg-[#e1eee9] text-[#246557]' },
    { label: '人工未勾选', value: review && review.total > 0 ? `${review.unselected.length} 处` : '—', note: '表达者审核结果', icon: 'check', color: 'bg-[#e4ecf0] text-[#486b7e]' },
    { label: '对照来源', value: source, note: '机器生成的对照结果', icon: 'spark', color: 'bg-[#f6e5d9] text-[#a65e36]' },
    { label: '使用辅助', value: hints, note: '本轮聆听记录', icon: 'headphones', color: 'bg-[#ece7ef] text-[#725b79]' },
  ];
  async function replay() {
    if (!report?.roomId || !onTraining || replayPending.current) return;
    replayPending.current = true;
    setReplaying(true);
    setReplayError('');
    try {
      const room = await roomRequest<Room>(`/api/rooms/${encodeURIComponent(report.roomId)}`);
      if (room.stage === 'ARCHIVED' && room.roundId && room.roundVersion !== null) {
        await roomRequest(`/api/rooms/${encodeURIComponent(room.id)}/replay`, {
          roundId: room.roundId, expectedVersion: room.roundVersion,
        });
      }
      onTraining(room.id);
    } catch (cause) {
      setReplayError(cause instanceof Error ? cause.message : '暂时无法开始下一轮，请重试。');
    } finally {
      replayPending.current = false;
      setReplaying(false);
    }
  }
  return <div className="page-wrap max-w-[1180px] pb-24">
    <header className="flex flex-wrap items-end justify-between gap-5">
      <div className="min-w-0"><p className="eyebrow">训练复盘 · 已归档</p><h1 className="page-title mt-2 text-balance">你们又向理解靠近了一点</h1>
        <p className="mt-2 break-words text-sm text-[#65706b]">{anonymous ? '' : `${report.topic} · `}{date} · {mode}</p>
        <p className="mt-1 text-sm text-[#65706b]">{seats.join(' / ')}{!localSeats && !anonymous ? ` · 你是${archivedRole === 'speaker' ? '表达者' : '复述者'}` : ''}</p></div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-[#59655e]"><input type="checkbox" checked={anonymous} onChange={event => setAnonymous(event.target.checked)} />匿名显示</label>
        <a className="secondary-button min-h-11" download="回声训练室-轮次报告.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(exportLines.join('\n'))}`}>
          <Icon name="download" size={16} />导出报告</a>
      </div>
    </header>
    <section className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="本轮指标">
      {metrics.map(({ label, value, note, icon, color }) => <div key={label} className="card min-w-0 p-5">
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="text-xs text-[#65706b]">{label}</h2>
          <p className="mt-2 break-words text-xl font-semibold tracking-tight">{value}</p></div>
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${color}`}><Icon name={icon} size={17} /></span>
        </div>
        {label === '人工准确度' && <div className="donut mt-3" aria-hidden="true"
          style={{ '--studio-progress': review?.total ? score : '0%' } as CSSProperties}><span>{review?.total ? score : '—'}</span></div>}
        <p className="mt-4 text-xs text-[#65706b]">{note}</p>
      </div>)}
    </section>
    <section className="mt-5 grid gap-5 lg:grid-cols-[1.5fr_1fr]">
      <ReportTrend id={id} records={records} mode={report.mode} role={archivedRole} date={report.archivedAt} />
      <div className="card min-w-0 p-6">
        <div className="section-head !mb-4"><div><h2>误解地图</h2><p>本轮已保存的反馈</p></div></div>
        {anonymous ? <p className="text-sm text-[#65706b]">匿名显示已隐藏反馈细节。</p> : <>
          <div className="flex flex-wrap gap-2">
            {tags.map(tag => <span key={tag} className="rounded-full bg-[#f6e5d9] px-3 py-1 text-xs text-[#805233]">{tag}</span>)}
            {!tags.length && <p className="text-sm text-[#65706b]">{feedback ? '本轮未选择复述标签。' : '没有可回看的已确认标签。'}</p>}
          </div>
          {feedback?.listenerSelfTags != null && <p className="mt-4 text-sm">复述者自评 · {feedback.listenerSelfTags.join('、') || '无标注'}</p>}
          {!!feedback?.expressionTags?.length && <p className="mt-3 text-sm">表达者自评（旧版） · {feedback.expressionTags.join('、')}</p>}
          {feedback?.note && <blockquote className="mt-4 break-words rounded-xl bg-[#f2f5f1] p-3 text-sm leading-6">复述者澄清 · {feedback.note}</blockquote>}
        </>}
      </div>
    </section>
    {paired && <section className="card mt-5 p-6">
      <div className="section-head !mb-4"><div><h2>表达与复述对照</h2><p>按本轮保存的要点回看</p></div></div>
      <div className="space-y-3">{missedPoints.map(item => <article key={item.id} className="rounded-xl border border-[#e1e7df] p-4">
        <p className="mb-2 text-xs font-medium text-[#805233]">人工未勾选</p>
        <div className="grid gap-3 min-[721px]:grid-cols-2">
          <div className="min-w-0 break-words"><h3 className="mb-1 text-xs text-[#65706b]">原表达要点</h3><p className="text-sm leading-6">{item.original}</p></div>
          <div className="min-w-0 break-words"><h3 className="mb-1 text-xs text-[#65706b]">对应复述</h3><p className="text-sm leading-6">{correspondingRetell(item.listenerQuote, transcript)}</p></div>
        </div>
      </article>)}</div>
    </section>}
    <section className="mt-5 grid gap-5 lg:grid-cols-2">
      {!anonymous && <div className="card min-w-0 p-6">
        <h2 className="mb-5 text-sm font-semibold">录音与转写</h2>
        {report.focus && <p className="mb-4 break-words text-sm text-[#59655e]">预标重点 · {report.focus}</p>}
        <div className="grid gap-5 min-[721px]:grid-cols-2">
          <ReportRecording key={`${id}:speaker`} roundId={id} audioId={report.speakerAudioId} label="表达者录音" transcript={result.transcripts?.speaker} />
          <ReportRecording key={`${id}:listener`} roundId={id} audioId={report.listenerAudioId} label="复述者录音" transcript={transcript} />
        </div>
      </div>}
      <div className="card min-w-0 p-6">
        <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#f6e4d8] text-[#ab6239]"><Icon name="target" size={19} /></span>
          <div><h2 className="text-sm font-semibold">下一轮试试这样</h2>
            {(accepted || adviceSource && !anonymous) && <p className="text-xs text-[#64706a]">{[!anonymous && adviceSource, accepted && '已采纳'].filter(Boolean).join(' · ')}</p>}</div></div>
        <p className="mt-5 break-words text-sm leading-6 text-[#5f6b65]">{anonymous ? '匿名显示已隐藏建议正文。'
          : advice?.text ?? (result.advice?.status === 'pending' ? '训练建议正在生成，稍后可重试查看。' : '本轮建议暂不可读。')}</p>
      </div>
    </section>
    {(onHome || onCreate || onTraining) && <footer className="mt-8 flex flex-wrap items-center justify-center gap-3">
      {onTraining && report.roomId ? <button className="primary-button min-h-11" disabled={replaying} onClick={() => void replay()}>
        <Icon name="rotate" size={16} />{replaying ? '正在开始…' : '再来一轮'}</button>
        : onCreate && <button className="primary-button min-h-11" onClick={onCreate}><Icon name="plus" size={16} />开始新训练</button>}
      {onHome && <button className="secondary-button min-h-11" onClick={onHome}>返回广场</button>}
      {replayError && <p role="alert" className="w-full text-center text-sm text-[#a3452a]">{replayError}</p>}
    </footer>}
  </div>;
}

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Role } from '../../../../../packages/core/src/round.ts';
import type { PracticeAdvice } from '../../../../web/src/client.ts';
import { correspondingRetell, summarizePointReview } from '../../../../web/src/round-report.ts';
import { Icon } from '../../Shell.tsx';
import RoomAudio from '../audio/RoomAudio.tsx';
import { RoomError, roleNames, roomRequest, type Seat } from './room-api.ts';
import './room.css';

type Resolution = 'misunderstanding' | 'expression' | 'ai_error';
type Observation = { tag: string; note: string };
type Point = {
  id: string; category: string; original: string; listenerQuote: string | null; complete: boolean; accurate: boolean;
  tag: string | null; resolution: Resolution | null; clarification: string | null;
  speakerConfirmed: boolean; listenerConfirmed: boolean; listenerNote: string | null; observations?: Observation[];
};
type Feedback = { retellTags: string[]; expressionTags?: string[]; listenerSelfTags?: string[] | null; note: string; accuratePointIds?: string[] | null };
type Result = {
  version: number;
  advice?: PracticeAdvice | null;
  provider: 'mock' | 'rules' | 'ark' | 'ark_partial' | 'rules_fallback' | 'no_points';
  issues: Point[];
  adviceAccepted: boolean;
  listenerAdviceAccepted?: boolean;
  transcripts?: { speaker: string | null; listener: string | null; speakerPending?: boolean } | null;
  recordings?: Record<Seat, string | null>;
  report?: { topic: string; focus: string; speaker: string; listener: string; speakerAudioId: string | null; listenerAudioId: string | null; hintLevel: number } | null;
  wholeRoundFeedback?: Feedback | null;
};
type Props = { roundId: string; stage: string; version: number; role: Role; sameDevice: boolean; compact?: boolean; onChanged: () => Promise<void> };

const retellTags = ['遗漏重要信息', '理解不到位', '理解偏了', '杜撰信息', '强加信息', '重点被误解', '语意被误解'];
const listenerTags = ['我表达不清', '我言不达意', '我记不清', '我有点紧张'];
const legacyTags = [...retellTags.slice(0, 5), '我表达不清', '我言不达意', '语气被误解', '重点被误解', 'AI 误判'];
const resolutions: [Resolution, string][] = [['misunderstanding', '真误解'], ['expression', '表达问题'], ['ai_error', 'AI 误判']];
const providers = {
  mock: '演示对照使用预置转写和文字匹配。',
  rules: '对照结果基于转写和字面匹配。',
  ark: '语义对照由方舟生成，请核对实际表达和复述。',
  ark_partial: '部分要点使用字面匹配，请核对。',
  rules_fallback: '语义对照暂不可用，以下为字面匹配结果。',
  no_points: '本轮没有确认要点，可回顾录音和转写。',
};
const basicError = '对照结果暂时无法读取，请重试。';
const seats = ['speaker', 'listener'] as const;

export default function RoomReview({ roundId, stage, version, role, sameDevice, onChanged }: Props) {
  const change = useRef(onChanged);
  change.current = onChanged;
  const sending = useRef(false);
  const [result, setResult] = useState<Result | null>(null);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [speakerDraft, setSpeakerDraft] = useState<string[] | null>(null);
  const [listenerDraft, setListenerDraft] = useState<string[] | null>(null);
  const [accurateDraft, setAccurateDraft] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [observations, setObservations] = useState<Record<string, Observation>>({});
  const [legacy, setLegacy] = useState<Record<string, { tag?: string; resolution?: Resolution; note?: string }>>({});

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function read() {
      try {
        const next = await roomRequest<Result>(`/api/rounds/${roundId}/comparison`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (next.version !== version) {
          await change.current();
          if (!controller.signal.aborted) timer = window.setTimeout(read, 600);
          return;
        }
        setResult(next);
        // A listener can save clarification without incrementing the round version.
        if (next.transcripts?.speakerPending || next.advice?.status === 'pending' || (stage === 'LISTENER_CLARIFICATION' && role === 'speaker')) {
          timer = window.setTimeout(read, 2000);
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof RoomError ? cause.message : basicError);
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [roundId, version, stage, role, reload]);

  async function send(path: string, body: object = {}, done?: () => void) {
    if (sending.current || result?.version !== version) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await roomRequest(`/api/rounds/${roundId}/review/${path}`, { expectedVersion: result.version, ...body });
      done?.();
      await onChanged();
      setReload(count => count + 1);
    } catch (cause) {
      setError(cause instanceof RoomError ? cause.message : '网络暂时中断，请重试。');
      if (cause instanceof RoomError && cause.status === 409) {
        await onChanged().catch(() => undefined);
        setReload(count => count + 1);
      }
    } finally { sending.current = false; setBusy(false); }
  }

  if (!result || result.version !== version) return <div className="space-y-3 p-6">
    {error ? <><p role="alert">{error}</p><button className="secondary-button" onClick={() => { setError(''); setReload(count => count + 1); }}>重新读取</button></>
      : <p role="status">正在读取对照结果…</p>}
  </div>;

  const feedback = result.wholeRoundFeedback;
  const problems = result.issues.filter(item => !item.complete || !item.accurate);
  const openStep = stage === 'SPEAKER_LABELING';
  const clarifyStep = stage === 'LISTENER_CLARIFICATION';
  const mutuallyConfirming = stage === 'MUTUAL_CONFIRM';
  const reviewing = role === 'speaker' && (clarifyStep || mutuallyConfirming);
  const clarifying = role === 'listener' && (clarifyStep || mutuallyConfirming);
  const retellSelection = speakerDraft ?? feedback?.retellTags ?? [];
  const listenerSelection = listenerDraft ?? feedback?.listenerSelfTags ?? [];
  const accurate = accurateDraft ?? feedback?.accuratePointIds ?? [];
  const draftNote = note ?? feedback?.note ?? '';
  const adviceCards = role === 'observer' ? seats : [role];
  const advicePending = result.advice?.status === 'pending';
  const adopted = role === 'listener' ? result.listenerAdviceAccepted : result.adviceAccepted;
  const errorNotice = error && <p className="text-sm text-[#a3452a]" role="alert">{error}</p>;

  if (stage === 'ARCHIVED') {
    const review = summarizePointReview(result.issues, feedback?.accuratePointIds);
    const score = result.issues.length === 0 ? '无可评要点' : !review ? '未评定' : `${Math.round(review.accurate * 100 / review.total)}%`;
    const count = review?.total ? `${review.accurate} / ${review.total}` : '';
    const report = result.report;
    const exportLines = ['回声训练室 · 本轮报告', `表达者审核结果：${score}${count ? `（${count}）` : ''}`];
    if (!anonymous) {
      if (report) exportLines.push(report.topic, `${report.speaker} / ${report.listener}`);
      if (feedback) exportLines.push(`给复述者贴的标签：${feedback.retellTags.join('、') || '无标注'}`,
        ...(feedback.listenerSelfTags ? [`复述者给自己贴标签：${feedback.listenerSelfTags.join('、') || '无标注'}`] : []),
        ...(feedback.note ? [`澄清：${feedback.note}`] : []));
      if (review?.unselected.length) exportLines.push('有问题的要点 · 逐条对照', ...review.unselected.map((item, index) =>
        `${index + 1}. ${item.original}\n复述转写原句：${correspondingRetell(item.listenerQuote, result.transcripts?.listener)}`));
    }
    for (const seat of adviceCards) {
      const advice = result.advice?.suggestions[seat];
      if (advice) exportLines.push(`${roleNames[seat]}的建议 · ${advice.provider === 'ark' ? '方舟' : '规则'} · ${(seat === 'speaker' ? result.adviceAccepted : result.listenerAdviceAccepted) ? '已采纳' : '未采纳'}`, ...(anonymous ? [] : [advice.text]));
    }
    return <section className="space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="eyebrow">本轮报告已归档</p>
        <a className="secondary-button" download="回声训练室-轮次报告.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(exportLines.join('\n'))}`}><Icon name="download" size={15} />导出本轮报告（TXT）</a>
      </div>
      {errorNotice}
      <div className="flex flex-wrap items-center gap-6 rounded-2xl bg-[#eef4f0] p-5">
        <div className="score-ring room-score" style={{ '--room-score': `${review?.total ? review.accurate * 100 / review.total : 0}%` } as CSSProperties}>
          <span className="text-center"><strong className="block text-lg">{score}</strong>{count && <small>{count}</small>}</span>
        </div>
        <div><h2 className="text-base font-semibold">表达者审核结果</h2>{report && <p className="mt-2 text-sm text-[#69746f]">{anonymous ? '座位 A / 座位 B' : `${report.speaker} / ${report.listener}`} · 提示级别 {report.hintLevel}</p>}
          {!anonymous && report?.focus && <p className="mt-2 text-sm">预标重点 · {report.focus}</p>}
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={anonymous} onChange={event => setAnonymous(event.target.checked)} />匿名显示座位代号</label>
        </div>
      </div>
      {!anonymous && <><Summary feedback={feedback} />
        <div className="grid gap-3 sm:grid-cols-2">{seats.map(seat => {
          const id = seat === 'speaker' ? report?.speakerAudioId : report?.listenerAudioId;
          return id && <div key={id} className="space-y-2"><RoomAudio roundId={roundId} audioId={id} label={`${roleNames[seat]}录音`} />
            {(sameDevice || role === seat) && <ConsentToLibrary endpoint={`/api/rounds/${roundId}/audio/${id}/material-consent`} label={roleNames[seat]} />}</div>;
        })}</div>
        {result.transcripts && <details><summary className="cursor-pointer text-sm font-semibold">查看双方完整转写</summary><TranscriptPair roundId={roundId} result={result} role={role} play={false} /></details>}
        {review && <section className="space-y-3"><h3 className="font-semibold">有问题的要点 · 逐条对照</h3>
          {review.total === 0 ? <p className="text-sm">本轮没有可核对的要点。</p> : review.unselected.length === 0 ? <p className="text-sm">所有要点均已勾选。</p>
            : review.unselected.map(item => <article key={item.id} className="rounded-xl border border-[#e2e6e1] p-4 text-sm"><h4 className="font-semibold">{item.original}</h4>
              <p className="mt-2">复述转写原句：{correspondingRetell(item.listenerQuote, result.transcripts?.listener)}</p></article>)}</section>}
      </>}
      {advicePending && <p role="status">正在生成本轮建议…</p>}
      {adviceCards.map(seat => <AdviceCard key={seat} seat={seat} result={result} anonymous={anonymous} />)}
    </section>;
  }

  if (stage === 'ADVICE') return <section className="space-y-4 p-5 sm:p-6">
    {errorNotice}
    {advicePending && <p role="status">正在生成建议…</p>}
    {adviceCards.map(seat => <AdviceCard key={seat} seat={seat} result={result} />)}
    {!advicePending && !adviceCards.some(seat => result.advice?.suggestions[seat]) && <p role="status">本轮暂无可用建议。</p>}
    {role !== 'speaker' && <p role="status" className="text-sm">等待表达者归档本轮。</p>}
    {role !== 'observer' && (adopted || result.advice?.suggestions[role]) && <button className="secondary-button" disabled={busy || adopted || advicePending}
      onClick={() => void send('adopt')}>{adopted ? '已采纳' : '采纳这条建议'}</button>}
  </section>;

  return <section className="space-y-5 p-5 sm:p-6">
    {errorNotice}
    <TranscriptPair roundId={roundId} result={result} role={role} />
    {openStep && <><p className="text-sm text-[#69746f]">{providers[result.provider]}</p>
      {problems.length > 0 && <section className="space-y-2"><h2 className="font-semibold">有问题的要点 · 逐条对照</h2>
        {problems.map(item => <article key={item.id} className="space-y-2 rounded-xl border border-[#e2e6e1] p-4 text-sm">
          <h3 className="font-semibold">{item.category} · {item.original}</h3>
          {role !== 'observer' && <p className="text-[#69746f]">{correspondingRetell(item.listenerQuote, result.transcripts?.listener)}</p>}
          {item.tag && <p className="tag-chip">{item.tag}</p>}
          {role === 'observer' && <form className="space-y-2" onSubmit={event => {
            event.preventDefault();
            const draft = observations[item.id];
            if (draft?.note.trim()) void send('observe', { issueId: item.id, ...draft }, () => setObservations(values => {
              const next = {...values}; delete next[item.id]; return next;
            }));
          }}>
            <label className="field-label">建议标签<select className="room-input mt-1" value={observations[item.id]?.tag ?? legacyTags[0]}
              onChange={event => setObservations(values => ({ ...values, [item.id]: { tag: event.target.value, note: values[item.id]?.note ?? '' } }))}>
              {legacyTags.map(tag => <option key={tag}>{tag}</option>)}</select></label>
            <textarea className="room-input" aria-label="观察建议" maxLength={500} value={observations[item.id]?.note ?? ''}
              onChange={event => setObservations(values => ({ ...values, [item.id]: { tag: values[item.id]?.tag ?? legacyTags[0]!, note: event.target.value } }))} />
            <button className="secondary-button" disabled={busy || !observations[item.id]?.note.trim()}>提交观察建议</button>
          </form>}
          {item.observations?.map((observation, index) => <p key={index}>观察建议 · {observation.tag} · {observation.note}</p>)}
        </article>)}
      </section>}
      {role === 'speaker' ? <button className="primary-button" disabled={busy} onClick={() => void send('open-round-review')}>开始整轮标注 <Icon name="arrow" size={15} /></button>
        : <p className="text-sm" role="status">等待表达者开启整轮标注。</p>}
    </>}
    {reviewing && <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      void send('round-labels', { retellTags: retellSelection, accuratePointIds: accurate.filter(id => result.issues.some(point => point.id === id)) });
    }}>
      {sameDevice && <h2 className="font-semibold">座位 A · 表达者审核</h2>}
      {!sameDevice && clarifyStep && <p className="text-sm text-[#69746f]">{feedback?.listenerSelfTags == null ? '复述者可在此阶段保存自评与澄清。' : '复述者已保存自评。'}</p>}
      <Summary feedback={feedback} />
      <fieldset disabled={busy} className="space-y-2 rounded-xl border border-[#e2e6e1] p-4">
        <legend className="px-1 text-sm font-semibold">准确复述的要点（可多选）</legend>
        {result.issues.length === 0 && <p className="text-sm">本轮没有可核对的要点。</p>}
        {result.issues.map(point => <label key={point.id} className="flex items-start gap-2 text-sm">
          <input className="mt-1" type="checkbox" name="accuratePointIds" checked={accurate.includes(point.id)}
            onChange={event => setAccurateDraft(event.target.checked ? [...accurate, point.id] : accurate.filter(id => id !== point.id))} />{point.original}
        </label>)}
      </fieldset>
      <Tags legend="给复述者贴的标签（表达者评价复述方）" name="retellTags" options={retellTags} selected={retellSelection} disabled={busy} onChange={setSpeakerDraft} />
      <button type="submit" className="primary-button" disabled={busy}>{sameDevice ? '提交标注，查看建议' : '提交标注'}</button>
    </form>}
    {clarifying && <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      void send('round-clarification', { note: draftNote.trim(), listenerSelfTags: listenerSelection }, () => setSaved(true));
    }}>
      {sameDevice && <h2 className="font-semibold">座位 B · 复述者自评</h2>}
      <Tags legend="复述者给自己贴标签" name="listenerSelfTags" options={listenerTags} selected={listenerSelection} disabled={busy}
        onChange={values => { setListenerDraft(values); setSaved(false); }} />
      <label className="field-label">补充澄清（选填）<textarea name="clarification" rows={4} maxLength={500} className="room-input mt-2" value={draftNote}
        onChange={event => { setNote(event.target.value); setSaved(false); }} /></label>
      <button className="primary-button" type="submit" disabled={busy}>{sameDevice ? '保存并交棒给表达者' : '保存澄清'}</button>
      {saved && <p role="status">澄清已保存。</p>}
    </form>}
    {role === 'observer' && clarifyStep && <p className="text-sm" role="status">双方正在标注和澄清。</p>}
    {mutuallyConfirming && !sameDevice && feedback == null && problems.length > 0 && <details className="space-y-3">
      <summary className="cursor-pointer text-sm font-semibold">逐条确认历史轮次</summary>
      {problems.map(item => {
        const draft = legacy[item.id];
        const update = (next: typeof draft) => setLegacy(values => ({ ...values, [item.id]: { ...values[item.id], ...next } }));
        const tag = draft?.tag ?? item.tag ?? legacyTags[0]!;
        const resolution = draft?.resolution ?? item.resolution ?? 'misunderstanding';
        const confirmed = role === 'speaker' ? item.speakerConfirmed : item.listenerConfirmed;
        return <article key={item.id} className="space-y-2 rounded-xl border border-[#e2e6e1] p-4 text-sm">
          <p className="font-semibold">{item.original}</p>
          <p>表达者{item.speakerConfirmed ? '已确认' : '待确认'} · 复述者{item.listenerConfirmed ? '已确认' : '待确认'}</p>
          {role === 'speaker' && <div className="flex flex-wrap gap-2"><select className="room-input max-w-40" aria-label="标签" value={tag} onChange={event => update({ tag: event.target.value })}>{legacyTags.map(value => <option key={value}>{value}</option>)}</select>
            <select className="room-input max-w-40" aria-label="结论" value={resolution} onChange={event => update({ resolution: event.target.value as Resolution })}>{resolutions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <button className="secondary-button" disabled={busy} onClick={() => void send('revise', { issueId: item.id, tag, resolution })}>修改标签或结论</button></div>}
          {role === 'listener' && <><textarea className="room-input" aria-label="逐条澄清" maxLength={500} value={draft?.note ?? item.listenerNote ?? ''} onChange={event => update({ note: event.target.value })} />
            <button className="secondary-button" disabled={busy || !draft?.note?.trim()} onClick={() => void send('clarify', { issueId: item.id, note: draft?.note?.trim() })}>保存这一条澄清</button></>}
          {role !== 'observer' && <button className="secondary-button" disabled={busy || confirmed} onClick={() => void send('confirm', { issueId: item.id })}>确认这一条</button>}
        </article>;
      })}
      {role === 'speaker' && <button className="primary-button" disabled={busy || problems.some(item => !item.speakerConfirmed)} onClick={() => void send('submit')}>表达者提交，查看建议</button>}
    </details>}
  </section>;
}

function Tags({ legend, name, options, selected, disabled, onChange }: {
  legend: string; name: string; options: string[]; selected: string[]; disabled: boolean; onChange: (values: string[]) => void;
}) {
  return <fieldset disabled={disabled} className="flex flex-wrap gap-2"><legend className="mb-2 text-sm font-semibold">{legend}</legend>
    {options.map(tag => <label key={tag} className={`tag-chip cursor-pointer ${selected.includes(tag) ? 'tag-selected' : ''}`}>
      <input type="checkbox" name={name} checked={selected.includes(tag)} onChange={event => onChange(event.target.checked
        ? [...selected, tag] : selected.filter(value => value !== tag))} />{tag}
    </label>)}
  </fieldset>;
}

function TranscriptPair({ roundId, result, role, play = true }: { roundId: string; result: Result; role: Role; play?: boolean }) {
  return <div className="compare-grid">
    {seats.map(seat => <div key={seat} className="min-w-0">
      <h3 className={`seat-badge ${seat === 'speaker' ? 'peach' : 'mint'}`}>{roleNames[seat]}{role === 'observer' ? '录音' : ' · 转写'}</h3>
      {role !== 'observer' && <p className="whitespace-pre-wrap break-words">{result.transcripts?.[seat] ||
        (seat === 'speaker' && result.transcripts?.speakerPending ? '表达录音正在转写…' : '暂无可用转写。')}</p>}
      {play && result.recordings?.[seat] && <div className="mt-3"><RoomAudio roundId={roundId} audioId={result.recordings[seat]} label={`${roleNames[seat]}录音`} /></div>}
    </div>)}
  </div>;
}

function Summary({ feedback }: { feedback?: Feedback | null | undefined }) {
  return feedback ? <div className="space-y-2 rounded-xl bg-[#f4f6f2] p-4 text-sm">
    <p>给复述者贴的标签：{feedback.retellTags.join('、') || '无标注'}</p>
    {feedback.listenerSelfTags != null && <p>复述者给自己贴标签：{feedback.listenerSelfTags.join('、') || '无标注'}</p>}
    {!!feedback.expressionTags?.length && <p>表达者自我评价（旧版）：{feedback.expressionTags.join('、')}</p>}
    {feedback.note && <p className="whitespace-pre-wrap break-words">澄清：{feedback.note}</p>}
  </div> : null;
}

function AdviceCard({ seat, result, anonymous }: { seat: Seat; result: Result; anonymous?: boolean }) {
  const advice = result.advice?.suggestions[seat];
  const adopted = seat === 'speaker' ? result.adviceAccepted : result.listenerAdviceAccepted;
  if (!advice) return null;
  return <article className="rounded-2xl bg-[#eef4f0] p-5">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><Icon name="spark" size={17} />给{roleNames[seat]}的建议</h3>
    {!anonymous && <p className="mt-3 text-sm leading-6">{advice.text}</p>}
    <p className="mt-3 text-xs text-[#69746f]">{advice.provider === 'ark' ? '方舟建议' : '规则建议'} · {adopted ? '已采纳' : '未采纳'}</p>
  </article>;
}

function ConsentToLibrary({ endpoint, label }: { endpoint: string; label: string }) {
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void roomRequest<{ submitted: boolean }>(endpoint, undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setSubmitted(result.submitted);
    }).catch(() => undefined).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [endpoint]);
  return <><button type="button" className="text-button" disabled={busy || submitted} onClick={() => {
    if (!window.confirm(`确认你是这段${label}录音的录音者，并同意提交这段录音供处理及考虑纳入单人练习素材库？`)) return;
    setBusy(true);
    setError(false);
    void roomRequest<{ submitted: boolean }>(endpoint, {}).then(result => {
      setSubmitted(result.submitted);
      setError(!result.submitted);
    }).catch(() => setError(true)).finally(() => setBusy(false));
  }}>{submitted ? '已同意上传' : '上传素材库'}</button>
    {error && <p role="alert" className="text-sm text-[#a3452a]">录音授权提交失败，请重试。</p>}
  </>;
}

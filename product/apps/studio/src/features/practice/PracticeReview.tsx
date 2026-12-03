import { useEffect, useState } from 'react';
import type { PracticeAdvice } from '../../../../web/src/client.ts';
import { correspondingRetell, summarizePointReview } from '../../../../web/src/round-report.ts';
import { Icon } from '../../Shell.tsx';
import { ApiError } from '../../training-api.ts';
import { adviceSource, archivePractice, comparisonSource, readPracticeAdvice, submitPracticeFeedback } from './practice-api.ts';
import type { PracticeAnalysis, PracticeRoom } from './practice-api.ts';

const retellOptions = ['遗漏重要信息', '理解不到位', '理解偏了', '杜撰信息', '强加信息', '重点被误解', '语意被误解'];
const selfOptions = ['我表达不清', '我言不达意', '我记不清', '我有点紧张'];

export function ChoiceFields({ legend, options, selected, onChange, disabled }: {
  legend: string;
  options: string[];
  selected: string[];
  onChange: (selected: string[]) => void;
  disabled: boolean;
}) {
  return <fieldset disabled={disabled} className="mt-5">
    <legend className="text-sm font-semibold">{legend}</legend>
    <div className="mt-3 flex flex-wrap gap-2">{options.map(option => <label key={option}
      className={`tag-chip ${selected.includes(option) ? 'tag-selected' : ''}`}>
      <input type="checkbox" className="mr-1 accent-[#286657]" checked={selected.includes(option)}
        onChange={event => onChange(event.target.checked ? [...selected, option] : selected.filter(item => item !== option))} />
      {option}
    </label>)}</div>
  </fieldset>;
}

export function PracticeReview({ room, analysis, onRestart, onArchived }: {
  room: PracticeRoom & { analysisId: string };
  analysis: PracticeAnalysis;
  onRestart: () => void;
  onArchived: () => Promise<void>;
}) {
  const [accurate, setAccurate] = useState<string[]>(analysis.feedback?.accuratePointIds ?? []);
  const [retell, setRetell] = useState<string[]>(analysis.feedback?.retellTags ?? []);
  const [self, setSelf] = useState<string[]>(analysis.feedback?.listenerSelfTags ?? []);
  const [confirmed, setConfirmed] = useState(analysis.feedback?.accuratePointIds != null);
  const [advice, setAdvice] = useState<PracticeAdvice | null>(null);
  const [lookup, setLookup] = useState(confirmed);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rows = analysis.comparison?.rows ?? [];
  const summary = summarizePointReview(rows, accurate);
  const suggestion = advice?.suggestions.listener;

  useEffect(() => {
    if (!lookup) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      try {
        const next = await readPracticeAdvice(room.analysisId, controller.signal);
        if (controller.signal.aborted) return;
        setAdvice(next);
        if (next.status === 'pending') timer = window.setTimeout(() => void refresh(), 1600);
        else setLookup(false);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setLookup(false);
        if (!(failure instanceof ApiError && failure.status === 404)) setError('暂时无法读取练习建议。');
      }
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [lookup, room.analysisId]);

  async function confirmFeedback() {
    setBusy(true);
    setError('');
    try {
      const next = await submitPracticeFeedback(room.analysisId, {
        accuratePointIds: accurate, retellTags: retell, listenerSelfTags: self,
      });
      setConfirmed(true);
      setAdvice(next);
      setLookup(next.status === 'pending');
    } catch {
      setError('暂时无法确认反馈，请重试或刷新练习。');
    } finally { setBusy(false); }
  }

  async function archive() {
    setBusy(true);
    setError('');
    try {
      await archivePractice(room.analysisId, accepted);
      await onArchived();
    } catch {
      setError('暂时无法确认归档，请重试或刷新练习。');
    } finally { setBusy(false); }
  }

  return <section className="card p-5 sm:p-7">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">原文与复述对照</h2>
      <span className="seat-badge mint">{comparisonSource(analysis.provider)}</span>
    </div>
    <div className="mt-4 grid overflow-hidden rounded-xl border border-[#e2e6e1] sm:grid-cols-2">
      <div className="p-4">
        <h3 className="mb-3 text-sm font-semibold">素材原音</h3>
        <audio controls aria-label="素材原音" className="w-full" src={`/practice-audio/${room.materialId}.mp3`} preload="none" />
      </div>
      <div className="bg-[#f7f8f5] p-4">
        <h3 className="text-sm font-semibold">我的复述转写</h3>
        <p className="mt-2 break-words text-sm leading-7">{analysis.transcript}</p>
      </div>
    </div>
    <fieldset disabled={confirmed || busy} className="mt-6">
      <legend className="text-sm font-semibold">准确复述的要点（可多选）</legend>
      <p className="mt-2 text-xs text-[#63716a]">逐条核对原文与转写，由你确认哪些要点准确复述。</p>
      <div className="mt-3 grid gap-3">
        {rows.map(row => <label key={row.id} className="block rounded-xl border border-[#e2e6e1] p-4 text-sm">
          <span className="flex items-start gap-2 font-medium">
            <input type="checkbox" className="mt-1 accent-[#286657]" checked={accurate.includes(row.id)}
              onChange={event => setAccurate(event.target.checked ? [...accurate, row.id] : accurate.filter(id => id !== row.id))} />
            {row.original}
          </span>
          <span className="ml-5 mt-2 block text-[#5d6963]">对应复述：{correspondingRetell(row.retell, analysis.transcript)}</span>
          <span className="ml-5 mt-2 block text-xs text-[#5d6963]">{row.tag}{row.question ? ` · ${row.question}` : ''}</span>
        </label>)}
      </div>
    </fieldset>
    <ChoiceFields legend="核对复述偏差" options={retellOptions} selected={retell} onChange={setRetell} disabled={confirmed || busy} />
    <ChoiceFields legend="复述者给自己贴标签" options={selfOptions} selected={self} onChange={setSelf} disabled={confirmed || busy} />
    {error && <p role="alert" className="mt-4 text-sm text-[#9a4c33]">{error}</p>}
    {confirmed ? <section className="mt-7 border-t border-[#e2e6e1] pt-5">
      <h3 className="text-base font-semibold">复盘建议</h3>
      <p className="mt-2 text-sm text-[#5d6963]">人工核对：{summary?.accurate ?? 0} / {rows.length} 个要点准确</p>
      {lookup && <p role="status" className="mt-3 text-sm">正在生成本轮建议…</p>}
      {suggestion && <>
        <span className="seat-badge mint mt-3">{adviceSource(suggestion.provider)}</span>
        <p className="mt-2 text-sm leading-7">{suggestion.text}</p>
        <label className="mt-3 flex gap-2 text-sm"><input type="checkbox" className="accent-[#286657]"
          checked={accepted} onChange={event => setAccepted(event.target.checked)} />采纳这条建议</label>
      </>}
      {!lookup && !suggestion && <button type="button" className="secondary-button mt-3" disabled={busy}
        onClick={() => void confirmFeedback()}>重新获取建议</button>}
    </section> : null}
    <div className="mt-6 flex flex-wrap gap-3">
      <button type="button" className="secondary-button" disabled={busy} onClick={onRestart}>重新录制</button>
      {confirmed ? <button type="button" className="primary-button" disabled={busy || !suggestion} onClick={() => void archive()}>
        <Icon name="check" size={16} />保存并归档
      </button> : <button type="button" className="primary-button" disabled={busy} onClick={() => void confirmFeedback()}>
        <Icon name="spark" size={16} />确认反馈并生成建议
      </button>}
    </div>
  </section>;
}

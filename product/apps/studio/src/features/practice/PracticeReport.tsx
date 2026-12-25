import { useEffect, useState } from 'react';
import { boundedFetch } from '../../../../web/src/client.ts';
import { summarizePointReview } from '../../../../web/src/round-report.ts';
import { Icon } from '../../Shell.tsx';
import { accuracy, dateLabel, manualAccuracy, recordTitle, type TrainingRecord } from '../../studio-data.ts';
import { ApiError, request } from '../../training-api.ts';
import { adviceSource, comparisonSource, readPracticeAdvice, readPracticeReport } from './practice-api.ts';
import type { PracticeReport } from './practice-api.ts';
import { PracticeReplay } from './PracticeReplay.tsx';

type LegacyPracticeReport = {
  record: TrainingRecord;
  accepted: boolean;
  retellTags: string[] | null;
  listenerSelfTags: string[] | null;
};

type ReportPageProps = { analysisId: string; onExit: () => void; onReplay: (id: string) => void };
export function PracticeReportById(props: ReportPageProps) {
  return <ReportLoader key={props.analysisId} {...props} />;
}

function ReportLoader({ analysisId, onReplay }: ReportPageProps) {
  const [report, setReport] = useState<PracticeReport | null>(null);
  const [legacy, setLegacy] = useState<LegacyPracticeReport | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const value = await readPracticeReport(analysisId, controller.signal);
        if (!controller.signal.aborted) setReport(value);
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 404) {
          try {
            const value = await request<LegacyPracticeReport>(`/api/studio/activity/practice-reports/${encodeURIComponent(analysisId)}`, controller.signal);
            if (!controller.signal.aborted) setLegacy(value);
            return;
          } catch {
            if (controller.signal.aborted) return;
          }
        }
        setError('暂时无法打开这份报告，请核对训练会话后重试。');
      }
    }
    void load();
    return () => controller.abort();
  }, [analysisId, retry]);

  return <div className="mx-auto max-w-4xl px-4 py-7 sm:px-8">
    {report && <PracticeReportView report={report} clip={null} onReplay={onReplay} />}
    {legacy && <section className="card p-6">
      <h1 className="page-title">{recordTitle(legacy.record)} · 复盘报告</h1>
      <p className="mt-3 text-sm">历史记录保留了这轮训练的摘要。</p>
      <p className="mt-2 text-sm">准确率 {accuracy(legacy.record)} · {dateLabel(legacy.record.date)}</p>
      <p className="mt-2 text-sm">建议{legacy.accepted ? '已采纳' : '未采纳'}</p>
      {legacy.retellTags?.length ? <p className="mt-2 text-sm">复述反馈：{legacy.retellTags.join('、')}</p> : null}
      {legacy.listenerSelfTags?.length ? <p className="mt-2 text-sm">复述者自评：{legacy.listenerSelfTags.join('、')}</p> : null}
      <PracticeReplay materialId={legacy.record.topic} durationSeconds={legacy.record.duration ?? 30} analysisId={analysisId} onReplay={onReplay} />
    </section>}
    {error && <div className="card p-6"><p role="alert" className="text-sm text-[#9a4c33]">{error}</p>
      <button type="button" className="secondary-button mt-3" onClick={() => { setError(''); setRetry(value => value + 1); }}>重试</button>
    </div>}
    {!report && !legacy && !error && <p role="status" className="text-sm">正在读取复盘报告…</p>}
  </div>;
}

export function PracticeReportView({ report, clip, onReplay }: { report: PracticeReport; clip: Blob | null; onReplay: (id: string) => void }) {
  const [advice, setAdvice] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const points = report.points.map(point => ({ id: point.id, original: point.text }));
  const review = summarizePointReview(points, report.accuratePointIds);
  const score = manualAccuracy(review?.accurate ?? null, review?.total ?? null);
  const percent = review?.total ? Math.round((review.accurate / review.total) * 100) : 0;
  const source = adviceSource(report.adviceSource);
  const adopted = report.accepted ? '已采纳' : '未采纳';
  useEffect(() => {
    const controller = new AbortController();
    void readPracticeAdvice(report.analysisId, controller.signal).then(value => {
      if (!controller.signal.aborted) setAdvice(value.suggestions.listener?.text ?? '');
    }).catch(() => undefined);
    return () => controller.abort();
  }, [report.analysisId]);
  useEffect(() => {
    if (!clip) return;
    const url = URL.createObjectURL(clip);
    setClipUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [clip]);

  function download() {
    const lines = [report.materialTitle, '机器练习 · 复盘报告', dateLabel(report.archivedAt),
      `人工确认准确率 ${score}`, `对照来源：${comparisonSource(report.comparisonSource)}`, `${source} · ${adopted}`];
    if (advice) lines.push(advice);
    if (review) {
      lines.push(`准确复述 ${review.accurate} / ${review.total}`, ...review.unselected.map(point =>
        `未勾选准确 · ${point.original}`));
    }
    if (report.retellTags.length) lines.push(`复述反馈：${report.retellTags.join('、')}`);
    if (report.listenerSelfTags?.length) lines.push(`复述者自评：${report.listenerSelfTags.join('、')}`);
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '机器练习复盘报告.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="card p-6 sm:p-8">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><span className="seat-badge mint">已归档</span>
        <h2 className="mt-2 text-xl font-semibold">{report.materialTitle} · 复盘报告</h2>
        <p className="mt-2 text-xs text-[#5d6963]">{dateLabel(report.archivedAt)} · {comparisonSource(report.comparisonSource)}</p>
      </div>
      <button type="button" className="secondary-button" onClick={download}><Icon name="download" size={15} />导出报告</button>
    </header>
    <div className="mt-6 flex flex-wrap items-center gap-6">
      <div className="score-ring text-center" style={{ background: `conic-gradient(#347d6c ${percent}%, #e7ece8 0)` }}>
        <span><b>{score}</b><small>人工确认准确率</small></span>
      </div>
      <div>
        <h3 className="text-base font-semibold">复述核对</h3>
        <p className="mt-2 text-sm text-[#5d6963]">{review ? `${review.accurate} / ${review.total} 个要点准确` : '这份报告没有人工评定'}</p>
        {report.retellTags.length > 0 && <p className="mt-2 text-sm">复述反馈：{report.retellTags.join('、')}</p>}
        {!!report.listenerSelfTags?.length && <p className="mt-2 text-sm">复述者自评：{report.listenerSelfTags.join('、')}</p>}
      </div>
    </div>
    {review && review.unselected.length > 0 && <ul className="mt-6 grid gap-2 text-sm leading-6">{review.unselected.map(point => <li key={point.id}
      className="flex flex-wrap gap-2 rounded-xl bg-[#f7f8f5] p-3">
      <span className="font-semibold">未勾选准确</span>{point.original}
    </li>)}</ul>}
    <div className="mt-6 rounded-xl border border-[#d9e3de] bg-[#edf4f0] p-5 text-sm">
      <h3 className="font-semibold">{source} · {adopted}</h3>
      {advice ? <p className="mt-2 leading-6">{advice}</p> : <p className="mt-2">建议正文暂不可读取。</p>}
    </div>
    {clip && clipUrl && <div className="mt-6"><h3 className="mb-3 text-sm font-semibold">本次复述录音</h3>
      <audio controls className="w-full" aria-label="本次复述录音" src={clipUrl} preload="none" />
      <MaterialConsent analysisId={report.analysisId} clip={clip} />
    </div>}
    <PracticeReplay materialId={report.materialId} durationSeconds={report.durationSeconds} analysisId={report.analysisId} onReplay={onReplay} />
  </section>;
}

function MaterialConsent({ analysisId, clip }: { analysisId: string; clip: Blob }) {
  const [confirmed, setConfirmed] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!confirmed) return;
    setSending(true);
    setError('');
    try {
      const data = new FormData();
      data.append('audio', clip, 'retell');
      const response = await boundedFetch(`/api/practice/reports/${analysisId}/material-consent`, { method: 'POST', body: data }, 30_000);
      if (!response.ok || !(await response.json() as { submitted: boolean }).submitted) throw new Error('submission failed');
      setSubmitted(true);
    } catch { setError('素材授权提交失败，请重试。'); }
    finally { setSending(false); }
  }

  return <details className="mt-3 text-sm">
    <summary className="cursor-pointer py-2 font-medium">将复述录音提交给素材库</summary>
    {submitted ? <p role="status">素材授权已提交。</p> : <>
      <label className="mt-2 flex items-start gap-2 leading-6"><input type="checkbox" className="mt-1 accent-[#286657]"
        checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        我确认自己是录音者，同意提交这段录音，供后续处理并考虑纳入练习素材库。</label>
      <button type="button" className="secondary-button mt-3" disabled={!confirmed || sending}
        onClick={() => void submit()}>提交素材授权</button>
    </>}
    {error && <p role="alert" className="mt-2 text-[#9a4c33]">{error}</p>}
  </details>;
}

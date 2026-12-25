import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { Icon } from '../../Shell.tsx';
import { ApiError } from '../../training-api.ts';
import { ListenBeforeRetell } from '../audio/ListenBeforeRetell.tsx';
import Recorder from '../audio/Recorder.tsx';
import { readBroadcastAttempt, replayBroadcast, uploadBroadcastRetell, type BroadcastAttempt, type BroadcastReport } from './broadcast-api.ts';

type Props = { id: string; onExit: () => void; onReplay: (id: string) => void };
const steps = ['听广播', '录制复述', 'AI 复述评级'];

export default function BroadcastPractice(props: Props) {
  return <BroadcastSession key={props.id} {...props} />;
}

function BroadcastSession({ id, onExit, onReplay }: Props) {
  const [attempt, setAttempt] = useState<BroadcastAttempt | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [recordingStep, setRecordingStep] = useState<'listen' | 'record' | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const replayPending = useRef(false);
  const clip = useRef<Blob | null>(null);
  const upload = useRef<AbortController | null>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const pending = attempt?.status === 'pending';

  useEffect(() => () => upload.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function update() {
      try {
        const next = await readBroadcastAttempt(id, controller.signal);
        if (controller.signal.aborted) return;
        setAttempt(next);
        setLoadError('');
        if (next.status === 'pending') timer = window.setTimeout(() => void update(), 2_000);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setLoadError(failure instanceof ApiError ? failure.message : '暂时无法读取广播复述，请重试。');
        }
      }
    }
    void update();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [id, revision]);

  function refresh() {
    setLoadError('');
    setRevision(value => value + 1);
  }

  async function nextRound() {
    if (replayPending.current) return;
    replayPending.current = true;
    setReplaying(true);
    setLoadError('');
    try { onReplay((await replayBroadcast(id)).id); }
    catch (failure) { setLoadError(failure instanceof Error ? failure.message : '暂时无法开始下一轮，请重试。'); }
    finally { replayPending.current = false; setReplaying(false); }
  }

  async function submit(recording: Blob) {
    if (upload.current) return;
    const controller = new AbortController();
    upload.current = controller;
    clip.current = recording;
    setUploadError('');
    try {
      try {
        await uploadBroadcastRetell(id, recording, controller.signal);
        if (controller.signal.aborted) return;
        setAttempt(current => current && { ...current, status: 'pending', report: null });
        refresh();
      } catch (failure) {
        if (controller.signal.aborted) return;
        const next = await readBroadcastAttempt(id, controller.signal).catch(() => null);
        if (controller.signal.aborted) return;
        if (next?.status !== 'pending' && next?.status !== 'ready') throw failure;
        setAttempt(next);
        refresh();
      }
      setRecordingStep(null);
    } finally {
      upload.current = null;
    }
  }

  async function retry() {
    if (!clip.current || upload.current) return;
    setRetrying(true);
    try {
      await submit(clip.current);
    } catch (failure) {
      setUploadError(failure instanceof ApiError ? failure.message : '网络中断或请求超时，录音仍在，请重试。');
    } finally {
      setRetrying(false);
    }
  }

  const status = attempt?.status;
  const practicing = status === 'listening' || (status === 'failed' && recordingStep !== null);
  const stage = practicing ? recordingStep === 'record' ? 1 : 0 : 2;

  useEffect(() => {
    stepHeading.current?.focus({ preventScroll: true });
  }, [stage, status]);

  return <div className="training-bg min-h-[calc(100vh-64px)] px-4 pb-24 pt-7 sm:px-8 lg:pb-10">
    <div className="mx-auto max-w-3xl">
      <header className="mb-6">
        <button type="button" className="text-button float-right min-h-10" onClick={onExit}>离开训练室</button>
        <h1 className="page-title mt-2">广播复述</h1>
        {attempt && <p className="mt-2 break-words text-sm text-[#5d6963]">{attempt.title}</p>}
      </header>
      {attempt && <ol aria-label="训练进度" className="mb-6 grid grid-cols-3">
        {steps.map((step, index) => <li key={step} aria-current={stage === index ? 'step' : undefined}
          className="relative flex flex-col items-center gap-2 text-xs text-[#5d6a64]">
          {index < steps.length - 1 && <i aria-hidden="true" className={`absolute left-1/2 top-3.5 h-px w-full ${stage > index ? 'bg-[#175f51]' : 'bg-[#d9dfd9]'}`} />}
          <span aria-hidden="true" className={`relative grid h-7 w-7 place-items-center rounded-full ${stage >= index ? 'bg-[#175f51] text-white' : 'bg-[#dfe5df]'}`}>
            {stage > index ? <Icon name="check" size={13} /> : index + 1}
          </span>
          {step}
        </li>)}
      </ol>}
      {loadError && <div className="card mb-4 p-4">
        <p role="alert" className="text-sm text-[#9a4c33]">{loadError}</p>
        <button type="button" className="secondary-button mt-3" onClick={refresh}>刷新复述进度</button>
      </div>}
      {!attempt && !loadError && <p role="status" className="card p-6 text-sm">正在读取广播…</p>}
      {attempt && practicing && <section className="card overflow-hidden">
        <header className="border-b border-[#e8ebe6] px-6 py-4">
          <h2 ref={stepHeading} tabIndex={-1} className="text-lg font-semibold">{recordingStep === 'record' ? '用自己的话复述' : '收听表达者录音'}</h2>
        </header>
        {recordingStep === 'record' ? <>
          {Boolean(attempt.keywordHints?.length) && <div className="px-6 pt-5">
            <h3 className="text-sm font-semibold">复述参考词</h3>
            <ul className="mt-2 flex flex-wrap gap-2">
              {attempt.keywordHints?.map((hint, index) => <li key={`${index}-${hint}`} className="seat-badge mint">{hint}</li>)}
            </ul>
          </div>}
          <Recorder maxSeconds={attempt.durationSeconds} heading="点击开始复述" onSubmit={submit}
            onDiscard={() => { clip.current = null; }} submitLabel="提交复述并获取 AI 报告"
            uploadNotice="提交后，录音将由服务商转写和分析。" />
        </> : <ListenBeforeRetell src={attempt.sourceAudioUrl ?? ''} label="表达者录音" onReload={refresh}
          onContinue={() => setRecordingStep('record')} />}
      </section>}
      {pending && <section className="card p-6 sm:p-8">
        <h2 ref={stepHeading} tabIndex={-1} className="text-lg font-semibold">AI 评估中</h2>
        <p role="status" className="mt-3 text-sm leading-6 text-[#5d6963]">复述已提交，系统正在转写并对照表达内容。你可以返回广场，稍后再次进入查看。</p>
      </section>}
      {status === 'failed' && !practicing && <section className="card p-6 sm:p-8">
        <h2 ref={stepHeading} tabIndex={-1} className="text-lg font-semibold">本次 AI 分析未完成</h2>
        <p role="status" className="mt-3 text-sm leading-6 text-[#5d6963]">
          {clip.current ? '可以用这段录音重试，也可以重新收听并录制。' : '可以重新收听并录制复述。'}
        </p>
        {uploadError && <p role="alert" className="mt-3 text-sm text-[#9a4c33]">{uploadError}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {clip.current && <button type="button" className="primary-button" disabled={retrying} onClick={() => void retry()}>
            {retrying ? '正在提交…' : '用同一录音重试'}
          </button>}
          <button type="button" className="secondary-button" disabled={retrying} onClick={() => {
            clip.current = null;
            setRecordingStep('listen');
            refresh();
          }}>重新收听并录制</button>
        </div>
      </section>}
      {attempt?.status === 'ready' && (attempt.report ? <Report report={attempt.report} headingRef={stepHeading}
        sourceAudioUrl={attempt.sourceAudioUrl} sourceTranscript={attempt.sourceTranscript ?? null}
        retellAudioUrl={attempt.retellAudioUrl ?? null} onReload={refresh} onReplay={() => void nextRound()} replaying={replaying} /> : <section className="card p-6 sm:p-8">
        <p role="status" className="text-sm">暂时无法显示报告。</p>
        <button type="button" className="secondary-button mt-3" onClick={refresh}>刷新报告</button>
      </section>)}
    </div>
  </div>;
}

interface ReportProps {
  report: BroadcastReport;
  headingRef: Ref<HTMLHeadingElement>;
  sourceAudioUrl: string | null;
  sourceTranscript: string | null;
  retellAudioUrl: string | null;
  onReload: () => void;
  onReplay: () => void;
  replaying: boolean;
}

function Report({ report, headingRef, sourceAudioUrl, sourceTranscript, retellAudioUrl, onReload, onReplay, replaying }: ReportProps) {
  return <section className="card p-6 sm:p-8" aria-labelledby="broadcast-report-title">
    <header>
      <h2 id="broadcast-report-title" ref={headingRef} tabIndex={-1} className="text-lg font-semibold">AI 复述评级</h2>
      <p className="mt-3 text-sm text-[#5d6963]">理解程度</p>
      <p className="mt-1 text-2xl font-semibold text-[#175f51]">第 {report.level} 级 <span className="text-sm font-normal text-[#5d6963]">/ 共 5 级</span></p>
    </header>
    <div className="mt-6 grid gap-5 border-t border-[#e8ebe6] pt-5 sm:grid-cols-2">
      <ReportPoints title="已复述的重点" items={report.covered} empty="本次暂未识别到与原音相符的重点。" />
      <ReportPoints title="遗漏或偏离的重点" items={report.missing} empty="本次没有识别到遗漏或偏离的重点。" />
    </div>
    <h3 className="mt-5 text-sm font-semibold">下一次复述建议</h3>
    <p className="mt-2 break-words text-sm leading-6 text-[#5d6963]">{report.suggestion}</p>
    {(sourceAudioUrl || retellAudioUrl) && <div className="mt-6 grid gap-5 border-t border-[#e8ebe6] pt-5 sm:grid-cols-2">
      {sourceAudioUrl && <ReportAudio key={`source:${sourceAudioUrl}`} src={sourceAudioUrl}
        label="表达者原音" transcript={sourceTranscript} onReload={onReload} />}
      {retellAudioUrl && <ReportAudio key={`retell:${retellAudioUrl}`} src={retellAudioUrl}
        label="我的复述录音" transcript={report.retellTranscript ?? null} onReload={onReload} />}
    </div>}
    <div className="mt-6 border-t border-[#e8ebe6] pt-5"><button type="button" className="primary-button" disabled={replaying} onClick={onReplay}><Icon name="rotate" size={16} />{replaying ? '正在准备…' : '再来一轮'}</button></div>
  </section>;
}

function ReportAudio({ src, label, transcript, onReload }: {
  src: string; label: string; transcript: string | null; onReload: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const transcriptId = useId();
  return <div className="min-w-0">
    <h3 className="text-sm font-semibold">{label}</h3>
    <audio className="mt-2 block w-full max-w-full" src={src} controls preload="none" aria-label={label} aria-details={transcriptId}
      onError={() => setFailed(true)} onPlaying={() => setFailed(false)} />
    {failed && <div className="mt-2 text-sm text-[#9a4c33]" role="alert">无法播放{label}。{' '}
      <button type="button" className="text-button min-h-8" onClick={onReload}>重新获取录音</button>
    </div>}
    <div id={transcriptId} className="mt-3 rounded-xl bg-[#f3f6f3] p-3">
      <h4 className="text-xs font-semibold">逐字转写稿</h4>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[#5d6963]">
        {transcript?.trim() ? transcript : '这段录音暂时没有可显示的逐字稿。'}
      </p>
    </div>
  </div>;
}

function ReportPoints({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return <div>
    <h3 className="text-sm font-semibold">{title}</h3>
    {items.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-[#5d6963]">
      {items.map((item, index) => <li key={`${index}-${item}`} className="break-words">{item}</li>)}
    </ul> : <p className="mt-2 text-sm leading-6 text-[#5d6963]">{empty}</p>}
  </div>;
}

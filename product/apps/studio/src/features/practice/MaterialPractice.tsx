import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../Shell.tsx';
import { newRequestId } from '../../training-api.ts';
import { ListenBeforeRetell } from '../audio/ListenBeforeRetell.tsx';
import Recorder from '../audio/Recorder.tsx';
import { PracticeReview } from './PracticeReview.tsx';
import { PracticeReportView } from './PracticeReport.tsx';
import { readPracticeAnalysis, readPracticeRoom, startPracticeAttempt, uploadPractice } from './practice-api.ts';
import type { PracticeAnalysis, PracticeRoom } from './practice-api.ts';

export { PracticeReportById } from './PracticeReport.tsx';

type Props = { roomId: string | null; onExit: () => void; onReplay: (id: string) => void; onArchived?: (analysisId: string) => void };
const steps = ['听素材', '复述', '反馈', '报告'];

export default function MaterialPractice({ roomId, ...callbacks }: Props) {
  if (!roomId) return <section className="card p-6">
    <h1 className="page-title">机器练习</h1>
    <p className="mt-3 text-sm">先在「创建训练室」选择素材，再进入只对自己可见的练习房。</p>
    <button type="button" className="primary-button mt-5" onClick={callbacks.onExit}>返回广场</button>
  </section>;
  return <PracticeSession key={roomId} roomId={roomId} {...callbacks} />;
}

function PracticeSession({ roomId, onExit, onReplay, onArchived }: Omit<Props, 'roomId'> & { roomId: string }) {
  const [room, setRoom] = useState<PracticeRoom | null>(null);
  const [analysis, setAnalysis] = useState<PracticeAnalysis | null>(null);
  const [retelling, setRetelling] = useState(false);
  const [retryRecording, setRetryRecording] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [clip, setClip] = useState<Blob | null>(null);
  const retellHeading = useRef<HTMLHeadingElement>(null);
  const attemptKey = useRef<string | null>(null);
  const currentAttempt = useRef<string | null>(null);
  const pending = room?.status === 'pending';

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      try {
        const next = await readPracticeRoom(roomId, controller.signal);
        if (controller.signal.aborted) return;
        setRoom(next);
        setError('');
        if (next.status === 'pending') timer = window.setTimeout(() => void refresh(), 1700);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : '暂时无法读取练习房。');
      }
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [roomId, reload, pending]);

  const analysisId = room?.analysisId;
  const viewStatus = room?.status;
  useEffect(() => {
    if (!analysisId || (viewStatus !== 'ready' && viewStatus !== 'failed')) return;
    const controller = new AbortController();
    void readPracticeAnalysis(analysisId, controller.signal).then(result => {
      if (!controller.signal.aborted) setAnalysis(result);
    }).catch(() => {
      if (!controller.signal.aborted) setError('暂时无法读取本次分析，请刷新练习。');
    });
    return () => controller.abort();
  }, [analysisId, viewStatus, reload]);

  useEffect(() => {
    if (retelling && !pending) retellHeading.current?.focus();
  }, [retelling, pending, retryRecording]);

  async function begin() {
    attemptKey.current ??= newRequestId();
    const result = await startPracticeAttempt(roomId, attemptKey.current);
    currentAttempt.current = result.analysisId;
    setAnalysis(null);
    setClip(null);
    setRoom(current => current && { ...current, analysisId: result.analysisId, status: 'recording' });
  }

  async function submit(recording: Blob) {
    if (!room || !currentAttempt.current) throw new Error('本次练习尚未准备好，请重新录制。');
    const id = currentAttempt.current;
    try {
      await uploadPractice(room, id, recording);
    } catch (failure) {
      if (failure instanceof Error && failure.name === 'PracticeAttemptChanged') {
        setRetryRecording(false);
        setReload(value => value + 1);
      }
      throw failure;
    }
    setClip(recording);
    setRetryRecording(false);
    setRoom({ ...room, status: 'pending', analysisId: id });
  }

  async function archived(id: string) {
    const next = await readPracticeRoom(roomId);
    setRoom(next);
    if (next.status === 'archived') onArchived?.(id);
  }

  function restart() {
    attemptKey.current = null;
    currentAttempt.current = null;
    setAnalysis(null);
    setClip(null);
    setRetelling(true);
    setRetryRecording(true);
  }

  const stage = room?.status === 'archived' ? 3 : !retryRecording && (room?.status === 'pending' || room?.status === 'ready')
    ? 2 : retelling ? 1 : 0;
  const failed = analysis?.failure === 'NO_SPEECH' ? '没有识别到语音，请重新录制。'
    : analysis?.failure === 'TIMEOUT' ? '分析超时，请重新录制。' : '这次录音分析未完成，请重新录制。';

  return <div className="training-bg min-h-[calc(100vh-64px)] px-4 py-7 sm:px-8">
    <div className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">机器练习</h1>
        <span className="seat-badge mint"><Icon name="lock" size={13} /> 私人练习房</span>
        <button type="button" className="text-button min-h-8" onClick={onExit}>离开训练室</button>
      </header>
      <ol aria-label="训练进度" className="mx-auto mt-7 grid max-w-3xl grid-cols-4">
        {steps.map((step, index) => <li key={step} aria-current={stage === index ? 'step' : undefined}
          className="relative flex flex-col items-center gap-2 text-xs text-[#5d6a64]">
          {index < steps.length - 1 && <i aria-hidden="true" className={`absolute left-1/2 top-3.5 h-px w-full ${stage > index ? 'bg-[#175f51]' : 'bg-[#d9dfd9]'}`} />}
          <span aria-hidden="true" className={`relative grid h-7 w-7 place-items-center rounded-full ${stage >= index ? 'bg-[#175f51] text-white' : 'bg-[#dfe5df]'}`}>
            {stage > index ? <Icon name="check" size={13} /> : index + 1}
          </span>
          {step}
        </li>)}
      </ol>
      {error && <div className="card mt-5 p-4">
        <p role="alert" className="text-sm text-[#9a4c33]">{error}</p>
        <button type="button" className="secondary-button mt-3" onClick={() => setReload(value => value + 1)}>刷新练习</button>
      </div>}
      {!room && !error && <p role="status" className="mt-8 text-sm">正在读取你的练习房…</p>}
      {room && <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0">
          {room.status === 'archived' && room.report ? <PracticeReportView report={room.report} clip={clip} onReplay={onReplay} /> : null}
          {room.status === 'pending' && <section className="card p-6 sm:p-8">
            <h2 className="text-lg font-semibold">正在处理复述录音</h2>
            <p role="status" className="mt-3 text-sm leading-6 text-[#5d6963]">录音已提交，服务器正在转写和对照。可以退出训练，稍后从广场回来查看。</p>
          </section>}
          {room.status === 'ready' && room.analysisId && !retryRecording && (analysis?.status === 'ready'
            ? <PracticeReview key={room.analysisId} room={{ ...room, analysisId: room.analysisId }} analysis={analysis}
                onRestart={restart} onArchived={() => archived(room.analysisId!)} />
            : <p role="status" className="card p-6 text-sm">正在读取对照结果…</p>)}
          {['created', 'recording', 'failed', 'expired'].includes(room.status) || retryRecording ?
            <section className="card overflow-hidden">
              <header className="border-b border-[#e8ebe6] px-6 py-4">
                <span className={`seat-badge ${retelling ? 'mint' : 'peach'}`}>{retelling ? '我的复述' : '机器表达者'}</span>
                <h2 ref={retellHeading} tabIndex={retelling ? -1 : undefined} className="mt-2 text-lg font-semibold">
                  {retelling ? '用自己的话复述' : room.materialTitle}
                </h2>
              </header>
              <div className="px-6 pt-4">
                {room.materialId === 'beginner' && !retelling && <p className="rounded-xl bg-[#eef4f0] p-4 text-sm leading-6 text-[#486158]">新手引导 · 只听一句话。记住大意就可以，不用逐字背诵。</p>}
                {room.status === 'expired' && <p className="text-sm text-[#9a4c33]">本次分析已过期，重新录制。</p>}
                {room.status === 'failed' && analysis?.failure && <p className="text-sm text-[#9a4c33]">{failed}</p>}
                {room.status === 'recording' && !currentAttempt.current && <p className="text-sm text-[#5d6963]">上次录音未提交。请重新录制复述。</p>}
              </div>
              {retelling ? <Recorder maxSeconds={room.durationSeconds} onBegin={begin} onSubmit={submit}
                  onRecordingStarted={() => { attemptKey.current = null; }}
                  onDiscard={() => { attemptKey.current = null; }}
                  heading="点击开始复述" submitLabel="上传复述并开始分析"
                  uploadNotice="点击上传后，录音将由服务商转写和分析。" /> :
                <ListenBeforeRetell src={`/practice-audio/${room.materialId}.mp3`} onContinue={() => setRetelling(true)} />}
            </section> : null}
        </div>
        <aside className="space-y-4">
          <section className="card p-5">
            <h2 className="text-sm font-semibold">练习成员</h2>
            <div className="mt-4 flex items-center gap-3 text-sm"><Icon name="spark" size={18} />机器表达者</div>
            <div className="mt-3 flex items-center gap-3 text-sm"><Icon name="mic" size={18} />我 · 复述者</div>
          </section>
          <section className="card p-5">
            <h2 className="text-sm font-semibold">本轮任务</h2>
            <p className="mt-2 text-sm leading-6">{room.materialTitle}</p>
            <p className="mt-2 text-xs text-[#5d6963]">复述上限 {room.durationSeconds} 秒</p>
          </section>
        </aside>
      </div>}
    </div>
  </div>;
}

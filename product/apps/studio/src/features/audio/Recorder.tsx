import { useEffect, useRef, useState } from 'react';
import { captureAudio } from '../../../../web/src/capture.ts';
import { newRequestId } from '../../../../web/src/client.ts';
import { Icon } from '../../Shell.tsx';

type Status = 'idle' | 'starting' | 'recording' | 'paused' | 'finishing' | 'ready' | 'uploading' | 'submitted';
type Capture = Awaited<ReturnType<typeof captureAudio>>;

interface Props {
  maxSeconds: number;
  onBegin?: () => Promise<number | void>;
  onSubmit: (audio: Blob, version: number | undefined, idempotencyKey: string) => Promise<void>;
  onCaptureChange?: (active: boolean) => void;
  onRecordingStarted?: () => void;
  onDiscard?: () => void;
  heading?: string;
  submitLabel?: string;
  uploadNotice?: string;
}

export default function Recorder(props: Props) {
  const { maxSeconds, heading = '开始录音', submitLabel = '确认上传并转写', uploadNotice = '确认上传后才会发送。' } = props;
  const live = useRef(false);
  const capture = useRef<Capture | null>(null);
  const phase = useRef<Status>('idle');
  const clock = useRef({ elapsed: 0, resumed: null as number | null });
  const data = useRef<{ blob: Blob; url: string; key: string } | null>(null);
  const version = useRef<number | undefined>(undefined);
  const [status, setStatus] = useState<Status>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const setPhase = (next: Status) => { phase.current = next; setStatus(next); };
  const recordedMs = () => clock.current.elapsed + (clock.current.resumed === null ? 0 : performance.now() - clock.current.resumed);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      capture.current?.close();
      capture.current = null;
      if (data.current) URL.revokeObjectURL(data.current.url);
      data.current = null;
    };
  }, []);

  useEffect(() => {
    if (status !== 'recording') return;
    const interval = window.setInterval(() => setSeconds(Math.min(maxSeconds, Math.floor(recordedMs() / 1000))), 200);
    const timeout = window.setTimeout(() => void finish(), Math.max(0, maxSeconds * 1000 - recordedMs()));
    return () => { clearInterval(interval); clearTimeout(timeout); };
  }, [status, maxSeconds]);

  async function begin() {
    if (phase.current !== 'idle') return;
    setPhase('starting');
    setError('');
    props.onCaptureChange?.(true);
    let context: AudioContext | null = null;
    let media: MediaStream | undefined;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前浏览器不支持录音，请在系统浏览器中打开训练室。');
      try {
        context = new AudioContext();
        void context.resume().catch(() => undefined);
      } catch { /* Native recording may still be available. */ }
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!live.current) return;
      const next = await captureAudio(media, context);
      if (!live.current) { next.close(); return; }
      capture.current = next;
      if (context?.state === 'suspended') void context.resume().catch(() => undefined);
      const result = await props.onBegin?.();
      if (!live.current) return;
      version.current = typeof result === 'number' ? result : undefined;
      next.start();
      clock.current = { elapsed: 0, resumed: performance.now() };
      setSeconds(0);
      setPhase('recording');
      props.onRecordingStarted?.();
    } catch (cause) {
      capture.current?.close();
      capture.current = null;
      if (live.current) {
        props.onCaptureChange?.(false);
        setError(cause instanceof DOMException ? '无法使用麦克风，请检查浏览器录音权限。' :
          cause instanceof Error ? cause.message : '无法录音，请重试。');
        setPhase('idle');
      }
    } finally {
      if (!capture.current) {
        media?.getTracks().forEach(track => track.stop());
        if (context && context.state !== 'closed') void context.close().catch(() => undefined);
      }
    }
  }

  function toggle() {
    if (phase.current === 'idle') { void begin(); return; }
    if (!capture.current) return;
    if (phase.current === 'recording') {
      capture.current.pause();
      clock.current = { elapsed: recordedMs(), resumed: null };
      setSeconds(Math.min(maxSeconds, Math.floor(clock.current.elapsed / 1000)));
      setPhase('paused');
    } else if (phase.current === 'paused') {
      capture.current.resume();
      clock.current.resumed = performance.now();
      setPhase('recording');
    }
  }

  async function finish() {
    const current = capture.current;
    if (!current || !['recording', 'paused'].includes(phase.current)) return;
    const elapsed = recordedMs();
    clock.current = { elapsed, resumed: null };
    setSeconds(Math.min(maxSeconds, Math.floor(elapsed / 1000)));
    setPhase('finishing');
    try {
      const blob = await current.finish(elapsed);
      if (live.current && capture.current === current) {
        data.current = { blob, url: URL.createObjectURL(blob), key: newRequestId() };
        setPhase('ready');
      }
    } catch (cause) {
      if (live.current) {
        setError(cause instanceof Error ? cause.message : '录音保存失败，请重录。');
        setPhase('idle');
      }
    } finally {
      if (capture.current === current) {
        capture.current = null;
        current.close();
        props.onCaptureChange?.(false);
      }
    }
  }

  function discard() {
    capture.current?.close();
    capture.current = null;
    if (data.current) URL.revokeObjectURL(data.current.url);
    data.current = null;
    setSeconds(0);
    setError('');
    setPhase('idle');
    props.onCaptureChange?.(false);
    props.onDiscard?.();
  }

  async function submit() {
    const recording = data.current;
    if (!recording || phase.current !== 'ready') return;
    setPhase('uploading');
    setError('');
    try {
      await props.onSubmit(recording.blob, version.current, recording.key);
      if (!live.current) return;
      URL.revokeObjectURL(recording.url);
      data.current = null;
      setPhase('submitted');
    } catch (cause) {
      if (!live.current) return;
      setError(cause instanceof TypeError || cause instanceof DOMException ? '网络中断或请求超时，录音仍在，请重试上传。'
        : cause instanceof Error ? cause.message : '上传失败，请重试。');
      setPhase('ready');
    }
  }

  const capturing = status === 'recording' || status === 'paused';
  const action = status === 'recording' ? '暂停录音' : status === 'paused' ? '继续录音' : '开始录音';
  return <section className="flex flex-col items-center gap-4 px-5 py-9 text-center" data-recording-pending={status !== 'idle' && status !== 'submitted' ? 'true' : undefined}>
    <div className={`recorder ${status === 'recording' ? 'recording' : ''}`}>
      <button type="button" aria-label={action} title={action} onClick={toggle} disabled={status !== 'idle' && !capturing}>
        <Icon name={status === 'recording' ? 'pause' : status === 'ready' || status === 'submitted' ? 'check' : 'mic'} size={30} />
      </button>
      {status === 'recording' && <><i /><i /><i /></>}
    </div>
    <h3 className="mt-3 text-xl font-semibold">{status === 'recording' ? '正在录音…' : status === 'paused' ? '录音已暂停' : status === 'ready' ? '录音已保存到本机' : heading}</h3>
    <p className="text-sm text-[#69746f]">最长 {maxSeconds} 秒，可暂停、预听或删除重录。{uploadNotice}</p>
    <p className="text-2xl font-semibold tabular-nums" aria-label={`已录制 ${seconds} 秒`}>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</p>
    {error && <p role="alert" className="text-sm text-[#a3452a]">{error}</p>}
    {status === 'starting' && <p role="status">正在获取录音权限并同步本轮计时…</p>}
    {status === 'finishing' && <p role="status">正在保存这次录音…</p>}
    {status === 'uploading' && <p role="status">正在上传并确认，请稍候…</p>}
    {status === 'submitted' && <p role="status">录音已提交，正在同步训练进度…</p>}
    {capturing && <div className="flex flex-wrap justify-center gap-2">
      <button type="button" className="secondary-button" onClick={toggle}>{action}</button>
      <button type="button" className="primary-button" onClick={() => void finish()}>结束录音</button>
    </div>}
    {(capturing || status === 'ready') && <button type="button" className="text-button" onClick={discard}>删除录音，重新录入</button>}
    {status === 'ready' && <>
      <audio className="max-w-full" controls aria-label="预听本次录音" preload="metadata" src={data.current?.url} />
      <button type="button" className="primary-button" onClick={() => void submit()}>{submitLabel} <Icon name="arrow" size={16} /></button>
    </>}
  </section>;
}

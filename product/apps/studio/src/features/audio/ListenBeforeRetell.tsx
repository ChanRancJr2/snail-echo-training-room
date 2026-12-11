import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../Shell.tsx';
import { AudioPlaybackTime } from './AudioPlaybackTime.tsx';

interface PanelProps {
  children: ReactNode;
  description?: string | undefined;
  onContinue?: (() => void) | undefined;
}

export function ListenBeforeRetellPanel({ children, description = '可以先听录音，也可以直接复述。', onContinue }: PanelProps) {
  return <div className="flex min-h-[350px] flex-col items-center justify-center gap-4 px-5 py-8 text-center">
    <div aria-hidden="true" className="grid h-24 w-24 place-items-center rounded-full bg-[#dfeee8] text-[#286657]">
      <Icon name="headphones" size={31} />
    </div>
    <div>
      <p className="text-xl font-semibold">先听原音</p>
      <p className="mt-2 text-sm leading-6 text-[#5d6963]">{description}</p>
    </div>
    {children}
    {onContinue && <button type="button" className="primary-button" onClick={onContinue}>
      开始复述 <Icon name="arrow" size={15} />
    </button>}
  </div>;
}

interface Props {
  src: string;
  onContinue: () => void;
  label?: string;
  description?: string;
  onReload?: () => void;
}

type Playback = 'idle' | 'loading' | 'playing' | 'paused' | 'ended';

export function ListenBeforeRetell(props: Props) {
  return <SourcePlayback key={props.src} {...props} />;
}

function SourcePlayback({ src, onContinue, label = '素材原音', description, onReload }: Props) {
  const audio = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<Playback>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    const source = audio.current;
    return () => source?.pause();
  }, []);

  async function toggle() {
    const source = audio.current;
    if (!source || !src) return;
    if (!source.paused) { source.pause(); return; }
    setError('');
    setState('loading');
    if (source.error) source.load();
    try { await source.play(); }
    catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      setState('idle');
      setError(`无法播放${label}，请重试。`);
    }
  }

  function continueToRetell() {
    audio.current?.pause();
    onContinue();
  }

  const playLabel = state === 'loading' ? `正在加载${label}…` : state === 'playing' ? `暂停${label}`
    : state === 'paused' ? `继续播放${label}` : state === 'ended' ? `重播${label}` : `播放${label}`;

  return <ListenBeforeRetellPanel description={description} onContinue={continueToRetell}>
    <audio ref={audio} src={src || undefined} preload="none" hidden
      onPlaying={() => setState('playing')}
      onWaiting={event => { if (!event.currentTarget.paused) setState('loading'); }}
      onPause={event => {
        if (event.currentTarget.paused && !event.currentTarget.ended) setState(current => current === 'idle' ? current : 'paused');
      }}
      onEnded={() => setState('ended')}
      onError={() => { setState('idle'); setError(`无法加载${label}，请重试。`); }} />
    {src && <div className="flex flex-wrap items-center justify-center gap-2">
      <button type="button" className="secondary-button" disabled={state === 'loading'} onClick={() => void toggle()}>
        <Icon name={state === 'playing' ? 'pause' : 'play'} size={15} /> {playLabel}
      </button>
      <AudioPlaybackTime audio={audio} />
    </div>}
    {!src && <p role="status" className="text-sm text-[#5d6963]">暂时无法取得{label}。</p>}
    {error && <p role="alert" className="text-sm text-[#9a4c33]">{error}</p>}
    {(error || !src) && onReload && <button type="button" className="secondary-button" onClick={onReload}>重新获取录音</button>}
  </ListenBeforeRetellPanel>;
}

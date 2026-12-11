import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Icon } from '../../Shell.tsx';
import { roomRequest } from '../room/room-api.ts';
import { AudioPlaybackTime } from './AudioPlaybackTime.tsx';

interface Props {
  roundId: string;
  audioId: string;
  audioRef?: Ref<HTMLAudioElement>;
  stopRef?: Ref<() => void>;
  label?: string;
  tracked?: boolean;
  buttonOnly?: boolean;
  blocked?: boolean;
  onHeard?: () => void;
}

export default function RoomAudio({ roundId, audioId, audioRef, stopRef, label = '表达者录音', tracked, buttonOnly, blocked, onHeard }: Props) {
  const local = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<'new' | 'playing' | 'paused' | 'heard'>('new');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const heard = useRef(false);
  const replayLogged = useRef(false);
  const request = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setPending(false);
    local.current?.pause();
  }, []);
  useImperativeHandle(stopRef, () => stop, [stop]);

  useEffect(() => {
    const media = local.current;
    return () => { request.current?.abort(); media?.pause(); };
  }, []);
  useEffect(() => {
    if (blocked) stop();
  }, [blocked, stop]);

  async function toggle() {
    const media = local.current;
    if (!media || blocked || request.current) return;
    if (!media.paused) { media.pause(); return; }
    setError('');
    if (state === 'paused' && media.hasAttribute('src') && !media.error) {
      try { await media.play(); }
      catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        media.removeAttribute('src');
        setState('new');
        setError('暂时无法播放，请重新点击播放。');
      }
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      const result = await roomRequest<{ url: string }>(`/api/rounds/${roundId}/audio/${audioId}/access`, undefined, controller.signal);
      if (controller.signal.aborted) return;
      if (heard.current && tracked && !replayLogged.current) {
        await roomRequest(`/api/rounds/${roundId}/listening-aid`, { kind: 'replay' }, controller.signal);
        replayLogged.current = true;
      }
      if (controller.signal.aborted) return;
      media.src = result.url;
      try { await media.play(); }
      catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof DOMException && cause.name === 'NotAllowedError') {
          setState('paused');
          setError('请再点击「继续播放」。');
        } else {
          setState('new');
          setError('暂时无法播放，请重新点击播放。');
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法播放，请重试。');
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  return <div className="flex flex-wrap items-center gap-2" data-recording-label={label}>
    <button type="button" className="secondary-button" disabled={pending || blocked} onClick={() => void toggle()}>
      <Icon name={state === 'playing' ? 'pause' : 'play'} size={15} />
      {pending ? '正在加载录音…' : state === 'playing' ? '暂停播放' : state === 'paused' ? '继续播放' : state === 'heard' ? '已听过 · 再听一次' : `播放${label}`}
    </button>
    <audio ref={node => {
      local.current = node;
      if (typeof audioRef === 'function') audioRef(node);
      else if (audioRef) audioRef.current = node;
    }} hidden={tracked || buttonOnly || blocked} controls={!tracked && !buttonOnly && !blocked} preload="none" aria-label={label}
      onPlay={() => blocked ? local.current?.pause() : setState('playing')}
      onPause={() => { if (!local.current?.ended) setState(state => state === 'playing' ? 'paused' : state); }}
      onEnded={() => { heard.current = true; setState('heard'); onHeard?.(); }}
      onError={() => { setState('new'); setError('暂时无法播放，请重新点击播放。'); }} />
    {(tracked || buttonOnly) && <AudioPlaybackTime audio={local} />}
    {error && <p role="alert" className="w-full text-sm text-[#a3452a]">{error}</p>}
  </div>;
}

import { useEffect, useState, type RefObject } from 'react';

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function AudioPlaybackTime({ audio }: { audio: RefObject<HTMLAudioElement | null> }) {
  const [time, setTime] = useState('');

  useEffect(() => {
    const media = audio.current;
    if (!media) return;
    const events = ['durationchange', 'timeupdate', 'emptied', 'error'];
    const update = () => {
      setTime(Number.isFinite(media.duration) && !media.error
        ? `${formatTime(Math.floor(media.currentTime))} / ${formatTime(Math.floor(media.duration))}`
        : '');
    };
    update();
    for (const event of events) media.addEventListener(event, update);
    return () => { for (const event of events) media.removeEventListener(event, update); };
  }, [audio]);

  return time && <span className="text-xs tabular-nums text-[#5d6963]">
    <span className="sr-only">播放进度 </span>{time}
  </span>;
}

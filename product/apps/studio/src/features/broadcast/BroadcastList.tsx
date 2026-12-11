import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../Shell.tsx';
import { listBroadcasts, joinBroadcast, type Broadcast } from './broadcast-api.ts';

export default function BroadcastList({ onJoin }: { onJoin: (id: string) => void }) {
  const [items, setItems] = useState<Broadcast[]>([]);
  const [joining, setJoining] = useState<string | null>(null);
  const [joinError, setJoinError] = useState('');
  const [listError, setListError] = useState(false);
  const [revision, setRevision] = useState(0);
  const joinRequest = useRef<AbortController | null>(null);

  useEffect(() => () => joinRequest.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const result = await listBroadcasts(controller.signal);
        if (!controller.signal.aborted) {
          setItems(result.items);
          setListError(false);
        }
      } catch {
        if (!controller.signal.aborted) setListError(true);
      } finally {
        loading = false;
      }
    }
    function refresh() { if (!document.hidden) void load(); }
    void load();
    const timer = window.setInterval(refresh, 10_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [revision]);

  async function join(id: string) {
    if (joinRequest.current) return;
    const controller = new AbortController();
    joinRequest.current = controller;
    setJoining(id);
    setJoinError('');
    try {
      const result = await joinBroadcast(id, controller.signal);
      if (!controller.signal.aborted) onJoin(result.id);
    } catch {
      if (!controller.signal.aborted) {
        setJoinError('暂时无法参加这条广播，请重试。');
        setRevision(value => value + 1);
      }
    } finally {
      joinRequest.current = null;
      if (!controller.signal.aborted) setJoining(null);
    }
  }

  if (!items.length && !listError && !joinError) return null;

  return <section className="mb-3" aria-label="公开广播">
    {listError && <p className="mb-3 text-sm text-red-800" role="alert">暂时无法读取广播。{' '}
      <button type="button" className="text-button min-h-8" onClick={() => setRevision(value => value + 1)}>重试</button>
    </p>}
    {joinError && <p className="mb-3 text-sm text-red-800" role="alert">{joinError}</p>}
    {items.length > 0 && <ul className="card divide-y divide-[#e9ebe7] overflow-hidden">
      {items.map(item => <li key={item.id} className="flex items-center gap-3 px-4 py-4 sm:px-5">
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#edf4f0] text-[#286657]">
          <Icon name="headphones" size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-medium">{item.title}</p>
          <p className="mt-1 text-xs text-[#65706b]">公开广播 · {item.durationSeconds} 秒</p>
        </div>
        <button type="button" className="secondary-button shrink-0" disabled={joining !== null} onClick={() => void join(item.id)}>
          {joining === item.id ? '正在进入…' : '参与复述'}
        </button>
      </li>)}
    </ul>}
  </section>;
}

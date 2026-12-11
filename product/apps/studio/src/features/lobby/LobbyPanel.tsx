import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../Shell.tsx';
import { request, ApiError, type Visibility } from '../../training-api.ts';
import BroadcastList from '../broadcast/BroadcastList.tsx';

type Scope = 'public' | 'mine';
interface Room {
  id: string;
  title: string;
  mode: 'sync' | 'async' | 'solo' | 'teen' | 'practice';
  visibility: Visibility;
  duration: number;
  status: string;
  stage: string | null;
  role: string | null;
}
interface LobbyPage { items: Room[]; nextCursor: string | null }
const labels = {
  sync: '双人练习 · 立即开始', async: '双人练习 · 稍后开始',
  solo: '双座位自练', teen: '双座位自练', practice: '机器练习',
};
const query = (scope: Scope, cursor?: string) =>
  '/api/studio/lobby?' + new URLSearchParams({ scope, ...(cursor ? { cursor } : {}) }).toString();

function progress(room: Room) {
  if (room.stage === 'ASYNC_PENDING') return '等待接收留言';
  if (room.status === 'WAITING') return '等待开始';
  if (room.status === 'FAILED') return '可重新练习';
  return '训练中';
}

export function LobbyPanel({ account, initialScope, onLogin, onCreate, onOpen, onBroadcast }: {
  account?: string;
  initialScope: Scope;
  onLogin: () => void;
  onCreate: () => void;
  onOpen: (id: string, machine: boolean) => void;
  onBroadcast: (id: string) => void;
}) {
  const [scope, setScope] = useState(initialScope);
  const [refresh, setRefresh] = useState(0);
  const [pages, setPages] = useState<{ scope: Scope; list: LobbyPage } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const alive = useRef(false);
  const paged = useRef(false);
  const page = pages?.scope === scope ? pages.list : null;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (!account) return;
    let controller: AbortController | undefined;
    function load() {
      controller?.abort();
      const requestController = new AbortController();
      controller = requestController;
      void request<LobbyPage>(query(scope), requestController.signal).then(list => {
        if (!requestController.signal.aborted) {
          setPages({ scope, list });
          setError(current => current === '广场暂时无法读取。' ? '' : current);
        }
      }).catch(() => {
        if (!requestController.signal.aborted) setError('广场暂时无法读取。');
      });
    }
    load();
    const timer = window.setInterval(() => {
      if (!document.hidden && !paged.current) load();
    }, 10000);
    function visible() { if (!document.hidden && !paged.current) load(); }
    document.addEventListener('visibilitychange', visible);
    return () => {
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [account, scope, refresh]);

  async function join(room: Room) {
    if (busy) return;
    setBusy(room.id);
    setError('');
    try {
      await request('/api/rooms/' + encodeURIComponent(room.id) + '/join-public', undefined, {});
      if (alive.current) onOpen(room.id, false);
    } catch (cause) {
      if (!alive.current) return;
      setError(cause instanceof ApiError && [404, 409].includes(cause.status)
        ? '该房间当前无法加入，列表已刷新。' : '暂时无法加入，请重试。');
      paged.current = false;
      setRefresh(value => value + 1);
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  async function more() {
    if (!page?.nextCursor || busy) return;
    setBusy('more');
    paged.current = true;
    try {
      const list = await request<LobbyPage>(query(scope, page.nextCursor));
      if (alive.current) setPages({ scope, list: { items: [...page.items, ...list.items], nextCursor: list.nextCursor } });
    } catch {
      if (alive.current) setError('暂时无法加载更多房间，请重试。');
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  return <section className="mt-8" aria-labelledby="lobby-title">
    <div className="section-head">
      <div><h2 id="lobby-title" className="scroll-mt-20" tabIndex={-1}>广场</h2><p>加入搭档的训练，或继续自己的练习。</p></div>
      {account && <button type="button" className="text-button" onClick={onCreate}><Icon name="plus" size={16} />新建房间</button>}
    </div>
    {!account ? <div className="card p-5"><button type="button" className="secondary-button" onClick={onLogin}>登录查看广场</button></div>
      : <>
        <div className="segmented two mb-3 w-48" aria-label="广场范围" role="group">
          {([['public', '可加入'], ['mine', '我的房间']] as const).map(([value, label]) => <button key={value}
            type="button" aria-pressed={scope === value} className={scope === value ? 'selected' : ''}
            disabled={Boolean(busy)} onClick={() => { if (value !== scope) { setScope(value); paged.current = false; setError(''); } }}>
            {label}
          </button>)}
        </div>
        {error && <p className="mb-3 text-sm text-red-800" role="alert">{error}{' '}
          <button type="button" className="text-button" onClick={() => { setError(''); paged.current = false; setRefresh(value => value + 1); }}>重试</button>
        </p>}
        {scope === 'public' && <BroadcastList key={account} onJoin={onBroadcast} />}
        <div className="card overflow-hidden">
          {page?.items.length ? <ul className="divide-y divide-[#e9ebe7]">
            {page.items.map(room => <li key={room.id} data-room-id={room.id} className="flex items-center gap-3 px-4 py-4 sm:px-5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#edf4f0] text-[#286657]">
                <Icon name={room.mode === 'practice' ? 'spark' : room.mode === 'solo' || room.mode === 'teen' ? 'rotate' : 'users'} size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium">{room.title}</p>
                <p className="mt-1 text-xs text-[#65706b]">
                  {scope === 'mine' ? labels[room.mode] + ' · ' + progress(room) : '复述者空位'} · {room.duration} 秒
                </p>
              </div>
              <button type="button" className="secondary-button shrink-0" disabled={Boolean(busy)}
                onClick={() => scope === 'public' ? void join(room) : onOpen(room.id, room.mode === 'practice')}>
                {busy === room.id ? '正在加入…' : scope === 'public' ? '加入' : '打开'}
              </button>
            </li>)}
          </ul> : <p className="px-5 py-4 text-sm text-[#65706b]" role="status">
            {page ? scope === 'public' ? '暂时没有可加入的房间。' : '你还没有进行中的房间。' : '正在读取房间…'}
          </p>}
        </div>
        {page?.nextCursor && <button className="text-button mt-3" type="button" disabled={Boolean(busy)} onClick={() => void more()}>
          {busy === 'more' ? '正在加载…' : '加载更多'}
        </button>}
      </>}
  </section>;
}

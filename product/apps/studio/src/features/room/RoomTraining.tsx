import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isSameDevice, type Role, type Stage } from '../../../../../packages/core/src/round.ts';
import { trackListenerEngagement } from '../../../../web/src/listener-engagement.ts';
import { Icon } from '../../Shell.tsx';
import type { CreatedRoom } from '../../training-api.ts';
import Recorder from '../audio/Recorder.tsx';
import RoomAudio from '../audio/RoomAudio.tsx';
import { ListenBeforeRetellPanel } from '../audio/ListenBeforeRetell.tsx';
import RoomPoints, { KeywordHints } from './RoomPoints.tsx';
import RoomReview from './RoomReview.tsx';
import { roleNames, RoomError, roomRequest, submitRoomAudio, type Room, type Seat } from './room-api.ts';
import { roomStep, roomSteps } from './room-stage.ts';
import './room.css';

interface Props {
  roomId: string | null;
  inviteToken?: string;
  initialInvite?: string;
  onJoined: (id: string) => void;
  onExit: () => void;
  onUnavailable: (message: string, status: number) => void;
  onRecreate?: (settings: { mode: 'sync' | 'async' | 'solo'; topic: string; durationSeconds: number; retellStyle: 'auditory' | 'keywords'; visibility: 'public' | 'private' }) => void;
}

const waitingForExpression = '正在等待表达者录音并确认重点。';
const reportStages: Stage[] = ['SPEAKER_LABELING', 'MUTUAL_CONFIRM', 'LISTENER_CLARIFICATION', 'ADVICE', 'ARCHIVED'];
const modeNames = { sync: '双人同步', async: '留言练习', solo: '单人练习', teen: '亲子训练' };
const missingRoom = (cause: unknown) => cause instanceof RoomError && [401, 403, 404, 410].includes(cause.status);

export default function RoomTraining(props: Props) {
  const { roomId, inviteToken, initialInvite } = props;
  const callbacks = useRef(props);
  callbacks.current = props;
  const [room, setRoom] = useState<Room | null>(null);
  const snapshot = useRef<Room | null>(null);
  const pending = useRef(false);
  const live = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [invite, setInvite] = useState(initialInvite ?? '');
  const [inviteRole, setInviteRole] = useState<Seat | 'observer'>('listener');
  const [inviteMinutes, setInviteMinutes] = useState<number | null>(null);
  const [inviteOnce, setInviteOnce] = useState(true);
  const [invitePassword, setInvitePassword] = useState('');
  const [requiresPassword, setRequiresPassword] = useState(false);
  const [joinPassword, setJoinPassword] = useState('');
  const passwordForJoin = useRef('');
  const [copied, setCopied] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [focus, setFocus] = useState('');
  const [taskRound, setTaskRound] = useState<string | null>(null);
  const [handedOff, setHandedOff] = useState<string | null>(null);
  const [retellRound, setRetellRound] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const stopOriginal = useRef<(() => void) | null>(null);
  const tracker = useRef<ReturnType<typeof trackListenerEngagement> | null>(null);
  const leaveDialog = useRef<HTMLDialogElement>(null);

  function apply(incoming: Room, entering = false) {
    const current = snapshot.current;
    if (!live.current || (!entering && (!current || incoming.id !== current.id || incoming.version < current.version ||
      (incoming.version === current.version && (incoming.roundId !== current.roundId || (incoming.roundVersion ?? 0) < (current.roundVersion ?? 0)))))) return;
    snapshot.current = incoming;
    setRoom(incoming);
  }

  async function refresh(id: string, signal?: AbortSignal, entering = false) {
    const data = await roomRequest<Room>(`/api/rooms/${encodeURIComponent(id)}`, undefined, signal);
    if (!signal?.aborted) {
      apply(data, entering);
      if (live.current) setReconnecting(false);
    }
  }

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let loaded = false;
    async function load() {
      try {
        if (roomId) {
          await refresh(roomId, controller.signal, !loaded);
          if (controller.signal.aborted) return;
          loaded = true;
          setError(current => current === '训练服务暂时不可用，请重试。' ? '' : current);
        } else if (inviteToken) {
          const password = passwordForJoin.current;
          const joined = await roomRequest<Room>('/api/rooms/join', {
            token: inviteToken, ...(password ? { password } : {}),
          }, controller.signal);
          if (controller.signal.aborted) return;
          apply(joined, true);
          callbacks.current.onJoined(joined.id);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof RoomError && cause.code === 'INVITATION_PASSWORD') setRequiresPassword(true);
        const status = cause instanceof RoomError ? cause.status : 0;
        if (roomId && missingRoom(cause)) {
          callbacks.current.onUnavailable(cause instanceof Error ? cause.message : '训练室已关闭或会话已失效。', status);
          return;
        }
        if (loaded) setReconnecting(true);
        else setError(cause instanceof Error && cause instanceof RoomError ? cause.message : '训练服务暂时不可用，请重试。');
      }
      if (roomId && loaded && !controller.signal.aborted) timer = window.setTimeout(load, 2000);
    }
    setError('');
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [roomId, inviteToken, retry]);

  useEffect(() => {
    if (room?.mode === 'sync' && room.stage === 'LISTENER_RETELL' && room.you.role === 'listener' && room.roundId) {
      const current = trackListenerEngagement(room.roundId);
      tracker.current = current;
      current.attach(player.current);
      return () => { current.close(); tracker.current = null; };
    }
  }, [room?.mode, room?.stage, room?.you.role, room?.roundId]);

  useEffect(() => {
    if (room?.stage === 'LISTENER_CLARIFICATION' || room?.stage === 'MUTUAL_CONFIRM') heading.current?.focus();
  }, [room?.stage]);

  useEffect(() => {
    if (retellRound) heading.current?.focus({ preventScroll: true });
  }, [retellRound]);

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (cause) {
      if (!live.current) return;
      setError(cause instanceof RoomError ? cause.message : '网络暂时中断，请重试。');
      if (cause instanceof RoomError && cause.status === 409 && snapshot.current) {
        await refresh(snapshot.current.id).catch(() => undefined);
      }
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }

  function action(path: string, body: object = {}, after?: () => void) {
    if (!room) return;
    void run(async () => {
      apply(await roomRequest<Room>(`/api/rooms/${room.id}/${path}`, body));
      after?.();
    });
  }

  const newAsyncExpression = room?.mode === 'async' && room.you.owner && room.you.role === 'speaker'
    && room.status === 'WAITING' && !room.roundId ? room.id : null;
  useEffect(() => {
    if (newAsyncExpression) action('start');
  }, [newAsyncExpression]);

  async function beginRecording(kind: Seat) {
    const current = snapshot.current;
    if (!current?.roundId || !current.roundVersion) throw new Error('轮次状态尚未恢复。');
    const first = kind === 'speaker' && current.stage === 'TASK';
    try {
      const result = await roomRequest<{ version: number; stage: Stage; deadlineAt: string }>(
        `/api/rounds/${current.roundId}/${first ? 'task' : 'restart-recording'}`, {
          expectedVersion: current.roundVersion, ...(first ? { focus: focus.trim() } : { kind }),
        });
      const latest = snapshot.current;
      if (latest?.roundId === current.roundId && latest.id === current.id) {
        apply({ ...latest, roundVersion: result.version, stage: result.stage, deadlineAt: result.deadlineAt });
      }
      return result.version;
    } catch (cause) {
      void refresh(current.id).catch(() => { if (live.current) setReconnecting(true); });
      throw cause;
    }
  }

  async function upload(kind: Seat, id: string, blob: Blob, version: number | undefined, key: string) {
    if (version === undefined || !room) throw new Error('轮次状态尚未恢复。');
    try { await submitRoomAudio(id, kind, blob, version, key); }
    catch (cause) {
      if (cause instanceof RoomError && cause.status === 409) void refresh(room.id).catch(() => undefined);
      throw cause;
    }
    await refresh(room.id).catch(() => { if (live.current) setReconnecting(true); });
  }

  const exitToLobby = () => callbacks.current.onExit();

  if (!room) return <div className="training-bg min-h-[calc(100vh-64px)] p-6 sm:p-8">
    <div className="mx-auto max-w-6xl"><button className="text-button mb-6" onClick={exitToLobby}>离开训练室</button>
      <section className="card p-6">
        {error ? <><p role="alert" className="mb-3 text-[#a3452a]">{error}</p>
          {requiresPassword && inviteToken ? <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            passwordForJoin.current = joinPassword;
            setRetry(value => value + 1);
          }}>
            <label className="field-label">邀请密码<input type="password" autoComplete="off" className="room-input mt-1" required maxLength={72}
              value={joinPassword} onChange={event => setJoinPassword(event.target.value)} /></label>
            <button className="primary-button" type="submit">加入训练室</button>
          </form> : <button className="secondary-button" onClick={() => setRetry(value => value + 1)}>重新连接{inviteToken ? '邀请' : '训练室'}</button>}
        </>
          : <p role="status">正在打开训练室…</p>}
      </section>
    </div>
  </div>;

  const sameDevice = isSameDevice(room.mode);
  const asyncMode = room.mode === 'async';
  const broadcasting = room.broadcast === true;
  const role = room.reportRole ?? (sameDevice ? room.activeSeat : null) ?? room.you.role;
  const waiting = room.status === 'WAITING' && room.stage !== 'ARCHIVED';
  const orphaned = waiting && room.mode === 'sync' && room.you.owner && room.you.role === 'listener' && !room.members.some(member => member.role === 'speaker');
  const canInvite = !sameDevice && !broadcasting && room.you.owner && !orphaned && (waiting ||
    (asyncMode && ['TASK', 'SPEAKER_RECORDING', 'KEYPOINT_CONFIRM', 'ASYNC_PENDING'].includes(room.stage ?? '') && !room.members.some(member => member.role === 'listener')));
  const step = roomStep(room.stage, asyncMode || taskRound === room.roundId && taskRound !== null, waiting);
  const currentRound = room.roundId;
  const currentVersion = room.roundVersion;
  const regularInvitation = asyncMode ? 'listener' : inviteRole;
  const shareUrl = invite ? `${location.origin}${location.pathname}#invite=${encodeURIComponent(invite)}` : '';
  const cancelled = room.stage === 'CANCELLED' && (room.terminalReason === 'COMPARISON_FAILED'
    ? '本轮对照未能完成，请重新开始。' : '本轮已超时，请重新开始。');

  function makeInvite() {
    if (!room) return;
    void run(async () => {
      const result = await roomRequest<{ token: string }>(`/api/rooms/${room.id}/invitations`, {
        role: regularInvitation, minutes: inviteMinutes ?? (asyncMode ? 0 : 60), maxUses: inviteOnce ? 1 : 10,
        ...(invitePassword ? { password: invitePassword } : {}),
      });
      setInvite(result.token);
      setCopied(false);
    });
  }

  function leave(recreate = false) {
    if (!room) return;
    const settings = {mode: room.mode === 'teen' ? 'solo' as const : room.mode, topic: room.topic,
      durationSeconds: room.durationSeconds, retellStyle: room.retellStyle, visibility: room.visibility};
    void run(async () => {
      await roomRequest(`/api/rooms/${room.id}/leave`, {});
      if (recreate && callbacks.current.onRecreate) callbacks.current.onRecreate(settings);
      else callbacks.current.onExit();
    });
  }

  function start() {
    if (!room) return;
    void run(async () => {
      if (sameDevice && !room.you.ready) await roomRequest(`/api/rooms/${room.id}/ready`, { ready: true });
      apply(await roomRequest<Room>(`/api/rooms/${room.id}/start`, {}));
      setFocus('');
    });
  }

  async function publish() {
    if (!room) return;
    await roomRequest(`/api/studio/broadcasts/${room.id}/publish`, {});
    await refresh(room.id);
  }

  function replayBroadcast() {
    if (!room?.broadcastPublished || !room.you.owner) return;
    void run(async () => {
      const created = await roomRequest<CreatedRoom>(`/api/rooms/${room.id}/replay-publication`, {});
      callbacks.current.onJoined(created.state.id);
    });
  }

  let title: string = roomSteps[step] ?? '本轮训练';
  let content: ReactNode;
  if (waiting && asyncMode && room.you.role === 'speaker') {
    title = '录制表达留言';
    content = <div className="space-y-4 p-6">
      {cancelled && <p role="status">{cancelled}</p>}
      {busy || (!error && newAsyncExpression) ? <p role="status">正在打开录音页…</p>
        : <button className="primary-button" onClick={start}>{error ? '重试打开录音页' : '录制新留言'}</button>}
    </div>;
  } else if (waiting) {
    title = orphaned ? '搭档已离开' : sameDevice ? '准备开始本轮' : '准备好，慢慢开始';
    const canStart = sameDevice || asyncMode || (room.you.ready && room.members.some(member => member.role === 'listener' && member.ready));
    content = <div className="space-y-4 p-6">
      {cancelled && <p role="status">{cancelled}</p>}
      <p className="text-sm text-[#69746f]">{orphaned ? '关闭当前房间后，可沿用本轮设置创建新房间。' : sameDevice
        ? '座位 A 先表达。确认重点后，把设备交给座位 B。' : asyncMode
          ? waitingForExpression
          : '表达者和复述者都准备好后，由表达者开始本轮。'}</p>
      {orphaned && <button className="primary-button" disabled={busy} onClick={() => leaveDialog.current?.showModal()}>关闭并重新创建</button>}
      {!orphaned && !sameDevice && !asyncMode && role !== 'observer' && <button className="secondary-button" disabled={busy} onClick={() => action('ready', { ready: !room.you.ready })}>{room.you.ready ? '取消准备' : '准备好了'}</button>}
      {!orphaned && room.you.role === 'speaker' && <button className="primary-button" disabled={busy || !canStart} onClick={start}>开始本轮 <Icon name="arrow" size={15} /></button>}
    </div>;
  } else if (currentRound && currentVersion !== null) {
    if (room.stage === 'TASK' && !asyncMode && taskRound !== currentRound) {
      title = '定一个小任务';
      content = room.you.role === 'speaker' ? <form className="space-y-4 p-6" onSubmit={event => { event.preventDefault(); setTaskRound(currentRound); }}>
        {room.previousPractice && <p>上轮采纳的建议 · 完整复述 {room.previousPractice.complete}/{room.previousPractice.total}</p>}
        <label className="field-label">预标本轮重点（可选）<input className="room-input mt-2" maxLength={80} value={focus} onChange={event => setFocus(event.target.value)} /></label>
        <button className="primary-button" type="submit">开始表达录音 <Icon name="arrow" size={15} /></button>
      </form> : <p className="p-6" role="status">{waitingForExpression}</p>;
    } else if (room.stage === 'TASK' || room.stage === 'SPEAKER_RECORDING') {
      title = '请说出你想表达的';
      content = room.you.role === 'speaker' ? <Recorder key={`${currentRound}:speaker`} maxSeconds={room.durationSeconds} heading="点击开始表达"
        onBegin={() => beginRecording('speaker')} onSubmit={(blob, version, key) => upload('speaker', currentRound, blob, version, key)} />
        : <p className="p-6" role="status">{waitingForExpression}</p>;
    } else if (room.stage === 'KEYPOINT_CONFIRM') {
      title = '确认文字与重点';
      content = room.you.role === 'speaker' ? <RoomPoints key={currentRound} roundId={currentRound} version={currentVersion} asyncMode={asyncMode} sameDevice={sameDevice}
        onPublish={broadcasting ? publish : undefined} onChanged={() => refresh(room.id)} /> : <p className="p-6" role="status">{waitingForExpression}</p>;
    } else if (room.stage === 'ASYNC_PENDING') {
      title = broadcasting ? room.broadcastPublished ? '留言已发布' : '发布留言'
        : role === 'listener' ? '收到一条练习留言' : '等待搭档复述';
      if (broadcasting) {
        content = <div className="space-y-4 p-6">
          {room.broadcastPublished ? <><p>这条留言已在广场开放练习。</p>
            <div className="flex flex-wrap gap-3">
              {room.you.owner && <button className="primary-button" disabled={busy} onClick={replayBroadcast}>再来一轮 <Icon name="rotate" size={15} /></button>}
              <button className="secondary-button" onClick={exitToLobby}>返回广场</button>
            </div></>
            : <button className="primary-button" disabled={busy} onClick={() => void run(publish)}>发布到广场</button>}
        </div>;
      } else {
        content = <div className="space-y-4 p-6">{role === 'listener'
          ? <><p>打开后可以听表达录音并录下你的复述。</p><button className="primary-button" disabled={busy} onClick={() => void run(async () => {
            await roomRequest(`/api/rounds/${currentRound}/open-message`, { expectedVersion: currentVersion });
            await refresh(room.id);
          })}>打开留言</button></>
          : <p role="status">留言已送达训练室，等待复述者打开。</p>}</div>;
      }
    } else if (room.stage === 'LISTENER_RETELL') {
      title = retellRound === currentRound ? '用自己的话复述' : '听表达录音';
      if (sameDevice && handedOff !== currentRound) {
        title = '交棒到座位 B';
        content = <div className="space-y-4 p-6"><p>请把设备交给复述者。</p>
          <button className="primary-button" onClick={() => setHandedOff(currentRound)}>{room.teen?.role === 'listener' ? `确认交棒给 ${room.teen.nickname}` : '确认交棒'}</button></div>;
      } else if (role === 'speaker') {
        content = <p className="p-6" role="status">等待复述者提交录音。</p>;
      } else {
        content = <>{role === 'listener' && retellRound === currentRound
          ? <Recorder key={`${currentRound}:listener`} maxSeconds={room.durationSeconds}
            heading="现在，用自己的话复述" onBegin={() => beginRecording('listener')} onSubmit={(blob, version, key) => upload('listener', currentRound, blob, version, key)}
            onRecordingStarted={() => tracker.current?.record()} />
          : <ListenBeforeRetellPanel description={role === 'observer' ? '可收听表达录音。' : undefined} onContinue={role === 'listener' ? () => {
            stopOriginal.current?.();
            setRetellRound(currentRound);
          } : undefined}>
            {room.retellStyle === 'keywords' && <KeywordHints key={currentRound} roundId={currentRound} observer={role === 'observer'} />}
            {room.speakerAudioId ? <RoomAudio key={room.speakerAudioId} roundId={currentRound} audioId={room.speakerAudioId}
              audioRef={node => { player.current = node; tracker.current?.attach(node); }} stopRef={stopOriginal}
              tracked={role === 'listener'} buttonOnly={role === 'observer'} /> : <p role="status">暂时无法取得表达录音。</p>}
          </ListenBeforeRetellPanel>}
          {retellRound === currentRound && room.retellStyle === 'keywords' && <div className="flex flex-wrap justify-center gap-3 px-5 pb-5">
            <KeywordHints key={currentRound} roundId={currentRound} observer={role === 'observer'} />
          </div>}
        </>;
      }
    } else if (room.stage === 'COMPARING') {
      title = '正在生成对照';
      content = <p className="p-6" role="status">正在转写复述录音并生成逐条对照，请稍候。</p>;
    } else if (room.stage && reportStages.includes(room.stage)) {
      title = room.stage === 'ARCHIVED' ? '训练复盘' : room.stage === 'ADVICE' ? '本轮建议'
        : room.stage === 'LISTENER_CLARIFICATION' ? '复述者自评与澄清' : '原文与复述对照';
      content = <>
        {room.stage === 'ARCHIVED' && role === 'observer' ? <p className="p-6">本轮已结束。</p>
          : <RoomReview key={currentRound} roundId={currentRound} stage={room.stage} version={currentVersion} role={role} sameDevice={sameDevice} onChanged={() => refresh(room.id)} />}
        {room.stage === 'ADVICE' && room.you.role === 'speaker' && <div className="px-6 pb-6"><button className="primary-button" disabled={busy} onClick={() => action('next-round', { roundId: currentRound, expectedVersion: currentVersion })}>归档本轮并查看报告 <Icon name="arrow" size={15} /></button></div>}
        {room.stage === 'ARCHIVED' && <div className="flex flex-wrap gap-3 px-6 pb-6">
          {role !== 'observer' && <button className="primary-button" disabled={busy} onClick={() => action('replay', {
            roundId: currentRound, expectedVersion: currentVersion,
          }, () => {
            setFocus('');
            setTaskRound(null);
            setHandedOff(null);
            setRetellRound(null);
            setInvite('');
            setSharing(false);
          })}>再来一轮 <Icon name="rotate" size={15} /></button>}
          <button className="secondary-button" onClick={exitToLobby}>返回广场</button></div>}
      </>;
    }
  }

  return <div className="training-bg min-h-[calc(100vh-64px)] px-4 py-7 sm:px-8">
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs shadow-sm"><i className="h-2 w-2 rounded-full bg-[#4d9b83]" />{modeNames[room.mode]} · {room.visibility === 'public' ? '公开房间' : '私密房间'}</p>
        {!orphaned && !room.broadcastPublished && <button className="text-button" onClick={() => leaveDialog.current?.showModal()}>{room.you.owner ? '关闭训练室' : '离开训练室'}</button>}
      </div>
      <ol aria-label="本轮训练进度" className="mx-auto mt-7 flex max-w-3xl items-center">
        {roomSteps.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined} className={`flex items-center last:flex-none ${index < roomSteps.length - 1 ? 'flex-1' : ''}`}>
          <div className="flex flex-col items-center gap-2"><span className={`grid h-7 w-7 place-items-center rounded-full text-[11px] ${index < step ? 'bg-[#175f51] text-white' : index === step ? 'bg-white text-[#175f51] ring-2 ring-[#175f51] ring-offset-2' : 'bg-[#dfe5df] text-[#69746f]'}`}>
            {index < step ? <Icon name="check" size={13} /> : index + 1}</span><small className={`whitespace-nowrap ${index === step ? 'font-medium text-[#175f51]' : 'text-[#69746f]'}`}>{label}</small></div>
          {index < roomSteps.length - 1 && <i aria-hidden="true" className={`mb-5 h-px flex-1 ${index < step ? 'bg-[#175f51]' : 'bg-[#d9dfd9]'}`} />}
        </li>)}
      </ol>
      {error && <p className="mt-4 rounded-xl bg-[#fae8dc] p-3 text-[#a3452a]" role="alert">{error}</p>}
      {reconnecting && <p className="mt-4 rounded-xl bg-white p-3 text-sm" role="status">网络暂时中断，正在恢复训练室状态…</p>}
      <div className="mt-8 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="card min-h-[510px] min-w-0 overflow-hidden">
          <header className="border-b border-[#e8ebe6] px-6 py-4">
            <span className={`seat-badge ${role === 'speaker' ? 'peach' : 'mint'}`}>{sameDevice ? `座位 ${role === 'listener' ? 'B' : 'A'} · ` : ''}{roleNames[role]}</span>
            <h1 tabIndex={-1} ref={heading} className="mt-2 text-lg font-semibold">{title}</h1>
          </header>
          {content ?? <p className="p-6" role="status">正在恢复本轮训练状态…</p>}
        </section>
        <aside className="space-y-4">
          <section className="card divide-y divide-[#e8ebe6] px-5">
            {(['speaker', 'listener', 'observer'] as const).filter(seat => broadcasting ? seat === 'speaker'
              : seat !== 'observer' || room.members.some(member => member.role === 'observer')).map((seat: Role) => {
              const member = room.members.find(item => item.role === seat);
              const nick = sameDevice ? (room.teen ? (room.teen.role === seat ? room.teen.nickname : '家长') : '你自己') : member?.nickname;
              return <div className="flex items-center gap-3 py-4" key={seat}>
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${seat === 'speaker' ? 'bg-[#f3d7c3] text-[#824c2e]' : 'bg-[#cfe4de] text-[#2a675a]'}`}>{nick?.slice(0, 1) || <Icon name="users" size={16} />}</span>
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{nick ?? roleNames[seat]}</p>
                  <p className="text-xs text-[#69746f]">{sameDevice ? `座位 ${seat === 'speaker' ? 'A' : 'B'} · ` : ''}{roleNames[seat]}{member?.id === room.you.memberId ? ' · 你' : ''}</p></div>
                {!sameDevice && <span className="text-xs text-[#69746f]">{!member ? '待加入' : waiting && seat !== 'observer' ? member.ready ? '已准备' : '未准备' : '已加入'}</span>}
              </div>;
            })}
          </section>
          <section className="card p-5"><p className="eyebrow">本轮任务</p><h2 className="mt-3 text-sm font-semibold">{room.topic}</h2>
            <p className="mt-4 flex items-center gap-2 text-xs text-[#69746f]"><Icon name="clock" size={15} />每人 {room.durationSeconds} 秒</p>
            <p className="mt-3 flex items-center gap-2 text-xs text-[#69746f]"><Icon name="headphones" size={15} />{room.retellStyle === 'keywords' ? '关键词辅助' : '纯听觉复述'}</p>
            {!!focus.trim() && room.you.role === 'speaker' && <p className="mt-3 flex items-center gap-2 break-all text-xs text-[#69746f]"><Icon name="target" size={15} />{focus}</p>}
          </section>
          {!sameDevice && !broadcasting && room.you.owner && <section className="card space-y-3 p-5">
            <h2 className="text-sm font-semibold">房间设置</h2>
            {!asyncMode && <label className="field-label">房间可见性<select className="room-input mt-2" value={room.visibility} disabled={busy}
              onChange={event => action('visibility', { visibility: event.target.value, expectedVersion: room.version })}>
              <option value="public">公开房间</option><option value="private">私密房间</option></select></label>}
            {canInvite && <><button className="secondary-button" onClick={() => setSharing(value => !value)} aria-expanded={sharing}>邀请搭档</button>
              {sharing && <div className="space-y-3">
                {!asyncMode && <label className="field-label">邀请角色<select className="room-input mt-1" value={inviteRole} onChange={event => {
                  setInviteRole(event.target.value as Seat | 'observer'); setInvite(''); setCopied(false);
                }}><option value="listener">复述者</option><option value="observer">观察者</option></select></label>}
                <label className="field-label">有效期<select className="room-input mt-1" value={inviteMinutes ?? (asyncMode ? 0 : 60)} onChange={event => setInviteMinutes(Number(event.target.value))}>
                  {asyncMode && <option value={0}>永久有效</option>}<option value={60}>1 小时</option><option value={1440}>24 小时</option><option value={10080}>7 天</option></select></label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inviteOnce} onChange={event => setInviteOnce(event.target.checked)} />仅可使用一次</label>
                <label className="field-label">邀请密码（可选）<input type="password" autoComplete="new-password" maxLength={72}
                  className="room-input mt-1" value={invitePassword} onChange={event => setInvitePassword(event.target.value)} /></label>
                <button className="secondary-button" disabled={busy || Boolean(invitePassword && (invitePassword.length < 6 || new TextEncoder().encode(invitePassword).length > 72))}
                  onClick={makeInvite}>生成{roleNames[regularInvitation]}邀请</button>
                {shareUrl && <><label className="field-label">邀请链接<input className="room-input mt-1" readOnly value={shareUrl} onFocus={event => event.target.select()} /></label>
                  <button className="secondary-button" onClick={() => void navigator.clipboard?.writeText(shareUrl).then(() => setCopied(true), () => setCopied(false))}>{copied ? '链接已复制' : '复制链接'}</button></>}
              </div>}
            </>}
          </section>}
        </aside>
      </div>
      <dialog ref={leaveDialog} className="room-dialog">
        <h2 className="text-lg font-semibold">{orphaned ? '关闭并重新创建' : room.you.owner ? '关闭训练室？' : '离开训练室？'}</h2>
        <p className="mt-3 text-sm text-[#69746f]">关闭或离开后，可能无法从历史访问本房间的归档。需要保留访问权限时，可以回广场。</p>
        <div className="mt-5 flex flex-wrap gap-2"><button className="secondary-button" onClick={() => leaveDialog.current?.close()}>取消</button>
          <button className="primary-button" disabled={busy} onClick={() => { leaveDialog.current?.close(); leave(orphaned); }}>确认{room.you.owner ? '关闭' : '离开'}</button></div>
      </dialog>
    </div>
  </div>;
}

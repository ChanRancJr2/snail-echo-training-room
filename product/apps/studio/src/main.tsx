import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell } from './Shell.tsx';
import { TrainingMethods } from './ReferencePages.tsx';
import { CommunicationLearning, PhraseLibrary } from './StudioLibrary.tsx';
import { StudioHome } from './StudioHome.tsx';
import { StudioRecords } from './StudioRecords.tsx';
import { getActivity, type Activity, type TrainingRecord } from './studio-data.ts';
import { CreateTraining, type RecreateSettings } from './CreateTraining.tsx';
import { LobbyPanel } from './features/lobby/LobbyPanel.tsx';
import { readStudioRoute, type Page } from './contracts.ts';
import { ApiError, restoreSession, signIn, signOut, type CreatedRoom, type Session } from './training-api.ts';
import { createPracticeRoom } from './features/practice/practice-api.ts';
import { newRequestId } from './training-api.ts';
import './style.css';

const RoomTraining = lazy(() => import('./features/room/RoomTraining.tsx'));
const MaterialPractice = lazy(() => import('./features/practice/MaterialPractice.tsx'));
const BroadcastPractice = lazy(() => import('./features/broadcast/BroadcastPractice.tsx'));
const RoomReport = lazy(() => import('./features/review/RoomReport.tsx'));
const PracticeReportById = lazy(() => import('./features/practice/MaterialPractice.tsx').then(module => ({
  default: module.PracticeReportById,
})));
const recentKey = 'echo-studio-recent-room';
const readRoute = () => readStudioRoute(new URL(location.href));

function hasPendingRecording(area: HTMLDivElement | null) {
  return Boolean(area?.querySelector('[data-recording-pending="true"]'));
}

function mayDiscardRecording(area: HTMLDivElement | null) {
  return !hasPendingRecording(area) || window.confirm('离开后未提交的录音将丢失。确定离开吗？');
}

function Studio() {
  const [route, setRoute] = useState(readRoute);
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [sessionCheck, setSessionCheck] = useState(0);
  const [authError, setAuthError] = useState('');
  const [roomNotice, setRoomNotice] = useState('');
  const [recentId, setRecentId] = useState(() => sessionStorage.getItem(recentKey));
  const [activity, setActivity] = useState<Activity | null>(null);
  const [activityError, setActivityError] = useState('');
  const [activityRefresh, setActivityRefresh] = useState(0);
  const [loginRequested, setLoginRequested] = useState(false);
  const [initialTopic, setInitialTopic] = useState('家庭日常');
  const [preset, setPreset] = useState<RecreateSettings | null>(null);
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  const [guideRequested, setGuideRequested] = useState(false);
  const [guideBusy, setGuideBusy] = useState(false);
  const [guideError, setGuideError] = useState('');
  const guideKey = useRef<string | null>(null);
  const guidePending = useRef(false);
  const workflowArea = useRef<HTMLDivElement>(null);
  const currentUrl = useRef(location.href);
  const pending = useRef(false);

  useEffect(() => {
    if (session && guideRequested) {
      setGuideRequested(false);
      void startGuide();
    }
  }, [session, guideRequested]);

  useEffect(() => {
    const controller = new AbortController();
    void restoreSession(controller.signal).then(value => {
      if (!controller.signal.aborted && value.named) setSession(value);
    }).catch(cause => {
      if (!controller.signal.aborted && (!(cause instanceof ApiError) || cause.status !== 401)) {
        setAuthError('暂时无法检查登录状态，请重试。');
      }
    }).finally(() => { if (!controller.signal.aborted) setRestoring(false); });
    return () => controller.abort();
  }, [sessionCheck]);

  useEffect(() => {
    const update = () => {
      if (currentUrl.current === location.href) return;
      if (!mayDiscardRecording(workflowArea.current)) {
        history.pushState(null, '', currentUrl.current);
        return;
      }
      currentUrl.current = location.href;
      setRoute(readRoute());
      setCreated(null);
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasPendingRecording(workflowArea.current)) return;
      event.preventDefault();
      event.returnValue = true;
    };
    addEventListener('popstate', update);
    addEventListener('hashchange', update);
    addEventListener('beforeunload', beforeUnload);
    return () => {
      removeEventListener('popstate', update);
      removeEventListener('hashchange', update);
      removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    void getActivity(controller.signal).then(result => {
      if (!controller.signal.aborted) { setActivity(result); setActivityError(''); }
    }).catch(cause => {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 401) { setSession(null); setActivity(null); }
      else setActivityError('训练记录暂时无法读取。');
    });
    return () => controller.abort();
  }, [route, session, activityRefresh]);

  const activeRooms = activity?.active ?? [];
  const recentRoom = activeRooms.find(room => room.id === recentId) ?? activeRooms[0];
  const records = activity?.recent ?? [];
  const requestedRecord = new URLSearchParams(location.search).get('record');
  const machineRecord = new URLSearchParams(location.search).get('source') === 'practice';
  const selectedRecord = requestedRecord ? records.find(record => record.id === requestedRecord) : records[0];

  useEffect(() => {
    if (route.page !== 'home' || location.hash !== '#lobby-title') return;
    const lobbyTitle = document.getElementById('lobby-title');
    lobbyTitle?.focus({ preventScroll: true });
    lobbyTitle?.scrollIntoView({ block: 'start' });
  }, [route]);

  function remember(id: string) {
    sessionStorage.setItem(recentKey, id);
    setRecentId(id);
  }

  function go(page: Page, room?: string, practice = false, record?: string, lobby = false, attemptId?: string) {
    if (!mayDiscardRecording(workflowArea.current)) return;
    const url = new URL(location.pathname, location.href);
    const roomId = practice ? undefined : page === 'feedback' ? room ?? recentRoom?.id : room;
    if (roomId) url.searchParams.set('room', roomId);
    if (page !== 'home' && (page !== 'training' || !roomId)) url.searchParams.set('page', page);
    if (record) {
      url.searchParams.set('record', record);
      if (practice) url.searchParams.set('source', 'practice');
    } else if (practice) url.searchParams.set('practice', room ?? '1');
    if (attemptId) url.searchParams.set('broadcast', attemptId);
    if (lobby) url.hash = 'lobby-title';
    history.pushState(null, '', url);
    currentUrl.current = location.href;
    setRoomNotice('');
    setCreated(null);
    setLoginRequested(false);
    setGuideRequested(false);
    setRoute(readRoute());
    window.scrollTo(0, 0);
  }

  function createFrom(topic: string) {
    setPreset(null);
    setInitialTopic(topic.trim().slice(0, 80) || '家庭日常');
    go('create');
  }

  async function startGuide() {
    if (!session) { setGuideRequested(true); promptLogin(); return; }
    if (guidePending.current) return;
    guidePending.current = true;
    guideKey.current ??= newRequestId();
    setGuideBusy(true);
    setGuideError('');
    try {
      const room = await createPracticeRoom('beginner', 30, guideKey.current);
      guideKey.current = null;
      go('training', room.id, true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setSession(null);
        setGuideRequested(true);
        promptLogin();
      } else setGuideError(cause instanceof Error ? cause.message : '暂时无法开始训练，请重试。');
    } finally { guidePending.current = false; setGuideBusy(false); }
  }

  function promptLogin() {
    setLoginRequested(true);
    window.scrollTo(0, 0);
  }

  function openRecord(record: TrainingRecord) {
    go('report', undefined, record.mode === 'practice', record.id);
  }

  function onCreated(result: CreatedRoom) {
    go('training', result.state.id);
    remember(result.state.id);
    setCreated(result);
  }

  function onJoined(id: string) {
    const url = new URL(location.pathname, location.href);
    url.searchParams.set('room', id);
    history.replaceState(null, '', url);
    currentUrl.current = location.href;
    setRoute(readRoute());
    remember(id);
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const nickname = String(new FormData(event.currentTarget).get('nickname') ?? '').trim();
    if (!nickname) { setAuthError('请输入昵称。'); return; }
    pending.current = true;
    setRestoring(true);
    setAuthError('');
    try {
      const current = await signIn(nickname);
      setActivity(null);
      setSession(current);
      setLoginRequested(false);
    }
    catch (cause) { setAuthError(cause instanceof ApiError ? cause.message : '暂时无法登录，请重试。'); }
    finally { pending.current = false; setRestoring(false); }
  }

  async function logout() {
    if (pending.current || !mayDiscardRecording(workflowArea.current)) return;
    if (!window.confirm('退出后，本次昵称会话将失效。确定退出吗？')) return;
    pending.current = true;
    try {
      await signOut();
      setSession(null);
      setActivity(null);
      setRecentId(null);
      sessionStorage.removeItem(recentKey);
    } catch { setAuthError('暂时无法退出，请重试。'); }
    finally { pending.current = false; }
  }

  const training = route.page === 'training' || route.page === 'feedback';
  const needsSession = loginRequested || ['create', 'training', 'feedback', 'history', 'report'].includes(route.page);
  const hasTraining = Boolean(route.roomId || route.invite || route.practice || route.broadcastAttemptId);
  const invitation = route.invite ? new URLSearchParams(location.hash.slice(1)).get('invite') : null;
  const returnToLobby = () => go('home', undefined, false, undefined, true);
  const lobby = <LobbyPanel key={session?.id ?? 'guest'} {...(session ? { account: session.id } : {})}
    initialScope={new URLSearchParams(location.search).get('lobby') === 'mine' ? 'mine' : 'public'}
    onLogin={promptLogin} onCreate={() => createFrom('家庭日常')}
    onBroadcast={id => go('training', undefined, false, undefined, false, id)}
    onOpen={(id, machine) => go('training', id, machine)} />;
  return <AppShell page={route.page} setPage={go} nickname={session?.nickname}
    onAccount={session ? () => void logout() : promptLogin}>
    {needsSession && !session && <section className="narrow-wrap pb-28">
      <form className="card space-y-4 p-6" aria-labelledby="login-title" onSubmit={login}>
        <h1 id="login-title" className="page-title">昵称登录</h1>
        <label className="field-label">昵称<input className="studio-field" name="nickname" type="text" autoComplete="nickname" maxLength={20} required /></label>
        <button className="primary-button" type="submit" disabled={restoring}>{restoring ? '正在检查会话…' : '登录并继续'}</button>
        {authError && <button className="text-button" type="button" onClick={() => { setAuthError(''); setRestoring(true); setSessionCheck(value => value + 1); }}>重新检查会话</button>}
      </form>
    </section>}
    {route.page === 'home' && <StudioHome nickname={session?.nickname} activity={session ? activity : null}
      onStartGuide={() => void startGuide()} guideBusy={guideBusy || restoring} guideError={guideError}
      onHistory={() => go('history')} onReport={openRecord}>{lobby}</StudioHome>}
    {authError && <p className="narrow-wrap text-sm text-red-800" role="alert">{authError}</p>}
    {session && activityError && <p className="narrow-wrap text-sm text-red-800" role="alert">{activityError} <button className="text-button" onClick={() => setActivityRefresh(value => value + 1)}>重试</button></p>}
    {session && route.page === 'create' && <CreateTraining initialTopic={initialTopic} preset={preset} onCreated={onCreated}
      onPractice={id => go('training', id, true)} onBack={() => go('home')} onSessionExpired={() => setSession(null)} />}
    {session && training && !hasTraining && <div className="page-wrap">{lobby}</div>}
    {session && training && hasTraining && <div ref={workflowArea}>
      {roomNotice && <p className="narrow-wrap text-red-800" role="alert">{roomNotice}</p>}
      <Suspense fallback={<p role="status">正在打开训练…</p>}>
        {route.broadcastAttemptId
          ? <BroadcastPractice key={route.broadcastAttemptId} id={route.broadcastAttemptId} onExit={returnToLobby} onReplay={id => go('training', undefined, false, undefined, false, id)} />
          : route.practice
          ? <MaterialPractice key={route.practiceRoomId ?? 'practice'} roomId={route.practiceRoomId} onExit={returnToLobby}
              onReplay={id => go('training', id, true)}
              onArchived={() => setActivityRefresh(value => value + 1)} />
          : <RoomTraining key={route.roomId ?? invitation ?? 'room'} roomId={route.roomId}
            {...(invitation ? { inviteToken: invitation } : {})}
            {...(created?.state.id === route.roomId && created?.inviteToken ? { initialInvite: created.inviteToken } : {})}
            onJoined={onJoined} onExit={returnToLobby} onRecreate={settings => { setPreset(settings); go('create'); }}
            onUnavailable={(message, status) => {
              setActivityRefresh(value => value + 1);
              setRoomNotice(message);
              if (status === 401) setSession(null);
            }} />}
      </Suspense>
    </div>}
    {route.page === 'phrases' && <PhraseLibrary key={session?.id ?? 'guest'} signedIn={Boolean(session)} onLogin={promptLogin} onCreate={createFrom} />}
    {route.page === 'learning' && <CommunicationLearning key={session?.id ?? 'guest'} signedIn={Boolean(session)} onLogin={promptLogin} onCreate={createFrom} />}
    {route.page === 'methods' && <TrainingMethods setPage={go} />}
    {session && route.page === 'history' && <StudioRecords records={records} onReport={openRecord} />}
    {session && route.page === 'report' && <section className="narrow-wrap space-y-5 pb-28">
      <div className="flex items-center justify-between gap-3"><h1 className="page-title">复盘报告</h1><button className="secondary-button" onClick={() => go('history')}>返回历史记录</button></div>
      {(requestedRecord && machineRecord || selectedRecord?.mode === 'practice') ? <Suspense fallback={<p role="status">正在读取本轮报告…</p>}>
        <PracticeReportById key={requestedRecord ?? selectedRecord!.id} analysisId={requestedRecord ?? selectedRecord!.id} onExit={returnToLobby} onReplay={id => go('training', id, true)} />
      </Suspense> : requestedRecord || selectedRecord ? <Suspense fallback={<p role="status">正在读取本轮报告…</p>}>
          <RoomReport key={requestedRecord ?? selectedRecord!.id} id={requestedRecord ?? selectedRecord!.id}
            records={records} onHome={returnToLobby} onCreate={() => createFrom('家庭日常')} onTraining={id => go('training', id)}
            {...(selectedRecord ? { role: selectedRecord.role, version: selectedRecord.version,
              sameDevice: ['solo', 'teen'].includes(selectedRecord.mode) } : {})} />
        </Suspense> : <p className="card p-6">{activity ? '暂无可查看的报告。' : '正在读取训练记录…'}</p>}
    </section>}
  </AppShell>;
}

createRoot(document.getElementById('root')!).render(<Studio />);

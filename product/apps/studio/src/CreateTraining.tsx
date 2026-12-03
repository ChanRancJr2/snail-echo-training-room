import { useEffect, useRef, useState, type FormEvent } from 'react';
import materials from '../../web/src/practice-materials.json';
import { createIntent, type RoomChoice, type StartChoice } from './contracts.ts';
import { ApiError, createRoom, newRequestId, request, type CreatedRoom, type Visibility } from './training-api.ts';
import { Icon, type IconName } from './Shell.tsx';

const modes: readonly [RoomChoice, string, IconName, string][] = [
  ['pair', '双人练习', 'users', '可以同步开始，也可以先留言稍后练'],
  ['sameDevice', '双座位自练', 'rotate', '一个人切换两个座位完成练习'],
  ['material', '机器练习', 'spark', '听素材，录下自己的复述'],
];
const durations = [[30, '30 秒'], [60, '1 分钟'], [120, '2 分钟'], [300, '5 分钟']] as const;
export interface RecreateSettings {
  mode: 'sync' | 'async' | 'solo';
  topic: string;
  durationSeconds: number;
  retellStyle: 'auditory' | 'keywords';
  visibility: Visibility;
}

export function CreateTraining({ initialTopic, preset, onCreated, onPractice, onBack, onSessionExpired }: {
  initialTopic: string;
  preset?: RecreateSettings | null;
  onCreated: (room: CreatedRoom) => void;
  onPractice: (id: string) => void;
  onBack: () => void;
  onSessionExpired: () => void;
}) {
  const [choice, setChoice] = useState<RoomChoice>(preset?.mode === 'solo' ? 'sameDevice' : 'pair');
  const [start, setStart] = useState<StartChoice>(preset?.mode === 'async' ? 'later' : 'now');
  const [topic, setTopic] = useState(preset?.topic ?? initialTopic);
  const [durationSeconds, setDuration] = useState(preset?.durationSeconds ?? 120);
  const [retellStyle, setStyle] = useState<'auditory' | 'keywords'>(preset?.retellStyle ?? 'auditory');
  const [privacy, setPrivacy] = useState<Visibility>(preset?.visibility ?? 'public');
  const [materialId, setMaterial] = useState(materials[0]!.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<{ fields: string; key: string } | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const mode = createIntent(choice, start);
  const visibility = choice === 'pair' ? privacy : 'private';
  const selectedMode = modes.find(([value]) => value === choice)!;
  const steps = ['选择练法', '设置任务', '隐私设置'];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const name = topic.trim();
    if (mode !== 'practice' && !name) { setError('请输入练习主题。'); return; }
    const settings = { mode, topic: name, durationSeconds, retellStyle, visibility };
    const fields = JSON.stringify(mode === 'practice' ? { mode, materialId, durationSeconds } : settings);
    if (attempt.current?.fields !== fields) attempt.current = { fields, key: newRequestId() };
    const createKey = attempt.current.key;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      if (mode === 'practice') {
        const room = await request<{ id: string }>('/api/studio/practice-rooms', undefined, { createKey, materialId, durationSeconds });
        if (mounted.current) onPractice(room.id);
        return;
      }
      const room = await createRoom({ ...settings, mode, createKey });
      if (mounted.current) onCreated(room);
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof ApiError && cause.status === 401) onSessionExpired();
      else setError(cause instanceof ApiError ? cause.message : '网络暂时中断，可用相同设置重试。');
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function choose(value: RoomChoice) {
    setChoice(value);
    setError('');
  }

  return <form className="narrow-wrap pb-28" aria-labelledby="create-title" onSubmit={submit}>
    <button type="button" className="back-link" onClick={onBack}>← 返回首页</button>
    <p className="eyebrow mt-5">创建训练室</p>
    <h1 id="create-title" className="page-title mt-2">准备好，开始认真听见</h1>
    <div className="mt-8 flex items-center gap-2" aria-hidden="true">
      {steps.map((title, index) => <div key={title} className="flex flex-1 items-center gap-2">
        <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${index ? 'bg-[#e7ebe6] text-[#65706b]' : 'bg-[#175f51] text-white'}`}>{index + 1}</span>
        <span className="hidden text-xs text-[#65706b] sm:block">{title}</span>
        {index < 2 && <i className="h-px flex-1 bg-[#dfe3de]" />}
      </div>)}
    </div>
    <section className="form-section mt-8" aria-labelledby="method-title">
      <span className="step-number" aria-hidden="true">01</span>
      <div className="min-w-0 flex-1">
        <h2 id="method-title">这次想怎么练？</h2>
        <fieldset className="mt-5 grid gap-3 sm:grid-cols-2" aria-labelledby="method-title" disabled={busy}>
          {modes.map(([value, title, icon, description]) => <label key={value} className={`choice-card cursor-pointer focus-within:outline-2 focus-within:outline-[#175f51] ${choice === value ? 'choice-active' : ''}`}>
            <input className="sr-only" type="radio" name="mode" value={value} checked={choice === value} onChange={() => choose(value)} />
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eef2ee]"><Icon name={icon} size={18} /></span>
            <span><b>{title}</b><small>{description}</small></span>
            {choice === value && <span className="ml-auto grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#176052] text-white"><Icon name="check" size={12} /></span>}
          </label>)}
        </fieldset>
        {choice === 'pair' && <fieldset className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#e3e7e2] pt-4" disabled={busy}>
          <span id="start-style" className="text-xs font-semibold text-[#65716b]">开始方式</span>
          <div className="segmented two w-44" role="group" aria-labelledby="start-style">
            <button type="button" className={start === 'now' ? 'selected' : ''} aria-pressed={start === 'now'} onClick={() => setStart('now')}>立即开始</button>
            <button type="button" className={start === 'later' ? 'selected' : ''} aria-pressed={start === 'later'} onClick={() => setStart('later')}>稍后开始</button>
          </div>
          <span className="text-xs text-[#65706b]">{start === 'now' ? '双方准备后开始' : '先留言，对方稍后复述'}</span>
        </fieldset>}
      </div>
    </section>
    <section className="form-section" aria-labelledby="task-title">
      <span className="step-number" aria-hidden="true">02</span>
      <fieldset className="min-w-0 flex-1" aria-labelledby="task-title" disabled={busy}>
        <h2 id="task-title">{mode === 'practice' ? '选择练习素材' : '定一个小任务'}</h2>
        {mode === 'practice' ? <label className="field-label mt-5">练习素材
          <select className="studio-field" value={materialId} onChange={event => setMaterial(event.target.value)}>
            {materials.map(material => <option key={material.id} value={material.id}>{material.title}</option>)}
          </select>
        </label> : <label className="field-label mt-5">场景主题
          <input className="studio-field" name="topic" required maxLength={80} value={topic} onChange={event => setTopic(event.target.value)} />
        </label>}
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <span id="duration-label" className="field-label">{mode === 'practice' ? '复述时长' : '发言时长'}</span>
            <div className="segmented" aria-labelledby="duration-label" role="group">
              {durations.map(([seconds, label]) => <button type="button" key={seconds} className={seconds === durationSeconds ? 'selected' : ''}
                aria-pressed={seconds === durationSeconds} onClick={() => setDuration(seconds)}>{label}</button>)}
            </div>
          </div>
          {mode !== 'practice' && <label className="field-label">复述方式
            <select className="studio-field" name="retellStyle" value={retellStyle} onChange={event => setStyle(event.target.value === 'keywords' ? 'keywords' : 'auditory')}>
              <option value="auditory">纯听觉复述</option><option value="keywords">关键词辅助</option>
            </select>
          </label>}
        </div>
      </fieldset>
    </section>
    <section className="form-section" aria-labelledby="privacy-title">
      <span className="step-number" aria-hidden="true">03</span>
      <fieldset className="min-w-0 flex-1" disabled={busy} aria-labelledby="privacy-title">
        <h2 id="privacy-title">隐私设置</h2>
        {choice !== 'pair' ? <p className="mt-2">私人练习仅在你的「我的房间」中显示。</p> : <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {(['private', 'public'] as const).map(value => <label key={value} className={`choice-card cursor-pointer focus-within:outline-2 focus-within:outline-[#175f51] ${visibility === value ? 'choice-active' : ''}`}>
            <input className="sr-only" type="radio" name="visibility" checked={visibility === value} onChange={() => setPrivacy(value)} />
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#e4eee9] text-[#176052]"><Icon name={value === 'private' ? 'lock' : 'eye'} size={18} /></span>
            <span><b>{value === 'private' ? '私密房间' : '公开房间'}</b>
              <small>{value === 'private' ? '仅持邀请链接的人可加入' : '广场里的人可直接加入复述者席位，入室后可查看训练主题'}</small></span>
          </label>)}
        </div>}
      </fieldset>
    </section>
    {error && <p className="mt-4 text-sm text-red-800" role="alert">{error}</p>}
    <div className="raise-above-nav sticky bottom-5 z-10 mt-6 flex flex-col items-center justify-between gap-4 rounded-2xl border border-[#dfe4de] bg-white/95 p-4 shadow-[0_12px_40px_rgba(38,49,45,.12)] backdrop-blur sm:flex-row">
      <p className="flex flex-wrap items-center gap-2 text-xs text-[#65706b]"><Icon name={selectedMode[2]} size={16} />
        {selectedMode[1]} · {durations.find(([seconds]) => seconds === durationSeconds)?.[1]} · {visibility === 'private' ? '私密房间' : '公开房间'}
      </p>
      <button type="submit" className="primary-button w-full justify-center sm:w-auto" disabled={busy}>
        {busy ? '正在创建…' : mode === 'practice' ? '创建机器练习' : mode === 'async' ? '创建留言训练' : mode === 'sync' ? '创建并等待搭档' : '创建双座位训练'}
        <Icon name="arrow" size={17} />
      </button>
    </div>
  </form>;
}

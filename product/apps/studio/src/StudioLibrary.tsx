import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Icon } from './Shell.tsx';
import { completeLesson, getLearning, getPhrases, savePhrase, type Learning, type Phrase } from './studio-data.ts';

const moods = ['平静', '焦虑', '难过', '认真', '关心', '疲惫'];
const tones = ['bg-[#f7e5da] text-[#9d5a34]', 'bg-[#e2eee9] text-[#286657]', 'bg-[#e7ebef] text-[#506b7a]'];

export function PhraseLibrary({ signedIn, onLogin, onCreate }: {
  signedIn: boolean;
  onLogin: () => void;
  onCreate: (topic: string) => void;
}) {
  const [privateOnly, setPrivateOnly] = useState(false);
  const [mood, setMood] = useState('全部');
  const [phrases, setPhrases] = useState<Phrase[] | null>(null);
  const [form, setForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (privateOnly && !signedIn) return;
    const controller = new AbortController();
    void getPhrases(privateOnly, controller.signal).then(loaded => {
      if (!controller.signal.aborted) setPhrases(loaded);
    }).catch(() => { if (!controller.signal.aborted) setError('语句库暂时无法读取。'); });
    return () => controller.abort();
  }, [privateOnly, signedIn, revision]);

  function selectTab(next: boolean) {
    if (next === privateOnly) return;
    setPhrases(null);
    setError('');
    setPrivateOnly(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    const text = String(data.get('text') ?? '').trim();
    if (!text) { setError('请输入想收藏的语句。'); return; }
    setError('');
    setSaving(true);
    try {
      await savePhrase({ text, category: '我的收藏', mood: String(data.get('mood')) });
      setForm(false);
      setMood('全部');
      selectTab(true);
      setRevision(value => value + 1);
    } catch { setError('暂时无法保存语句，请重试。'); }
    finally { setSaving(false); }
  }

  const visible = phrases?.filter(phrase => mood === '全部' || phrase.mood === mood) ?? [];
  return <div className="page-wrap max-w-[1180px] pb-28">
    <div className="flex flex-wrap items-end justify-between gap-5">
      <div><p className="eyebrow">工具箱 · 语句库</p><h1 className="page-title mt-2">有些话，可以说得更容易被听见</h1><p className="mt-2 text-sm text-[#7d8782]">不是标准答案，而是帮你在情绪里找到一个温和的开头。</p></div>
      <button className="primary-button" onClick={() => signedIn ? setForm(true) : onLogin()}><Icon name="plus" size={16} />收藏我的语句</button>
    </div>
    {form && signedIn && <form className="card mt-5 space-y-4 p-5" onSubmit={save}>
      <label className="field-label">语句<textarea name="text" required maxLength={300} rows={3} className="studio-field" /></label>
      <label className="field-label">情绪<select name="mood" className="studio-field">{moods.map(item => <option key={item}>{item}</option>)}</select></label>
      <div className="flex gap-3"><button className="primary-button" disabled={saving}>保存到私人语句</button><button type="button" className="secondary-button" onClick={() => setForm(false)}>取消</button></div>
    </form>}
    <div className="mt-8 flex flex-col justify-between gap-4 border-b border-[#dfe4de] sm:flex-row sm:items-end">
      <div className="flex gap-7">{[false, true].map(item => <button key={String(item)} onClick={() => selectTab(item)} aria-pressed={privateOnly === item} className={`border-b-2 pb-3 text-sm font-medium ${privateOnly === item ? 'border-[#176052] text-[#176052]' : 'border-transparent text-[#65706b]'}`}>
        {item ? '私人语句' : '公开语句'}{item && <span className="ml-2 rounded-full bg-[#e8ece8] px-2 py-0.5 text-[9px]">仅自己可见</span>}
      </button>)}</div>
      <div className="mb-2 flex flex-wrap gap-1.5">{['全部', ...moods].map(item => <button key={item} onClick={() => setMood(item)} aria-pressed={mood === item} className={`rounded-full px-3 py-1.5 text-[10px] ${mood === item ? 'bg-[#2c6d5e] text-white' : 'bg-[#ecefeb] text-[#59655e]'}`}>{item}</button>)}</div>
    </div>
    {privateOnly && <div className="mt-5 flex gap-3 rounded-2xl bg-[#e7f0eb] p-4 text-[#45645a]"><Icon name="lock" size={18} /><p className="text-xs leading-5"><b>你的私人语句库</b><br />这里的内容只在当前昵称会话下可见。</p></div>}
    {error && <p className="mt-4 text-sm text-red-800" role="alert">{error} <button className="text-button" onClick={() => { setError(''); setRevision(value => value + 1); }}>重试</button></p>}
    {privateOnly && !signedIn
      ? <button className="secondary-button mt-5" onClick={onLogin}>登录查看私人语句</button>
      : <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{visible.map((phrase, index) => <article key={phrase.id} className="phrase-card">
        <span className={`rounded-full px-2.5 py-1 text-[10px] ${tones[index % tones.length]}`}>{phrase.category}</span>
        <p className="mt-5 min-h-[84px] text-[14px] leading-7 text-[#3e4944]">“{phrase.text}”</p>
        <div className="mt-5 flex items-center justify-between border-t border-[#e8ebe7] pt-4"><small className="text-[#65706b]">{phrase.hint}</small><button onClick={() => onCreate(phrase.text)} className="text-button">带入训练 <Icon name="arrow" size={14} /></button></div>
      </article>)}</div>}
    {phrases && !visible.length && <div className="py-20 text-center text-sm text-[#65706b]">这个情绪下还没有保存的语句</div>}
  </div>;
}

export function CommunicationLearning({ signedIn, onLogin, onCreate }: {
  signedIn: boolean;
  onLogin: () => void;
  onCreate: (topic: string) => void;
}) {
  const [data, setData] = useState<Learning | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void getLearning(controller.signal).then(loaded => {
      if (!controller.signal.aborted) setData(loaded);
    }).catch(() => { if (!controller.signal.aborted) setError('学习路径暂时无法读取。'); });
    return () => controller.abort();
  }, [signedIn, revision]);
  const completed = new Set(signedIn ? data?.completed.map(item => item.id) : []);
  const count = data?.lessons.length ?? 0;
  const next = data?.lessons.find(lesson => !completed.has(lesson.id)) ?? data?.lessons[0];
  const lesson = data?.lessons.find(item => item.id === selected);
  const progress = count ? Math.round(completed.size / count * 100) : 0;
  async function markDone(id: string) {
    if (!signedIn) { onLogin(); return; }
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await completeLesson(id);
      setRevision(value => value + 1);
    } catch { setError('进度未保存，请重试。'); }
    finally { setBusy(false); }
  }
  return <div className="page-wrap max-w-[1180px] pb-28">
    <p className="eyebrow">工具箱 · 沟通方法学习</p><h1 className="page-title mt-2">每天五分钟，把理解练成习惯</h1>
    <p className="mt-2 text-sm text-[#7d8782]">短知识、真实例子和一个小练习，学完马上用起来。</p>
    <section className="learning-hero mt-8">
      <div className="relative z-10 max-w-lg">
        <span className="inline-flex rounded-full bg-white/70 px-3 py-1 text-[10px] font-medium text-[#326b5d]">{next ? `今日推荐 · 第 ${Number(next.id)} 课` : '今日推荐'}</span>
        <h2 className="mt-5 text-2xl font-semibold leading-tight">复述不是重复，<br />而是确认你真正听到了什么</h2>
        <p className="mt-4 text-sm leading-6 text-[#5e716a]">学会区分“事实、感受和需求”，避免把自己的推测放进对方的话里。</p>
        <div className="mt-6 flex items-center gap-4"><button className="primary-button" disabled={!next} onClick={() => next && setSelected(next.id)}>开始学习 <Icon name="play" size={15} /></button><span className="text-xs text-[#65706b]">约 5 分钟</span></div>
      </div><div className="learning-rings"><span /><span /><span /></div>
    </section>
    {error && <p className="mt-4 text-sm text-red-800" role="alert">{error} <button className="text-button" onClick={() => { setError(''); setRevision(value => value + 1); }}>重试</button></p>}
    <div className="mt-8 grid gap-5 lg:grid-cols-[1fr_320px]">
      <section><div className="section-head"><div><h2>学习路径</h2><p>从听见，到确认，再到清楚表达</p></div><span className="text-xs text-[#668077]">已完成 {completed.size} / {count}</span></div>
        <div className="space-y-3">{data?.lessons.map(item => <button key={item.id} aria-expanded={item.id === selected} onClick={() => setSelected(item.id)} className={`lesson-row ${item.id === selected ? 'lesson-current' : ''}`}>
          <span className="text-xs font-semibold text-[#65706b]">{item.id}</span><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#e1eee8] text-[#276657]"><Icon name={completed.has(item.id) ? 'check' : 'play'} size={16} /></span>
          <span className="min-w-0 flex-1 text-left"><b className="block text-sm">{item.title}</b><small className="mt-1 block truncate text-[#65706b]">{item.description}</small></span>
          <span className="text-[10px] text-[#65706b]">{completed.has(item.id) ? '已完成' : '开始学习'}</span><Icon name="chevron" size={15} />
        </button>)}</div>
        {lesson && <article className="card mt-4 p-5"><h3 className="font-semibold">{lesson.title}</h3><p className="my-3 text-sm leading-6">{lesson.exercise}</p>
          <button className="primary-button" disabled={busy || completed.has(lesson.id)} onClick={() => void markDone(lesson.id)}>{completed.has(lesson.id) ? '已完成' : '完成本课'}</button>
        </article>}
      </section>
      <aside className="space-y-5">
        <div className="card p-6"><p className="eyebrow">我的学习</p><div className="mt-5 flex items-center gap-5"><div className="donut" style={{ '--studio-progress': `${progress}%` } as CSSProperties}><span>{progress}%</span></div><div><b className="text-lg">已完成 {completed.size} 课</b><p className="mt-1 text-xs text-[#65706b]">学完一课，练习一次。</p></div></div><progress aria-label="学习进度" className="mt-5 w-full accent-[#377d6c]" max={Math.max(1, count)} value={completed.size} /></div>
        <div className="rounded-2xl bg-[#f5e7dc] p-5"><Icon name="spark" size={20} className="text-[#a45e38]" /><h3 className="mt-3 text-sm font-semibold">学完就练，记得更牢</h3><p className="mt-2 text-xs leading-5 text-[#735e51]">将本课方法带入下一轮的训练任务。</p>
          <button disabled={!lesson && !next} onClick={() => { const current = lesson ?? next; if (current) onCreate(current.title); }} className="mt-4 text-button text-[#925432]">创建配套训练 <Icon name="arrow" size={14} /></button></div>
      </aside>
    </div>
  </div>;
}

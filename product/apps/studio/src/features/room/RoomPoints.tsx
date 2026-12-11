import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../Shell.tsx';
import { RoomError, roomRequest } from './room-api.ts';

const categories = ['人物', '事件', '需求', '情绪', '因果', '重点', '时间'] as const;
type Category = typeof categories[number];
type Point = { category: Category; text: string };
type Transcript = { status: 'off' | 'pending' | 'ready' | 'failed' | 'unavailable'; text?: string; candidates?: Point[] };

export default function RoomPoints({roundId, version, onChanged, onPublish, asyncMode, sameDevice}: {
  roundId: string; version: number; onChanged: () => Promise<void>; asyncMode: boolean; sameDevice: boolean;
  onPublish: (() => Promise<void>) | undefined;
}) {
  const [transcript, setTranscript] = useState<Transcript>();
  const [points, setPoints] = useState<Point[]>([]);
  const [category, setCategory] = useState<Category>('重点');
  const [text, setText] = useState('');
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let failures = 0;
    async function check() {
      try {
        const result = await roomRequest<Transcript>(`/api/rounds/${roundId}/speaker-transcript`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        failures = 0;
        setTranscript(result);
        const candidates = result.candidates;
        if (result.status === 'ready' && candidates?.length) {
          setPoints(list => [...list, ...candidates.filter(candidate => !list.some(point => point.text === candidate.text))].slice(0, 12));
        }
        if (result.status === 'pending') timer = window.setTimeout(check, 2500);
      } catch {
        if (controller.signal.aborted) return;
        if (++failures < 3) timer = window.setTimeout(check, 2500);
        else setTranscript({ status: 'unavailable' });
      }
    }
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [roundId]);

  const loading = !transcript || transcript.status === 'pending';
  async function confirm() {
    const confirmedPoints = points.map(point => ({ ...point, text: point.text.trim() })).filter(point => point.text);
    if (loading || pending.current || onPublish && !confirmedPoints.length) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await roomRequest(`/api/rounds/${roundId}/points/confirm`, {
        expectedVersion: version,
        points: confirmedPoints,
      });
      if (onPublish) await onPublish();
      else await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '确认失败，请重试。');
      if (onPublish || cause instanceof RoomError && cause.status === 409) await onChanged().catch(() => undefined);
    } finally { pending.current = false; setBusy(false); }
  }

  return <div className="space-y-4 p-5 sm:p-6">
    <p className="text-sm text-[#69746f]">请核对 AI 提取的要点。你可以修改、删除或手动补充。</p>
    {loading && <p role="status">正在转写录音并提取要点…</p>}
    {transcript?.status === 'failed' && <p role="status">本次录音未能转写。可以直接继续，也可以补充要点。</p>}
    {transcript?.status === 'unavailable' && <p role="status">暂时无法取得要点。可以直接继续，也可以补充要点。</p>}
    {transcript?.status === 'ready' && <details open className="rounded-xl bg-[#eef4f0] p-4"><summary className="cursor-pointer text-sm font-semibold">表达录音转写</summary><p className="mt-2 whitespace-pre-wrap text-sm">{transcript.text || '未识别到清晰的语音。'}</p></details>}
    {points.map((point, index) => <div key={index} className="flex items-end gap-2">
      <label className="block min-w-0 flex-1 text-sm">{point.category}
        <input className="room-input mt-1" aria-label={`第 ${index + 1} 条信息点`} maxLength={200} value={point.text}
          onChange={event => setPoints(list => list.map((item, i) => i === index ? {...item, text: event.target.value} : item))} />
      </label>
      <button type="button" className="secondary-button" onClick={() => setPoints(list => list.filter((_, i) => i !== index))}>删除</button>
    </div>)}
    <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      if (!text.trim() || points.length >= 12) return;
      setPoints(list => [...list, { category, text: text.trim() }]);
      setText('');
    }}>
      <label className="field-label" htmlFor="room-manual-point">{onPublish ? '手动补充' : '手动补充（选填）'}</label>
      <div className="flex gap-2">
        <select aria-label="信息点类别" className="room-input max-w-28" value={category} onChange={event => setCategory(event.target.value as Category)}>
          {categories.map(value => <option key={value}>{value}</option>)}
        </select>
        <input id="room-manual-point" className="room-input" maxLength={200} value={text} onChange={event => setText(event.target.value)} />
      </div>
      <button type="submit" className="secondary-button" disabled={!text.trim() || points.length >= 12}>添加信息点</button>
    </form>
    {error && <p role="alert" className="text-sm text-[#a3452a]">{error}</p>}
    {onPublish && !loading && !points.some(point => point.text.trim()) &&
      <p className="text-sm text-[#69746f]">发布前请确认至少一条重点，供 AI 评估复述时对照。</p>}
    <button type="button" className="primary-button" disabled={loading || busy || Boolean(onPublish && !points.some(point => point.text.trim()))} onClick={() => void confirm()}>
      {onPublish ? '确认重点并发布' : asyncMode ? '确认并发送留言' : sameDevice ? '确认并交棒' : '确认重点，请搭档复述'} <Icon name="send" size={15} />
    </button>
  </div>;
}

export function KeywordHints({roundId, observer}: {roundId: string; observer: boolean}) {
  const [points, setPoints] = useState<{ id: string; category: string; text: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const used = useRef(false);
  async function reveal() {
    setBusy(true);
    setError(false);
    try {
      if (!observer && !used.current) {
        await roomRequest(`/api/rounds/${roundId}/listening-aid`, { kind: 'keywords' });
        used.current = true;
      }
      setPoints(await roomRequest(`/api/rounds/${roundId}/points`));
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return points ? (points.length
    ? <ul className="flex flex-wrap gap-2">{points.map(point => <li key={point.id} className="tag-chip">{point.category} · {point.text}</li>)}</ul>
    : <p className="text-sm text-[#69746f]">本轮没有关键词提示。</p>)
    : <><button type="button" className="secondary-button" disabled={busy} onClick={() => void reveal()}>查看关键词提示</button>
      {error && <p role="alert">暂时无法读取关键词，请重试。</p>}</>;
}

import { useRef, useState } from 'react';
import { Icon } from '../../Shell.tsx';
import { createPracticeRoom } from './practice-api.ts';

export function PracticeReplay({ materialId, durationSeconds, analysisId, onReplay }: {
  materialId: string; durationSeconds: number; analysisId: string; onReplay: (id: string) => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function replay() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const room = await createPracticeRoom(materialId, durationSeconds, `replay-${analysisId}`);
      onReplay(room.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法开始下一轮，请重试。');
    } finally { pending.current = false; setBusy(false); }
  }
  return <div className="mt-6 border-t border-[#e8ebe6] pt-5">
    <button type="button" className="primary-button" disabled={busy} onClick={() => void replay()}>
      <Icon name="rotate" size={16} />{busy ? '正在准备…' : '再来一轮'}
    </button>
    {error && <p role="alert" className="mt-3 text-sm text-[#9a4c33]">{error}</p>}
  </div>;
}

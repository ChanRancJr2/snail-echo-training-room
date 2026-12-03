import materials from '../../web/src/practice-materials.json';
import { request } from './training-api.ts';

export interface RoomEntry {
  id: string;
  topic: string;
  mode: string;
  duration: number;
  stage: string | null;
  visibility: 'private' | 'public';
}

export interface TrainingRecord {
  id: string;
  roomId: string | null;
  mode: string;
  topic: string;
  partner: string | null;
  role: 'speaker' | 'listener';
  version: number;
  accurate: number | null;
  total: number | null;
  date: string | null;
  dateKind?: 'archive' | 'activity' | null;
  practiceRoomId?: string | null;
  duration: number;
}

export interface Activity {
  active: RoomEntry[];
  recent: TrainingRecord[];
  week: {
    rounds: number;
    audited: number;
    accurate: number;
    total: number;
    completedSeconds: number | null;
    activityDates: number;
  };
}

export interface Phrase { id: string; text: string; category: string; mood: string; hint: string }
export interface Lesson { id: string; title: string; description: string; exercise: string }
export interface Learning { lessons: Lesson[]; completed: { id: string; completedAt: string }[] }

export const getActivity = (signal: AbortSignal) =>
  request<Activity>(`/api/studio/activity?zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`, signal);
export const getPhrases = (privateOnly: boolean, signal: AbortSignal) =>
  request<Phrase[]>(privateOnly ? '/api/studio/phrases/private' : '/api/studio/phrases', signal);
export const savePhrase = (value: Pick<Phrase, 'text' | 'category' | 'mood'>) =>
  request<Phrase>('/api/studio/phrases/private', undefined, value);
export const getLearning = (signal: AbortSignal) => request<Learning>('/api/studio/learning', signal);
export const completeLesson = (id: string) => request<void>(`/api/studio/learning/${encodeURIComponent(id)}/complete`, undefined, {});

export const dateLabel = (value: string | null) => value ? new Intl.DateTimeFormat('zh-CN', {
  month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(new Date(value)) : '日期暂无';

export const recordDateLabel = (record: TrainingRecord) =>
  record.dateKind === 'activity' ? `活动于 ${dateLabel(record.date)}` : dateLabel(record.date);

export const modeLabel = (mode: string) => ({
  sync: '双人练习 · 同步', async: '双人练习 · 留言', solo: '双座位自练', teen: '双座位自练', practice: '机器练习',
})[mode] ?? '训练';

export function recordTitle(record: TrainingRecord) {
  return record.mode === 'practice' ? materialTitle(record.topic) : record.topic;
}

export const materialTitle = (id: string) => materials.find(material => material.id === id)?.title ?? '机器练习';

export function accuracy(record: TrainingRecord) {
  return manualAccuracy(record.accurate, record.total);
}

export function manualAccuracy(accurate: number | null, total: number | null) {
  if (total === 0) return '无可评要点';
  if (accurate == null || total == null) return '未评定';
  return `${Math.round(accurate * 100 / total)}%`;
}

import { boundedFetch } from '../../../../web/src/client.ts';
import type { PracticeAdvice } from '../../../../web/src/client.ts';
import { request } from '../../training-api.ts';

export interface PracticeReport {
  analysisId: string;
  materialId: string;
  materialTitle: string;
  durationSeconds: number;
  points: { id: string; text: string }[];
  accuratePointIds: string[] | null;
  comparisonSource: string | null;
  adviceSource: string | null;
  accepted: boolean;
  retellTags: string[];
  listenerSelfTags: string[] | null;
  archivedAt: string;
}

export interface PracticeRoom {
  id: string;
  materialId: string;
  materialTitle: string;
  durationSeconds: number;
  createdAt: string;
  analysisId: string | null;
  status: 'created' | 'recording' | 'pending' | 'ready' | 'failed' | 'expired' | 'archived';
  report: PracticeReport | null;
}

interface Feedback {
  accuratePointIds: string[] | null;
  retellTags: string[];
  listenerSelfTags: string[] | null;
}

interface ComparisonRow {
  id: string;
  original: string;
  retell: string;
  tag: string;
  question: string;
}

export interface PracticeAnalysis {
  status: 'pending' | 'ready' | 'failed';
  transcript: string | null;
  comparison: { rows: ComparisonRow[] } | null;
  provider: string | null;
  failure: string | null;
  feedback: Feedback | null;
}

const practiceRooms = '/api/studio/practice-rooms';
const analysis = '/api/practice/analysis';

export const createPracticeRoom = (materialId: string, durationSeconds: number, createKey: string) =>
  request<PracticeRoom>(practiceRooms, undefined, { materialId, durationSeconds, createKey });

export const readPracticeRoom = (id: string, signal?: AbortSignal) => request<PracticeRoom>(`${practiceRooms}/${encodeURIComponent(id)}`, signal);
export const startPracticeAttempt = (id: string, attemptKey: string) =>
  request<{ analysisId: string }>(`${practiceRooms}/${id}/attempts`, undefined, { attemptKey });
export const readPracticeReport = (analysisId: string, signal?: AbortSignal) =>
  request<PracticeReport>(`${practiceRooms}/reports/${encodeURIComponent(analysisId)}`, signal);
export const readPracticeAnalysis = (id: string, signal?: AbortSignal) => request<PracticeAnalysis>(`${analysis}/${id}`, signal);
export const readPracticeAdvice = (id: string, signal?: AbortSignal) => request<PracticeAdvice>(`${analysis}/${id}/advice`, signal);
export const submitPracticeFeedback = (id: string, feedback: Feedback) =>
  request<PracticeAdvice>(`${analysis}/${id}/round-feedback`, undefined, feedback);
export const archivePractice = (id: string, accepted: boolean) =>
  request<void>(`${analysis}/${id}/archive`, undefined, { accepted });

export async function uploadPractice(room: PracticeRoom, attempt: string, clip: Blob) {
  const body = new FormData();
  body.append('materialId', room.materialId);
  body.append('duration', String(room.durationSeconds));
  body.append('consent', 'true');
  body.append('recording', clip, 'retell');
  const response = await boundedFetch(`${analysis}/${attempt}/audio`, { method: 'POST', body }, 35_000);
  if (response.ok) return;
  if (response.status === 409) {
    const conflict = new Error('本房的尝试已更新，请恢复训练后重试。');
    conflict.name = 'PracticeAttemptChanged';
    throw conflict;
  }
  if (response.status === 400) throw new Error('服务器无法读取这段录音，请重新录制。');
  if (response.status === 429) throw new Error('已有录音正在分析，请稍候再试。');
  if (response.status === 503) throw new Error('语音转写服务暂时不可用。录音仍在本机，可以重试。');
  throw new Error('录音暂未确认上传，请重试。');
}

export function comparisonSource(provider?: string | null) {
  switch (provider) {
    case 'ark': return '方舟语义对照';
    case 'ark_partial': return '方舟与规则共同对照';
    case 'rules_fallback': return '规则对照（方舟暂不可用）';
    case 'rules': return '规则对照';
    default: return '历史记录未保存对照来源';
  }
}

export function adviceSource(provider?: string | null) {
  if (provider === 'ark') return '方舟建议';
  if (provider === 'rules') return '规则建议';
  return '历史记录未保存建议来源';
}

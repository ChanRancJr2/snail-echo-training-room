import { boundedFetch } from '../../../../web/src/client.ts';
import { ApiError, request } from '../../training-api.ts';

export interface Broadcast {
  id: string;
  title: string;
  durationSeconds: number;
}

export interface BroadcastReport {
  level: 1 | 2 | 3 | 4 | 5;
  covered: string[];
  missing: string[];
  suggestion: string;
  retellTranscript?: string | null;
}

export interface BroadcastAttempt extends Broadcast {
  sourceAudioUrl: string | null;
  retellAudioUrl?: string | null;
  sourceTranscript?: string | null;
  keywordHints?: string[];
  status: 'listening' | 'pending' | 'ready' | 'failed';
  report: BroadcastReport | null;
}

const broadcasts = '/api/studio/broadcasts';
const attemptPath = (id: string) => `/api/studio/broadcast-attempts/${encodeURIComponent(id)}`;

export const listBroadcasts = (signal: AbortSignal) => request<{ items: Broadcast[] }>(broadcasts, signal);

export const joinBroadcast = (id: string, signal: AbortSignal) =>
  request<{ id: string }>(`${broadcasts}/${encodeURIComponent(id)}/attempts`, signal, {});

export const readBroadcastAttempt = (id: string, signal: AbortSignal) => request<BroadcastAttempt>(attemptPath(id), signal);
export const replayBroadcast = (id: string) => request<{ id: string }>(`${attemptPath(id)}/replay`, undefined, {});

export async function uploadBroadcastRetell(id: string, recording: Blob, signal: AbortSignal) {
  const body = new FormData();
  body.append('recording', recording, 'retell');
  const response = await boundedFetch(`${attemptPath(id)}/audio`, {
    method: 'POST', body, credentials: 'same-origin', cache: 'no-store', signal,
  }, 60_000);
  if (response.ok) return;

  const messages: Record<number, string> = {
    400: '录音无法上传，请检查录音后重试。',
    401: '昵称会话已失效，请重新登录。',
    403: '当前会话无法提交这次复述。',
    404: '这次广播复述的链接已失效。',
    409: '复述状态已变化，请重试。',
    413: '这次录音文件过大，请缩短录音后重试。',
    429: '提交太频繁，请稍候再试。',
  };
  throw new ApiError(response.status, messages[response.status] ?? '暂时无法上传录音，请重试。');
}

import { boundedFetch, newRequestId } from '../../web/src/client.ts';
export { newRequestId };

export interface Session {
  id: string;
  nickname: string;
  named: boolean;
}

interface RoomSummary {
  id: string;
  topic: string;
  status: string;
  visibility: Visibility;
}

export type Visibility = 'private' | 'public';

export interface CreatedRoom {
  state: RoomSummary;
  inviteToken: string | null;
}

interface RoomSettings {
  mode: 'sync' | 'async' | 'solo';
  topic: string;
  durationSeconds: number;
  retellStyle: 'auditory' | 'keywords';
  createKey: string;
  visibility: Visibility;
  broadcast?: boolean;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function request<T>(path: string, signal?: AbortSignal, body?: object): Promise<T> {
  const response = await boundedFetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
    ...(body ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    } : {}),
  });
  if (!response.ok) {
    const messages: Record<number, string> = {
      400: '请检查输入内容后重试。',
      401: '昵称会话已失效，请重新登录。',
      403: '当前会话无法进行此操作。',
      404: '训练室已关闭或链接已失效。',
      409: '训练状态已变化，请核对后重试。',
      429: '操作太频繁，请稍后重试。',
    };
    throw new ApiError(response.status, messages[response.status] ?? '训练服务暂时不可用，请重试。');
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export const restoreSession = (signal: AbortSignal) => request<Session>('/api/me', signal);
export const signIn = (nickname: string) => request<Session>('/api/sessions/anonymous', undefined, { nickname });
export const signOut = () => request<void>('/api/sessions/logout', undefined, {});
export const createRoom = (settings: RoomSettings) => request<CreatedRoom>('/api/rooms', undefined, settings);

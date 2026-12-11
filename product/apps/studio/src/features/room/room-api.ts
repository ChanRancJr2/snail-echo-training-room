import { boundedFetch } from '../../../../web/src/client.ts';
import type { Mode, Role, Stage } from '../../../../../packages/core/src/round.ts';

export type Seat = Exclude<Role, 'observer'>;
export const roleNames = { speaker: '表达者', listener: '复述者', observer: '观察者' };
export interface Room {
  id: string;
  version: number;
  mode: Mode;
  status: 'WAITING' | 'ACTIVE';
  visibility: 'public' | 'private';
  broadcast?: boolean;
  broadcastPublished?: boolean;
  durationSeconds: number;
  retellStyle: 'auditory' | 'keywords';
  topic: string;
  roundId: string | null;
  roundVersion: number | null;
  stage: Stage | null;
  activeSeat: Seat | null;
  deadlineAt: string | null;
  terminalReason: string | null;
  speakerAudioId: string | null;
  listenerAudioId: string | null;
  previousPractice: { complete: number; total: number } | null;
  reportRole: Role | null;
  teen: { nickname: string; role: Seat; reportRole?: Seat | null } | null;
  you: { memberId: string; role: Role; ready: boolean; owner: boolean };
  members: { id: string; nickname: string; role: Role; ready: boolean }[];
}

const messages: Record<string, string> = {
  INVITATION_EXPIRED: '邀请已使用或过期，请让表达者重新生成。',
  INVITATION_PASSWORD: '请输入正确的邀请口令。',
  INVITE_NOT_FOUND: '邀请链接无效，请让表达者重新分享。',
  ROOM_NOT_JOINABLE: '本轮已开始，暂时无法加入。',
  ROOM_CLOSED: '训练室已关闭。',
  PLAYERS_NOT_READY: '请等表达者和复述者都准备好。',
  NOT_ROOM_MEMBER: '你已离开或训练室已关闭。',
  STALE_VERSION: '训练状态已变化，请核对后重试。',
  UPLOAD_NOT_VERIFIED: '录音没有完整上传，请再次确认上传。',
  STALE_AUDIO: '录音已不是本轮最新版本，请重录。',
  INVALID_AUDIO: '录音格式或大小不符合要求，请重录。',
  UNSUPPORTED_AUDIO: '无法识别录音格式，请重录。',
  WRONG_STAGE: '本轮阶段已变化，请核对后重试。',
};

export class RoomError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

export async function roomRequest<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await boundedFetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({})) as { error?: string };
    const fallback: Record<number, string> = {
      401: '昵称会话已失效，请重新登录。',
      403: '当前会话无法进行此操作。',
      404: '训练室已关闭或链接已失效。',
      409: '训练状态已变化，请核对后重试。',
      429: '操作太频繁，请稍后重试。',
    };
    throw new RoomError(response.status, (error && messages[error]) || fallback[response.status] || '训练服务暂时不可用，请重试。', error);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export async function submitRoomAudio(roundId: string, kind: Seat, audio: Blob, expectedVersion: number, idempotencyKey: string) {
  const path = `/api/rounds/${roundId}/uploads`;
  const upload = await roomRequest<{ audioId: string; uploadUrl: string | null }>(path, {
    kind, mimeType: audio.type, byteSize: audio.size, idempotencyKey,
  });
  if (upload.uploadUrl) {
    const put = await boundedFetch(upload.uploadUrl, { method: 'PUT', headers: { 'Content-Type': audio.type }, body: audio }, 60000);
    if (!put.ok) throw new Error('录音上传失败，请重试。');
  }
  await roomRequest(`${path}/${upload.audioId}/commit`, {
    expectedVersion, transcribe: kind === 'speaker', consentToTranscribe: kind === 'listener',
  });
}

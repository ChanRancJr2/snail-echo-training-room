import type { Stage } from '../../../../../packages/core/src/round.ts';

export const roomSteps = ['定任务', '表达', '确认重点', '复述', '反馈'] as const;
const positions: Record<Stage, number> = {
  TASK: 0, SPEAKER_RECORDING: 1, KEYPOINT_CONFIRM: 2, ASYNC_PENDING: 3, LISTENER_RETELL: 3,
  COMPARING: 4, SPEAKER_LABELING: 4, MUTUAL_CONFIRM: 4, LISTENER_CLARIFICATION: 4, ADVICE: 4,
  ARCHIVED: 4, CANCELLED: 0,
};
export function roomStep(stage: Stage | null, preparingRecording: boolean, waiting: boolean) {
  if (waiting || !stage) return 0;
  return stage === 'TASK' && preparingRecording ? 1 : positions[stage];
}

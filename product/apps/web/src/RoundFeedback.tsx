import { defineComponent } from 'vue';
import type { ReviewPoint } from './round-report.ts';

export const listenerSelfLabel = '复述者给自己贴标签';
const groups = {
  retellTags: ['给复述者贴的标签（表达者评价复述方）', ['遗漏重要信息', '理解不到位', '理解偏了', '杜撰信息', '强加信息', '重点被误解', '语意被误解']],
  listenerSelfTags: [listenerSelfLabel, ['我表达不清', '我言不达意', '我记不清', '我有点紧张']],
} as const;

export type RoundFeedback = { retellTags: string[]; expressionTags?: string[]; listenerSelfTags?: string[] | null;
  note: string; accuratePointIds?: string[] | null };

type PointProps = { points: ReviewPoint[]; selected: string[]; disabled?: boolean; onChange: (ids: string[]) => void };
export const AccuratePointFields = defineComponent((props: PointProps) => () => (
  <fieldset class="round-labels" disabled={props.disabled}>
    <legend>准确复述的要点（可多选）</legend>
    {props.points.length === 0 ? <p>本轮没有可核对的要点。</p> : props.points.map(point => (
      <label class="point-choice" key={point.id}>
        <input type="checkbox" name="accuratePointIds" value={point.id} checked={props.selected.includes(point.id)}
          onChange={event => props.onChange((event.currentTarget as HTMLInputElement).checked
            ? [...props.selected, point.id] : props.selected.filter(id => id !== point.id))} />
        <span>{point.original}</span>
      </label>
    ))}
  </fieldset>
), { props: ['points', 'selected', 'disabled', 'onChange'] });

type LabelProps = { group: keyof typeof groups; legend?: string; value: string[]; disabled?: boolean; onChange: (value: string[]) => void };
export const RoundLabelFields = defineComponent((props: LabelProps) => () => {
  const [legend, tags] = groups[props.group];
  return <fieldset class="round-labels" disabled={props.disabled}>
    <legend>{props.legend ?? legend}</legend>
    {tags.map(tag => <label key={tag}>
      <input type="checkbox" name={props.group} value={tag} checked={props.value.includes(tag)} onChange={event => {
        const checked = (event.currentTarget as HTMLInputElement).checked;
        props.onChange(checked ? [...props.value, tag] : props.value.filter(value => value !== tag));
      }} /> {tag}
    </label>)}
  </fieldset>;
}, { props: ['group', 'legend', 'value', 'disabled', 'onChange'] });

export function feedbackSummary(feedback: RoundFeedback) {
  return <div class="round-feedback-summary">
    <p>给复述者贴的标签：{feedback.retellTags.join('、') || '无标注'}</p>
    {feedback.listenerSelfTags != null && <p>{listenerSelfLabel}：{feedback.listenerSelfTags.join('、') || '无标注'}</p>}
    {!!feedback.expressionTags?.length && <p>表达者自我评价（旧版）：{feedback.expressionTags.join('、')}</p>}
    {feedback.note && <p>澄清：{feedback.note}</p>}
  </div>;
}

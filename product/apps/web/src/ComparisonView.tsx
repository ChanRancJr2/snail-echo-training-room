import { defineComponent, h, reactive, ref, watch, type Ref } from 'vue';
import { boundedFetch as fetch, type PracticeAdvice } from './client.ts';
import { AudioPlayer } from './AudioPlayer.tsx';
import { MaterialConsentButton } from './MaterialConsentButton.tsx';
import { nextPractice } from './flow.ts';
import { AccuratePointFields, RoundLabelFields, feedbackSummary, listenerSelfLabel, type RoundFeedback } from './RoundFeedback.tsx';
import { PointReviewReport, missingReview, reviewTitle, unselectedTitle } from './PointReviewReport.tsx';
import { correspondingRetell, summarizePointReview } from './round-report.ts';

type Resolution = 'misunderstanding' | 'expression' | 'ai_error';
type Observation = { tag: string; note: string | null };
type Item = { id: string; category: string; original: string; speakerQuote: string | null; listenerQuote: string; complete: boolean; accurate: boolean; tag: string | null; clarification: string | null; resolution: Resolution | null; speakerConfirmed: boolean; listenerConfirmed: boolean; listenerNote: string | null; listenerNotes?: string[]; observerTag: string | null; observerNote: string | null; observations?: Observation[] };
type Result = { advice?: PracticeAdvice | null; total: number; complete: number; accurate: number; excluded?: number; issues: Item[]; adviceAccepted: boolean; listenerAdviceAccepted?: boolean; provider?: 'mock' | 'rules' | 'ark' | 'ark_partial' | 'rules_fallback' | 'no_points'; transcripts?: { speaker: string | null; listener: string | null; speakerPending?: boolean }; report?: { topic: string; focus: string; speaker: string; listener: string; speakerAudioId: string | null; listenerAudioId: string | null; hintLevel: number }; wholeRoundFeedback?: RoundFeedback | null; recordings?: { speaker: string | null; listener: string | null } };
const sentences = (text: string) => text.match(/[^。！？!?\n]+[。！？!?]?/g)?.map(value => value.trim()).filter(Boolean) ?? [];
const tags = ['遗漏重要信息', '理解不到位', '理解偏了', '杜撰信息', '强加信息', '我表达不清', '我言不达意', '语气被误解', '重点被误解', 'AI 误判'];
const resolutions: [Resolution, string][] = [['misunderstanding', '真误解'], ['expression', '表达问题'], ['ai_error', 'AI 误判']];
const javaBackend = import.meta.env.VITE_ECHO_TARGET === 'java';

type ComparisonProps = { roundId: string; stage: string; version: number; role: 'speaker' | 'listener' | 'observer'; solo: boolean; compactReview?: boolean; atomicReview?: boolean; labeling?: boolean; onLabeling?: () => void; onChanged: () => Promise<void> };
type ReviewRound = { version: number; stage: string; activeSeat: 'speaker' | 'listener'; issues: { id: string }[] };

export const ComparisonView = defineComponent((props: ComparisonProps) => {
  const loadedComparison = ref<{ roundId: string; version: number; result: Result } | null>(null);
  const requestError = ref('');
  const saving = ref(false);
  const reload = ref(0);
  const notes = reactive<Record<string, string>>({});
  const observations = reactive<Record<string, { tag: string; note: string }>>({});
  const isAnonymous = ref(false);
  const speakerAudio = ref<HTMLAudioElement | null>(null);
  const listenerAudio = ref<HTMLAudioElement | null>(null);
  const draftChoices = ref<Record<string, { tag: string; resolution: Resolution }>>({});
  const speakerTags = ref<string[] | null>(null);
  const listenerTags = ref<string[] | null>(null);
  const accuratePointIds = ref<string[]>([]);
  const clarification = ref<string | null>(null);
  const savedClarification = ref<{ note: string; listenerSelfTags: string[] } | null>(null);

  function reportAudio(audioId: string, seat: 'speaker' | 'listener', audioRef: Ref<HTMLAudioElement | null>) {
    const { roundId, role, solo } = props;
    const label = seat === 'speaker' ? '表达者录音' : '复述者录音';
    const canConsent = javaBackend && role !== 'observer' && (solo || role === seat);
    return h(AudioPlayer, { key: audioId, roundId, audioId, audioRef, label }, canConsent ? {
      action: () => <MaterialConsentButton label={label} endpoint={`/api/rounds/${roundId}/audio/${audioId}/material-consent`} />,
    } : {});
  }

  watch([() => props.roundId, () => props.version, reload], ([roundId, version], _, onCleanup) => {
    const controller = new AbortController();
    let timer: number | undefined;
    onCleanup(() => {
      controller.abort();
      window.clearTimeout(timer);
    });
    void fetch(`/api/rounds/${roundId}/comparison`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('对照结果暂时无法读取');
      return response.json() as Promise<Result & { version?: number }>;
    }).then(async result => {
      if (controller.signal.aborted) return;
      // Room polling and comparison reads are separate snapshots. Never let a newer
      // result supply confirmation labels for an older optimistic-lock version.
      if (javaBackend && result.version !== version) {
        loadedComparison.value = null;
        await props.onChanged();
        if (!controller.signal.aborted) timer = window.setTimeout(() => { reload.value += 1; }, 250);
        return;
      }
      loadedComparison.value = { roundId, version, result };
      if (result.transcripts?.speakerPending ||
          result.advice?.status === 'pending' && (props.stage === 'ADVICE' || props.stage === 'ARCHIVED')) {
        timer = window.setTimeout(() => { reload.value += 1; }, 2000);
      }
      draftChoices.value = Object.fromEntries(result.issues.map(item => [item.id, { tag: item.tag ?? '遗漏重要信息', resolution: item.resolution ?? 'misunderstanding' }]));
    }).catch(cause => {
      if (!controller.signal.aborted) requestError.value = cause instanceof Error ? cause.message : '读取失败';
    });
  }, { immediate: true });

  async function send(path: string, body: object, onSaved?: () => void) {
    const { roundId, version, onChanged } = props;
    const loaded = loadedComparison.value;
    if (saving.value || loaded?.roundId !== roundId || loaded.version !== version) return;
    saving.value = true;
    requestError.value = '';
    try {
      const response = await fetch(`/api/rounds/${roundId}/review/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedVersion: version, ...body }) });
      if (!response.ok) throw new Error(response.status === 409 ? '对方刚更新了本轮内容，请核对最新状态后重试。' : '操作失败，请稍后重试。');
      onSaved?.();
      await onChanged();
    } catch (cause) {
      requestError.value = cause instanceof Error ? cause.message : '操作失败';
      await onChanged().catch(() => undefined);
    } finally {
      saving.value = false;
    }
  }

  async function completeSoloReview(labels?: { issueId: string; tag: string; resolution: Resolution }[]) {
    const { roundId, version, role, onChanged } = props;
    const loaded = loadedComparison.value;
    if (saving.value || loaded?.roundId !== roundId || loaded.version !== version) return;
    saving.value = true;
    requestError.value = '';
    let expectedVersion = version;
    let activeSeat: 'speaker' | 'listener' = role === 'listener' ? 'listener' : 'speaker';
    const post = async (path: string, body: object = {}) => {
      const response = await fetch(`/api/rounds/${roundId}/review/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedVersion, ...body }),
      });
      if (!response.ok) throw new Error(response.status === 409 ? '本轮状态刚刚更新，请再次确认。' : '操作失败，请稍后重试。');
      const next = await response.json() as ReviewRound;
      expectedVersion = next.version;
      activeSeat = next.activeSeat;
      return next;
    };
    try {
      let issueIds = loaded.result.issues.filter(item => !item.complete || !item.accurate).map(item => item.id);
      if (props.stage === 'SPEAKER_LABELING') {
        const next = await post('label', { labels });
        issueIds = next.issues.map(item => item.id);
      }
      if (activeSeat !== 'speaker') await post('switch-seat', { seat: 'speaker' });
      for (const issueId of issueIds) await post('confirm', { issueId });
      await post('switch-seat', { seat: 'listener' });
      for (const issueId of issueIds) await post('confirm', { issueId });
      await post('switch-seat', { seat: 'speaker' });
      await post('submit');
    } catch (cause) {
      requestError.value = cause instanceof Error ? cause.message : '操作失败';
    } finally {
      await onChanged().catch(() => undefined);
      saving.value = false;
    }
  }

  return () => {
    const { roundId, version, stage, role, solo, compactReview = false, atomicReview = false, labeling = false, onLabeling } = props;
    const loaded = loadedComparison.value;
    const error = requestError.value;
    const busy = saving.value;
    const anonymous = isAnonymous.value;
    const choices = draftChoices.value;
    if (loaded?.roundId !== roundId || loaded.version !== version) return <div>{error ? <><p role="alert" class="error-text">{error}</p><button onClick={() => { requestError.value = ''; reload.value += 1; }}>重新读取</button></> : <p>正在读取对照结果…</p>}</div>;
    const { result } = loaded;
    const problems = result.issues.filter(item => !item.complete || !item.accurate);
    const paired = result.transcripts?.speaker && result.transcripts.listener &&
      [sentences(result.transcripts.speaker), sentences(result.transcripts.listener)];
    const allowsDisagreement = result.excluded !== undefined;
    const allConfirmed = problems.every(item => item.speakerConfirmed && (allowsDisagreement || item.listenerConfirmed));
    const isComparison = stage === 'SPEAKER_LABELING' && !labeling;
    const editable = labeling && stage === 'SPEAKER_LABELING' || stage === 'MUTUAL_CONFIRM';
    const report = result.report;
    const seats = report ? (anonymous ? ['座位 A', '座位 B'] : [report.speaker, report.listener]) : null;
    const speakerIssue = problems.find(item => item.resolution === 'expression') ?? problems[0];
    const listenerIssue = problems.find(item => item.resolution === 'misunderstanding') ?? problems[0];
    const speakerAdvice = result.advice?.suggestions.speaker;
    const listenerAdvice = result.advice?.suggestions.listener;
    const advicePending = result.advice?.status === 'pending';
    const ownAdviceAccepted = role === 'speaker' ? result.adviceAccepted : result.listenerAdviceAccepted === true;
    const ownAdvice = role === 'speaker' ? speakerAdvice : listenerAdvice;
    const wholeLabeling = stage === 'MUTUAL_CONFIRM' || stage === 'SPEAKER_LABELING' && labeling;
    if (javaBackend && (wholeLabeling || stage === 'LISTENER_CLARIFICATION')) {
      const reviewing = role === 'speaker';
      const clarifying = role === 'listener';
      const prior = result.wholeRoundFeedback;
      const labels = speakerTags.value ?? prior?.retellTags ?? [];
      const savedNote = savedClarification.value?.note ?? prior?.note ?? '';
      const savedTags = savedClarification.value?.listenerSelfTags ?? prior?.listenerSelfTags ?? [];
      const draftNote = clarification.value ?? savedNote;
      const draftTags = listenerTags.value ?? savedTags;
      const changed = draftNote.trim() !== savedNote || draftTags.length !== savedTags.length ||
        draftTags.some(tag => !savedTags.includes(tag));
      return <section class="comparison-view">
        <div class="round-recordings">
          {(['speaker', 'listener'] as const).map(seat => {
            const name = seat === 'speaker' ? '表达者' : '复述者';
            const audioId = result.recordings?.[seat];
            return <section key={seat}>
              <h2>{name}{role === 'observer' ? '录音' : '录音与转写'}</h2>
              {audioId && <AudioPlayer roundId={roundId} audioId={audioId} label={name + '录音'}
                audioRef={seat === 'speaker' ? speakerAudio : listenerAudio} />}
              {role !== 'observer' && <p>{result.transcripts?.[seat] ||
                (seat === 'speaker' && result.transcripts?.speakerPending ? '表达录音正在转写…' : '暂无可用转写。')}</p>}
            </section>;
          })}
        </div>
        {reviewing && <form onSubmit={event => { event.preventDefault(); void send('round-labels', { retellTags: labels, accuratePointIds: accuratePointIds.value }); }}>
          <AccuratePointFields points={result.issues} selected={accuratePointIds.value} disabled={busy}
            onChange={next => { accuratePointIds.value = next; }} />
          <RoundLabelFields group="retellTags" value={labels} disabled={busy} onChange={next => { speakerTags.value = next; }} />
          <button type="submit" class="primary" disabled={busy}>{solo ? '提交标注，查看建议' : '提交标注'}</button>
        </form>}
        {clarifying && <form onSubmit={event => {
          event.preventDefault();
          const payload = { note: draftNote.trim(), listenerSelfTags: draftTags };
          if (solo || changed) void send('round-clarification', payload, () => { savedClarification.value = payload; });
        }}>
          <RoundLabelFields group="listenerSelfTags" value={draftTags} disabled={busy} onChange={next => { listenerTags.value = next; }} />
          <label>补充澄清（选填）<textarea name="clarification" rows={4} maxlength={500} value={draftNote}
            disabled={busy} onInput={event => { clarification.value = (event.currentTarget as HTMLTextAreaElement).value; }} /></label>
          <button type="submit" class="primary" disabled={busy || (!solo && !changed)}>{solo ? '保存并交棒给表达者' : '保存澄清'}</button>
          {savedClarification.value !== null && !changed && <p role="status">澄清已保存。</p>}
          {!solo && <p>表达者提交标注后，双方进入建议页，本轮保留已保存的标签和澄清。</p>}
        </form>}
        {error && <p role="alert" class="error-text">{error}</p>}
      </section>;
    }
    if (stage === 'ADVICE') return <section class="comparison-view">
      {error && <p role="alert" class="error-text">{error}</p>}
      {role !== 'listener' && <><h2>{compactReview ? '本轮建议' : '给表达者的建议'}</h2><blockquote>{speakerAdvice?.text ?? (advicePending ? "正在生成建议…" : speakerIssue
        ? `先交代背景或条件，再把这一点单独说清楚：“${speakerIssue.original}”。`
        : '保持每句话只讲一个主要意思，重要条件单独说明。')}</blockquote>
        {speakerAdvice?.provider === 'rules' && <p>本条为规则建议。</p>}</>}
      {role !== 'speaker' && <><h2>给复述者的建议</h2><blockquote>{listenerAdvice?.text ?? (advicePending ? "正在生成建议…" : listenerIssue
        ? `先复述你确定的内容，再向对方核对：“${listenerIssue.original}”，我听得对吗？`
        : '用自己的话复述，复述后确认是否遗漏时间、条件或因果。')}</blockquote>
        {listenerAdvice?.provider === 'rules' && <p>本条为规则建议。</p>}</>}
      {role !== 'speaker' && <p role="status">等待表达者归档本轮。</p>}
      {role !== 'observer' && <button class="secondary" disabled={busy || ownAdviceAccepted || advicePending} onClick={() => void send('adopt', {})}>{ownAdviceAccepted ? '已采纳' : '采纳这条建议'}</button>}
    </section>;
    if (stage === 'ARCHIVED') {
      const feedback = result.wholeRoundFeedback;
      const review = summarizePointReview(result.issues, feedback?.accuratePointIds);
      const transcript = result.transcripts?.listener;
      const exportLines = ['回声训练室 · 本轮报告', ...(seats ?? []), reviewTitle,
        review ? `准确度：${review.accurate} / ${review.total}` : missingReview];
      if (!anonymous && feedback) {
        exportLines.push(`给复述者贴的标签：${feedback.retellTags.join('、') || '无标注'}`);
        if (feedback.listenerSelfTags != null) exportLines.push(`${listenerSelfLabel}：${feedback.listenerSelfTags.join('、') || '无标注'}`);
        if (feedback.expressionTags?.length) exportLines.push(`表达者自我评价（旧版）：${feedback.expressionTags.join('、')}`);
        if (feedback.note) exportLines.push(`澄清：${feedback.note}`);
      }
      if (!anonymous && review?.unselected.length) {
        exportLines.push(unselectedTitle, ...review.unselected.map((item, index) =>
          `${index + 1}. ${item.original}\n复述转写原句：${correspondingRetell(item.listenerQuote, transcript)}`));
      }
      return <section class="comparison-view"><p>本轮报告已归档。</p>
        {error && <p role="alert" class="error-text">{error}</p>}
        {report && seats && <>
          <label class="toggle-row"><input type="checkbox" checked={anonymous} onChange={event => { isAnonymous.value = (event.currentTarget as HTMLInputElement).checked; }} /> 匿名显示座位代号</label>
          <p>{seats[0]} / {seats[1]} · 提示级别 {report.hintLevel}</p>
          {!anonymous && report.focus && <p>预标重点 · {report.focus}</p>}
          {ownAdviceAccepted && <p>你已采纳本轮练习建议。</p>}
          {ownAdvice && <blockquote>{ownAdvice.text}</blockquote>}
          {advicePending && <p role="status">正在生成本轮建议…</p>}
          {review && review.total > 0 && <p>{nextPractice(review.accurate, review.total)}</p>}
          {!anonymous && <div class="report-media">
            {report.speakerAudioId && reportAudio(report.speakerAudioId, 'speaker', speakerAudio)}
            {report.listenerAudioId && reportAudio(report.listenerAudioId, 'listener', listenerAudio)}
          </div>}
          {!anonymous && result.transcripts && <details><summary>查看双方完整转写</summary>
            <h3>表达录音转写</h3><p>{result.transcripts.speaker}</p>
            <h3>复述录音转写</h3><p>{result.transcripts.listener}</p>
          </details>}
        </>}
        {!anonymous && feedback && feedbackSummary(feedback)}
        {(!javaBackend || role !== 'observer') && <PointReviewReport review={review} anonymous={anonymous} transcript={transcript} />}
        <a class="report-download" download="回声训练室-轮次报告.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(exportLines.join('\n'))}`}>导出本轮报告（TXT）</a>
      </section>;
    }
    const hasPointComparison = result.provider !== 'no_points';
    return <section class="comparison-view"><p>{!hasPointComparison ? '回顾本轮表达和复述。' : javaBackend ? '先查看 AI 对照结果。' : compactReview && stage === 'MUTUAL_CONFIRM' ? '请确认本轮标注。' : '双方逐条确认最终结论。'}</p>
      {result.provider === 'mock' && <p class="notice">演示对照使用预置转写和文字匹配。</p>}
      {result.provider === 'rules' && <p class="notice">对照结果基于转写和字面匹配。</p>}
      {result.provider === 'rules_fallback' && <p class="notice">语义对照暂不可用，以下是字面匹配结果，请双方核对。</p>}
      {result.provider === 'ark_partial' && <p class="notice">部分要点使用字面匹配，请双方核对。</p>}
      {result.provider === 'no_points' && <p class="notice">本轮没有确认要点，保留录音和转写供回顾。</p>}
      {(!result.provider || result.provider === 'ark') && <p>AI 提供辅助提示。</p>}
      {error && <p role="alert" class="error-text">{error}</p>}
      {hasPointComparison && isComparison && <div class="comparison-grid">
        <div><span>完整度</span><strong>{result.complete} / {result.total}</strong></div>
        <div><span>准确度</span><strong>{result.accurate} / {result.total}</strong></div>
        <div><span>偏差类型</span><strong>{new Set(problems.map(item => item.tag).filter(Boolean)).size} 类</strong><p>{[...new Set(problems.flatMap(item => item.tag ? [item.tag] : []))].join('、') || '暂无标签'}</p></div>
        <div><span>可澄清点</span><strong>{problems.filter(item => item.clarification).length} 处</strong></div>
      </div>}
      <h3>{problems.length ? '有问题的要点 · 逐条对照' : paired ? '全文逐句对照' : '全部信息点对照'}</h3>
      {!anonymous && !problems.length && paired && <ol>{Array.from({ length: Math.max(paired[0]!.length, paired[1]!.length) }, (_, index) => <li key={index}>
        <p>表达者：{paired[0]![index] ?? '—'}</p><p>复述者：{paired[1]![index] ?? '—'}</p>
      </li>)}</ol>}
      {!anonymous && (problems.length ? problems : paired ? [] : result.issues).map((item, index) => <article class="comparison-item" key={item.id}>
        <h4>{index + 1}. {item.category}：{item.original}</h4>
        <p>建议标签：{item.tag ?? '待确认'}</p>
        <p>表达者确认的要点：{item.original}</p>
        <p>表达转写原句：{item.speakerQuote || '未找到对应原句'}</p>
        <p>复述转写原句：{item.listenerQuote || '未找到对应句子'}</p>
        {item.clarification && <p>可澄清：{item.clarification}</p>}
        {(item.listenerNotes ?? (item.listenerNote ? [item.listenerNote] : [])).map((note, index) => <p key={index}>复述者澄清：{note}</p>)}
        {(item.observations ?? (item.observerTag ? [{ tag: item.observerTag, note: item.observerNote }] : [])).map(({ tag, note }, index) =>
          <p key={index}>观察者建议 · {tag}{note ? ` · ${note}` : ''}</p>)}
        {role === 'observer' && stage === 'MUTUAL_CONFIRM' && <div class="review-confirm">
          <label>建议标签<select value={observations[item.id]?.tag ?? item.observerTag ?? tags[0]!} onChange={event => {
            observations[item.id] = { tag: (event.currentTarget as HTMLSelectElement).value, note: observations[item.id]?.note ?? item.observerNote ?? '' };
          }}>
            {tags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
          </select></label>
          <textarea aria-label={`第 ${index + 1} 条观察建议`} maxlength={500} value={observations[item.id]?.note ?? ''}
            onInput={event => {
              observations[item.id] = { tag: observations[item.id]?.tag ?? item.observerTag ?? tags[0]!, note: (event.currentTarget as HTMLTextAreaElement).value };
            }} />
          <button class="secondary" disabled={busy || !observations[item.id]?.note.trim()} onClick={() => {
            const draft = observations[item.id];
            if (draft) void send('observe', { issueId: item.id, ...draft },
              () => { observations[item.id] = { ...draft, note: '' }; });
          }}>提交观察建议</button>
        </div>}
        {stage === 'MUTUAL_CONFIRM' && !compactReview && item.resolution && <p>待双方确认的结论：{resolutions.find(([value]) => value === item.resolution)?.[1]}</p>}
        {(!item.complete || !item.accurate) && editable && <>
          {role === 'speaker' && <div class="review-fields"><label>标签<select aria-label={`${item.category}标签`} value={choices[item.id]?.tag ?? item.tag ?? tags[0]!} onChange={event => {
            choices[item.id] = { tag: (event.currentTarget as HTMLSelectElement).value, resolution: choices[item.id]?.resolution ?? 'misunderstanding' };
          }}>{tags.map(tag => <option key={tag} value={tag}>{tag}</option>)}</select></label>
            <label>结论<select aria-label={`${item.category}结论`} value={choices[item.id]?.resolution ?? item.resolution ?? 'misunderstanding'} onChange={event => {
              choices[item.id] = { tag: choices[item.id]?.tag ?? item.tag ?? tags[0]!, resolution: (event.currentTarget as HTMLSelectElement).value as Resolution };
            }}>{resolutions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>}
          {stage === 'MUTUAL_CONFIRM' && !compactReview && <div class="review-confirm"><span>表达者：{item.speakerConfirmed ? '已确认' : '待确认'} · 复述者：{item.listenerConfirmed ? '已确认' : '待确认'}</span>
            {role === 'listener' && <><textarea aria-label={`第 ${index + 1} 条澄清`} maxlength={500}
              value={notes[item.id] ?? ''} onInput={event => { notes[item.id] = (event.currentTarget as HTMLTextAreaElement).value; }} />
              <button class="secondary" disabled={busy || !notes[item.id]?.trim() || notes[item.id]?.trim() === item.listenerNote}
                onClick={() => void send('clarify', { issueId: item.id, note: notes[item.id] },
                  () => { notes[item.id] = ''; })}>提交澄清</button></>}
            {role !== 'observer' && <button class="secondary" disabled={busy || (role === 'speaker' ? item.speakerConfirmed : item.listenerConfirmed)} onClick={() => void send('confirm', { issueId: item.id })}>确认这一条</button>}
            {role === 'speaker' && <button class="text-button" disabled={busy} onClick={() => void send('revise', { issueId: item.id, ...choices[item.id] })}>修改标签或结论</button>}
          </div>}
        </>}
      </article>)}
      {isComparison && role === 'speaker' && <button class="primary" disabled={busy} onClick={() => {
        if (javaBackend) void send('open-round-review', {});
        else onLabeling?.();
      }}>{javaBackend ? '开始整轮标注' : compactReview ? '请逐条标注' : '请表达者逐条标注'}</button>}
      {isComparison && role === 'listener' && <p role="status">等待表达者提交标注。</p>}
      {labeling && stage === 'SPEAKER_LABELING' && role === 'speaker' && <button class="primary" disabled={busy} onClick={() => void (compactReview && !atomicReview
        ? completeSoloReview(problems.map(item => ({
          issueId: item.id,
          tag: choices[item.id]?.tag ?? item.tag ?? tags[0]!,
          resolution: choices[item.id]?.resolution ?? item.resolution ?? 'misunderstanding',
        })))
        : send('label', { labels: problems.map(item => ({ issueId: item.id, ...choices[item.id] })) }))}>{compactReview ? '确认' : '提交标注，邀请双方确认'}</button>}
      {stage === 'MUTUAL_CONFIRM' && compactReview && <button class="primary" disabled={busy} onClick={() => void completeSoloReview()}>确认</button>}
      {stage === 'MUTUAL_CONFIRM' && solo && !compactReview && <button class="secondary" disabled={busy} onClick={() => void send('switch-seat', { seat: role === 'speaker' ? 'listener' : 'speaker' })}>切换到{role === 'speaker' ? '复述者' : '表达者'}座位</button>}
      {stage === 'MUTUAL_CONFIRM' && !compactReview && role === 'speaker' && <button class="primary" disabled={busy || !allConfirmed} onClick={() => void send('submit', {})}>表达者提交，查看改写建议</button>}
      {stage === 'MUTUAL_CONFIRM' && !compactReview && <p class="notice">{allowsDisagreement ? '表达者逐条确认后可以提交。复述者未确认的条目不计入本轮结果。' : solo ? '请切换座位分别确认。' : '每条都要由表达者和复述者各自确认。'}修改标签或结论会清除该条旧确认。</p>}
    </section>;
  };
}, { name: 'ComparisonView', props: ['roundId', 'stage', 'version', 'role', 'solo', 'compactReview', 'atomicReview', 'labeling', 'onLabeling', 'onChanged'] });

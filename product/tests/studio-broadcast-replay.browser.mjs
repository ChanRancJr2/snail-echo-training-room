import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ECHO_PRODUCT_ORIGIN ?? 'http://localhost:33128';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname), 'Run only against the local prototype.');
const entry = `${origin}/studio/`;
const oldId = '20000000-0000-4000-8000-000000000001';
const newId = '20000000-0000-4000-8000-000000000002';
const report = {
  level: 5, covered: ['合成要点：饭后一起散步'], missing: [],
  suggestion: '复述后核对时间和活动。', retellTranscript: '合成复述：饭后一起散步。',
};
const archived = Object.freeze({
  id: oldId, title: '合成广播复述验收', durationSeconds: 30,
  sourceAudioUrl: null, retellAudioUrl: null, sourceTranscript: '合成原文：饭后一起散步。',
  keywordHints: ['饭后', '散步'], status: 'ready', report,
});
const listening = {
  ...archived, id: newId, status: 'listening', report: null,
  sourceAudioUrl: `${origin}/synthetic-broadcast.wav`,
};
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE ??
  (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined) });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const unexpected = [];
const errors = [];
const reads = new Map();
let replayRequests = 0;

await context.route('**/api/**', async route => {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (path === '/api/me') return json({ id: 'synthetic-listener', nickname: '合成验收', named: true });
  if (path === '/api/studio/activity') return json({ active: [], recent: [] });
  if (path === `/api/studio/broadcast-attempts/${oldId}/replay`) {
    assert.equal(request.method(), 'POST');
    assert.deepEqual(request.postDataJSON(), {});
    replayRequests += 1;
    return replayRequests === 1 ? json({ error: 'SYNTHETIC_TEMPORARY_FAILURE' }, 503) : json({ id: newId }, 201);
  }
  for (const attempt of [archived, listening]) {
    if (path === `/api/studio/broadcast-attempts/${attempt.id}` && request.method() === 'GET') {
      reads.set(attempt.id, (reads.get(attempt.id) ?? 0) + 1);
      return json(attempt);
    }
  }
  unexpected.push(`${request.method()} ${path}`);
  return json({ error: 'UNEXPECTED_FIXTURE_REQUEST' }, 404);
});

// An isolated synthetic silent clip prevents any object-storage or provider request.
await context.route('**/synthetic-broadcast.wav', route => {
  const pcmBytes = 1600;
  const wav = Buffer.alloc(44 + pcmBytes);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + pcmBytes, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(pcmBytes, 40);
  return route.fulfill({ status: 200, contentType: 'audio/wav', body: wav });
});

try {
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => errors.push(error.message));
  const oldUrl = `${entry}?page=training&broadcast=${oldId}`;
  const replay = page.getByRole('button', { name: '再来一轮', exact: true });
  const reportHeading = page.getByRole('heading', { name: 'AI 复述评级', exact: true });
  async function assertMobileLayout() {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'No horizontal overflow at 390 px.');
    assert.equal(await page.getByRole('button', { name: /^(?:←\s*)?回广场$|^返回广场$/ }).count(), 0);
  }
  async function assertReplayAccessible() {
    assert.equal(await replay.count(), 1, 'The final report has one replay button.');
    await replay.evaluate(button => button.scrollIntoView({ block: 'center' }));
    assert.equal(await replay.isVisible(), true);
    assert.equal(await replay.isEnabled(), true);
    assert.ok(await replay.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return hit === button || button.contains(hit);
    }), 'The replay button is not obscured by the mobile navigation.');
  }

  await page.goto(oldUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await reportHeading.waitFor();
  await page.getByText(report.covered[0], { exact: true }).waitFor();
  await assertMobileLayout();
  await assertReplayAccessible();

  await replay.click();
  await page.getByRole('alert').filter({ hasText: '训练服务暂时不可用，请重试。' }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('broadcast'), oldId, 'A failed replay keeps the original report route.');
  assert.equal(await reportHeading.isVisible(), true);
  await page.getByText(report.covered[0], { exact: true }).waitFor();
  await assertReplayAccessible();
  assert.equal(replayRequests, 1);

  await replay.click();
  await page.waitForURL(url => url.searchParams.get('broadcast') === newId);
  await page.getByRole('heading', { name: '收听表达者录音', exact: true }).waitFor();
  await page.getByRole('button', { name: '播放表达者录音', exact: true }).waitFor();
  assert.equal(await reportHeading.count(), 0);
  assert.equal(await replay.count(), 0);
  assert.equal(replayRequests, 2);
  await assertMobileLayout();
  assert.equal(new URL(page.url()).searchParams.has('room'), false);
  assert.equal(new URL(page.url()).hash, '', 'Replay does not require an invitation.');

  await page.goto(oldUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await reportHeading.waitFor();
  await page.getByText(report.covered[0], { exact: true }).waitFor();
  await assertReplayAccessible();
  assert.equal(archived.status, 'ready');
  assert.deepEqual(archived.report, report);
  assert.ok(reads.get(oldId) >= 2);
  assert.ok(reads.get(newId) >= 1);
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  console.log('Broadcast listener replay passed: report survives a failed replay; retry opens a new listening attempt; old report stays available; one accessible replay action and no overflow at 390 px. Synthetic API fixture only.');
} finally { await browser.close(); }

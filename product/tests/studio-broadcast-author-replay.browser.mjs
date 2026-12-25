import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ECHO_PRODUCT_ORIGIN ?? 'http://localhost:33128';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const sourceId = '10000000-0000-4000-8000-000000000001';
const firstId = '10000000-0000-4000-8000-000000000002';
const secondId = '10000000-0000-4000-8000-000000000003';
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE ??
  (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined) });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const closed = new Set();
const started = new Set();
let successor = firstId;
const sourceState = {
  id: sourceId, version: 1, mode: 'async', status: 'ACTIVE', visibility: 'public', broadcast: true,
  broadcastPublished: true, durationSeconds: 30, retellStyle: 'auditory', topic: '合成续练场景',
  roundId: '10000000-0000-4000-8000-000000000004', roundVersion: 1, stage: 'ASYNC_PENDING',
  activeSeat: null, deadlineAt: null, terminalReason: null, speakerAudioId: null, listenerAudioId: null,
  previousPractice: null, reportRole: null, teen: null,
  you: { memberId: 'synthetic-member', role: 'speaker', ready: false, owner: true },
  members: [{ id: 'synthetic-member', nickname: '合成验收', role: 'speaker', ready: false }],
};
const draft = id => ({ ...sourceState, id, version: started.has(id) ? 2 : 1, status: started.has(id) ? 'ACTIVE' : 'WAITING',
  roundId: started.has(id) ? id + '-round' : null, roundVersion: started.has(id) ? 1 : null,
  stage: started.has(id) ? 'TASK' : null, broadcastPublished: false });
await context.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (path === '/api/me') return json({ id: 'synthetic-owner', nickname: '合成验收', named: true });
  if (path === '/api/studio/activity') return json({ active: [], recent: [] });
  if (path === '/api/rooms') {
    if (closed.has(firstId)) return json({ error: 'ROOM_CLOSED' }, 404);
    return json({ state: draft(firstId), inviteToken: null }, 201);
  }
  if (path === `/api/rooms/${sourceId}/replay-publication`) {
    if (closed.has(successor)) successor = secondId;
    return json({ state: draft(successor), inviteToken: null }, started.has(successor) ? 200 : 201);
  }
  if (path === `/api/rooms/${sourceId}`) return json(sourceState);
  for (const id of [firstId, secondId]) {
    if (path === `/api/rooms/${id}/leave`) { closed.add(id); return json({ status: 'CLOSED' }); }
    if (path === `/api/rooms/${id}/start`) { started.add(id); return json(draft(id)); }
    if (path === `/api/rooms/${id}`) return closed.has(id) ? json({ error: 'ROOM_CLOSED' }, 404) : json(draft(id));
  }
  return json({ error: 'UNEXPECTED_FIXTURE_REQUEST' }, 404);
});
try {
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(`${origin}/?room=${sourceId}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.getByRole('button', { name: '再来一轮', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('room') === firstId);
  await page.getByRole('button', { name: '开始录音', exact: true }).waitFor();
  await page.getByRole('button', { name: '关闭训练室', exact: true }).click();
  await page.getByRole('button', { name: '确认关闭', exact: true }).click();
  await page.waitForURL(url => !url.searchParams.has('room'));
  assert.ok(closed.has(firstId));
  await page.goto(`${origin}/?room=${sourceId}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.getByRole('button', { name: '再来一轮', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('room') === secondId);
  await page.getByRole('button', { name: '开始录音', exact: true }).waitFor();
  await page.goto(`${origin}/?room=${sourceId}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.getByRole('button', { name: '再来一轮', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('room') === secondId);
  assert.equal(started.size, 2);
  console.log('Broadcast author replay passed: closing a successor permits a fresh draft; retries reuse the active draft. Synthetic API fixture only.');
} finally { await browser.close(); }

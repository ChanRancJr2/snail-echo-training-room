import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { chromium } from 'playwright';

const origin = process.env.ECHO_PRODUCT_ORIGIN ?? 'http://127.0.0.1:3188';
const entry = origin + '/studio/';
const liveFixture = process.env.ECHO_STUDIO_LIVE_WAV;
const liveMode = process.env.ECHO_STUDIO_LIVE_MODE;
const selectedModes = (process.env.ECHO_STUDIO_TEST_MODES ?? 'sync,async,solo').split(',');
assert.ok(selectedModes.length && selectedModes.every(mode => ['sync', 'async', 'solo'].includes(mode)));
if (liveFixture) {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname), 'Use the local AI candidate');
  assert.match(liveFixture, /\.wav$/i);
  assert.ok((await stat(liveFixture)).isFile());
}
if (liveMode) assert.ok(liveFixture && ['sync', 'async', 'solo'].includes(liveMode));
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ??
    (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    ...(liveFixture ? [`--use-file-for-fake-audio-capture=${liveFixture}%noloop`] : [])],
});
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const post = (page, path, data) => page.request.post(origin + path, { headers: { Origin: origin }, data });
const cleanup = [];
const sessions = [];
async function open(name) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, permissions: ['microphone'] });
  if (process.env.ECHO_TEST_STORAGE_BRIDGE === '1') {
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname), 'The storage test bridge is local only');
    const approvedUploads = new Set();
    await context.route('**/*', async route => {
      const request = route.request();
      if (!approvedUploads.has(request.url()) || !['PUT', 'OPTIONS'].includes(request.method())) return route.continue();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': origin, 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type',
      } });
      const response = await context.request.fetch(request.url(), {
        method: 'PUT', headers: request.headers(), data: request.postDataBuffer(), timeout: 60000,
      });
      await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': origin } });
    });
    await context.route('**/api/rounds/*/uploads', async route => {
      const response = await route.fetch();
      if (response.ok()) {
        const payload = await response.json();
        if (typeof payload.uploadUrl === 'string') approvedUploads.add(payload.uploadUrl);
      }
      await route.fulfill({ response });
    });
  }
  assert.equal((await context.request.post(origin + '/api/sessions/anonymous', {
    headers: { Origin: origin }, data: { nickname: name },
  })).status(), 200);
  sessions.push(context);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  if (process.env.ECHO_BROWSER_DIAGNOSTICS === '1') {
    page.on('requestfailed', request => {
      const scope = new URL(request.url()).origin === origin ? 'application' : 'external-storage-or-asset';
      console.error('Request failed:', scope, request.method(), request.resourceType(), request.failure()?.errorText);
    });
    page.on('console', message => {
      if (/CORS|Access-Control-Allow-Origin/i.test(message.text())) console.error('Browser blocked a request due to CORS.');
    });
    page.on('response', response => {
      if (response.status() < 400 || !['fetch', 'xhr'].includes(response.request().resourceType())) return;
      const scope = new URL(response.url()).origin === origin ? 'application' : 'external-storage-or-asset';
      console.error('HTTP error:', scope, response.request().method(), response.status());
    });
  }
  return page;
}
async function snapshot(page, id) {
  const response = await page.request.get(origin + '/api/rooms/' + id);
  assert.equal(response.status(), 200);
  return response.json();
}
async function create(page, mode) {
  if (mode === 'sync') {
    const result = await post(page, '/api/rooms', { mode, createKey: randomUUID(), durationSeconds: 30, visibility: 'private', retellStyle: 'keywords' });
    assert.equal(result.status(), 201);
    const created = await result.json();
    cleanup.push([page, created.state.id]);
    await page.goto(entry + '?room=' + created.state.id);
    return created;
  }
  await page.goto(entry + '?page=create', { waitUntil: 'domcontentloaded' });
  if (mode === 'async') {
    await page.getByText('私密房间', { exact: true }).click();
    assert.equal(await page.getByRole('radio', { name: /私密房间/ }).isChecked(), true);
  }
  if (mode === 'solo') await page.getByText('单人练习', { exact: true }).click();
  await button(page, '30 秒').click();
  await page.getByRole('combobox', { name: /复述方式/ }).selectOption('keywords');
  const response = page.waitForResponse(res => new URL(res.url()).pathname === '/api/rooms' && res.request().method() === 'POST');
  await button(page, mode === 'async' ? '创建并录制留言' : '创建单人练习').click();
  const result = await response;
  assert.equal(result.status(), 201);
  const created = await result.json();
  cleanup.push([page, created.state.id]);
  assert.equal(created.state.mode, mode);
  await page.waitForURL(url => url.searchParams.get('room') === created.state.id);
  return created;
}
async function record(page, listener = false) {
  await button(page, '开始录音').click();
  await page.getByText(liveFixture ? listener ? '00:08' : '00:15' : '00:01', { exact: true }).waitFor();
  await button(page, '结束录音').click();
  const uploaded = page.waitForResponse(res => res.url().endsWith('/commit'));
  await button(page, '确认上传并转写').click();
  try { assert.equal((await uploaded).status(), 200); }
  catch (error) {
    if (process.env.ECHO_BROWSER_DIAGNOSTICS === '1') console.error('Recording alerts:', await page.getByRole('alert').allTextContents());
    throw error;
  }
}
const testPoint = '周六上午见面';
async function express(page, mode) {
  if (mode !== 'async') await button(page, '开始表达录音').click();
  await record(page);
  if (liveFixture) await page.getByText('表达录音转写', { exact: true }).waitFor({ timeout: 155000 });
  await page.getByLabel('手动补充（选填）').fill(testPoint);
  await button(page, '添加信息点').click();
  if (liveFixture) {
    await page.getByLabel('手动补充（选填）').fill('如果她觉得累，我们就早点回来。');
    await button(page, '添加信息点').click();
  }
  await button(page, /^确认(重点|并)/).click();
}
async function listen(page) {
  const hints = button(page, '查看关键词提示');
  const playback = button(page, '播放表达者录音');
  await hints.waitFor();
  assert.ok((await hints.boundingBox()).y < (await playback.boundingBox()).y, 'Keyword hints precede playback');
  assert.equal(await page.locator('audio[controls]').count(), 0, 'Playback has one visible control');
  assert.equal(await button(page, '← 回广场').count(), 0);
  await button(page, '开始复述').click();
  await record(page, true);
}
async function archive(host, guest, id) {
  if (liveFixture) {
    await host.getByText('语义对照由方舟生成，请核对实际表达和复述。', { exact: true }).waitFor({ timeout: 155000 });
  }
  await button(host, '开始整轮标注').click();
  await guest.getByLabel('我表达清晰', { exact: true }).check();
  await guest.getByLabel('我有点紧张', { exact: true }).check();
  await button(guest, /保存(澄清|并交棒)/).click();
  await host.getByLabel(testPoint, { exact: true }).check();
  await host.getByLabel('表达完整', { exact: true }).check();
  await button(host, /提交标注/).click();
  if (liveFixture) {
    async function requireArk(page) {
      const source = page.getByText(/^(方舟|规则)建议 ·/);
      await source.waitFor({ timeout: 125000 });
      assert.ok((await source.textContent()).startsWith('方舟'), 'Browser advice used the rules fallback');
    }
    await requireArk(host);
    if (guest !== host) await requireArk(guest);
  }
  await button(host, '归档本轮并查看报告').click();
  await host.getByText('复述者给自己贴标签：我表达清晰、我有点紧张', { exact: false }).waitFor();
  await host.getByText('给复述者贴的标签：表达完整', { exact: false }).waitFor();
  const archived = await snapshot(host, id);
  assert.equal(archived.stage, 'ARCHIVED');
  await host.goto(entry + '?page=report&record=' + archived.roundId, { waitUntil: 'domcontentloaded' });
  await host.getByRole('heading', { name: '人工准确度' }).waitFor();
  await host.getByText('复述者自评 · 我表达清晰、我有点紧张', { exact: true }).waitFor();
  await host.getByText('表达完整', { exact: true }).waitFor();
  return archived;
}

try {
  const host = await open('训练验收甲');
  const guest = await open('训练验收乙');
  const observer = await open('训练验收观察者');
  const modes = liveFixture ? [['sync', false], ['async', false], ['solo', false]]
    : [['sync', false], ['async', true], ['async', false], ['solo', false]];
  for (const [mode, early] of modes.filter(([mode]) => selectedModes.includes(mode) && (!liveMode || liveMode === mode))) {
    console.log(`Starting Studio flow: ${mode}${early ? ' (early join)' : ''}.`);
    const { state, inviteToken } = await create(host, mode);
    const roomPath = '/api/rooms/' + state.id;
    if (mode === 'sync') {
      const password = 'fixture-room';
      const invitation = await post(host, roomPath + '/invitations', { role: 'listener', minutes: 60, maxUses: 1, password });
      assert.equal(invitation.status(), 201);
      await guest.goto(entry + '#invite=' + (await invitation.json()).token, { waitUntil: 'domcontentloaded' });
      await guest.getByLabel('邀请密码', { exact: true }).fill(password);
      await button(guest, '加入训练室').click();
      await guest.waitForURL(url => url.searchParams.get('room') === state.id);
      const observeInvite = await post(host, roomPath + '/invitations', { role: 'observer', minutes: 60, maxUses: 1 });
      assert.equal(observeInvite.status(), 201);
      await observer.goto(entry + '#invite=' + (await observeInvite.json()).token, { waitUntil: 'domcontentloaded' });
      await observer.waitForURL(url => url.searchParams.get('room') === state.id);
      await button(host, '准备好了').click();
      assert.equal(await button(host, '开始本轮').isDisabled(), true);
      await button(guest, '准备好了').click();
    }
    if (mode === 'async' && early) {
      await guest.goto(entry + '#invite=' + inviteToken, { waitUntil: 'domcontentloaded' });
      await guest.getByText('正在等待表达者录音并确认重点。', { exact: true }).waitFor();
    }
    if (mode !== 'async') await button(host, '开始本轮').click();
    await express(host, mode);
    if (mode === 'async') {
      await host.getByText('留言已送达训练室，等待复述者打开。').waitFor();
      if (!early) {
        await guest.goto(entry + '#invite=' + inviteToken, { waitUntil: 'domcontentloaded' });
        await guest.waitForURL(url => url.searchParams.get('room') === state.id);
      }
      const storing = await snapshot(host, state.id);
      const asset = '/api/rounds/' + storing.roundId + '/audio/' + storing.speakerAudioId + '/access';
      assert.equal((await guest.request.get(origin + asset)).status(), 403);
      await button(guest, '打开留言').click();
    }
    if (mode === 'solo') await button(host, /^确认交棒/).click();
    const listener = mode === 'solo' ? host : guest;
    await listen(listener);
    const archived = await archive(host, listener, state.id);
    if (mode === 'sync') {
      assert.equal((await observer.request.get(origin + '/api/rounds/' + archived.roundId + '/comparison')).status(), 403);
    }
    const replaying = mode === 'solo' || early ? host : guest;
    const replayResponse = replaying.waitForResponse(res => res.url().endsWith(roomPath + '/replay'));
    await button(replaying, '再来一轮').click();
    assert.equal((await replayResponse).status(), 200);
    const next = await snapshot(host, state.id);
    assert.equal(next.stage, 'TASK');
    assert.equal(next.status, 'ACTIVE');
    assert.notEqual(next.roundId, archived.roundId);
    assert.equal(next.members.length, mode === 'solo' ? 1 : mode === 'sync' ? 3 : 2);
    if (replaying !== host) await button(host, '再来一轮').click();
    await host.waitForURL(url => url.searchParams.get('room') === state.id);
    assert.equal((await snapshot(host, state.id)).roundId, next.roundId, 'An old report resumes the active next round');
    await listener.reload();
    await listener.getByRole('heading', { name: mode === 'sync' || mode === 'solo' ? '定一个小任务' : '请说出你想表达的', exact: true }).waitFor();
    assert.equal((await snapshot(listener, state.id)).roundId, next.roundId);
    assert.equal((await host.request.get(origin + '/api/rounds/' + archived.roundId + '/comparison')).status(), 200);
    assert.equal((await post(host, roomPath + '/leave', {})).status(), 200);
    console.log(`Studio browser ${liveFixture ? 'real AI' : 'mock AI'} passed: ${mode}${early ? ' (early join)' : ''}.`);
  }
  if (!liveFixture) console.log('Studio React rounds passed: invitations, keywords before playback, privacy, archives, and direct replay with preserved participants.');
  if (process.env.ECHO_TEST_STORAGE_BRIDGE === '1') console.log('Storage boundary: real signed PUT and server commit validated through a local test bridge; browser-to-storage CORS was not validated.');
} finally {
  await Promise.allSettled(cleanup.map(([owner, id]) => post(owner, '/api/rooms/' + id + '/leave', {})));
  await Promise.allSettled(sessions.map(context => context.request.post(origin + '/api/sessions/logout', { headers: { Origin: origin }, data: {} })));
  await browser.close();
}

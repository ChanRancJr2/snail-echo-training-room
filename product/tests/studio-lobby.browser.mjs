import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const origin = process.env.ECHO_PRODUCT_ORIGIN ?? 'http://127.0.0.1:3188';
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ??
    (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});

try {
  const [owner, guest, other] = await Promise.all(['甲', '乙', '丙'].map(async name => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
    const login = await context.request.post(origin + '/api/sessions/anonymous', {
      headers: { Origin: origin }, data: { nickname: '广场测试' + name },
    });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(origin + '/studio/', { waitUntil: 'domcontentloaded', timeout: 20000 });
    return page;
  }));
  const topic = '非公开主题-' + randomUUID().slice(0, 8);
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const post = (page, path, data = {}) => page.request.post(origin + path, { headers: { Origin: origin }, data });
  async function getLobby(page, scope) {
    const response = await page.request.get(origin + '/api/studio/lobby?scope=' + scope);
    assert.equal(response.status(), 200);
    return (await response.json()).items;
  }

  await owner.getByRole('heading', { name: '广场', exact: true }).waitFor();
  await button(owner, '创建').click();
  assert.equal(await owner.getByRole('radio', { name: /私密房间/ }).isChecked(), true);
  await owner.getByText('公开房间', { exact: true }).click();
  await owner.getByLabel('场景主题').fill(topic);
  const response = owner.waitForResponse(res => new URL(res.url()).pathname === '/api/rooms' && res.request().method() === 'POST');
  assert.equal(await button(owner, '立即开始').count(), 0);
  assert.equal(await button(owner, '稍后开始').count(), 0);
  await button(owner, '创建并录制留言').click();
  const created = await response;
  assert.equal(created.status(), 201);
  const { state: draft } = await created.json();
  assert.equal(draft.visibility, 'public');
  assert.equal(draft.broadcast, true);
  await button(owner, '主页').click();
  const mine = owner.getByRole('region', { name: '广场' });
  await owner.reload({ waitUntil: 'domcontentloaded' });
  await button(owner, '我的房间').click();
  await mine.getByText(topic, { exact: true }).waitFor();
  assert.equal((await getLobby(guest, 'public')).some(room => room.id === draft.id), false);
  assert.equal((await post(guest, '/api/rooms/' + draft.id + '/join-public')).status(), 404);
  await post(owner, '/api/rooms/' + draft.id + '/leave');

  const legacy = await post(owner, '/api/rooms', { mode: 'sync', createKey: randomUUID(), topic, visibility: 'public' });
  assert.equal(legacy.status(), 201);
  const { state } = await legacy.json();
  const listing = (await getLobby(guest, 'public')).find(room => room.id === state.id);
  assert.ok(listing);
  assert.equal(JSON.stringify(listing).includes(topic), false);
  assert.equal((await guest.request.get(origin + '/api/rooms/' + state.id)).status(), 403);
  await guest.reload({ waitUntil: 'domcontentloaded' });
  const card = guest.getByRole('listitem').and(guest.locator('[data-room-id="' + state.id + '"]'));
  await card.getByRole('button', { name: '加入' }).click();
  await guest.getByText('复述者 · 你', { exact: true }).waitFor();
  assert.equal((await post(guest, '/api/rooms/' + state.id + '/join-public')).status(), 200);
  assert.equal((await post(other, '/api/rooms/' + state.id + '/join-public')).status(), 409);
  assert.equal((await getLobby(other, 'public')).some(room => room.id === state.id), false);
  assert.equal((await post(owner, '/api/rooms/' + state.id + '/leave')).status(), 200);

  const privateRoom = await post(owner, '/api/rooms', { mode: 'async', createKey: randomUUID(), topic: '私密测试', visibility: 'private' });
  assert.equal(privateRoom.status(), 201);
  const privateId = (await privateRoom.json()).state.id;
  assert.equal((await getLobby(other, 'public')).some(room => room.id === privateId), false);
  assert.equal((await post(other, '/api/rooms/' + privateId + '/join-public')).status(), 404);
  await owner.goto(origin + '/studio/?page=create', { waitUntil: 'domcontentloaded' });
  await owner.getByText('机器练习', { exact: true }).click();
  await owner.getByRole('combobox', { name: /练习素材/ }).selectOption('family');
  const practiceResponse = owner.waitForResponse(res => new URL(res.url()).pathname === '/api/studio/practice-rooms'
    && res.request().method() === 'POST');
  await button(owner, '创建机器练习').click();
  const practiceCreated = await practiceResponse;
  assert.ok([200, 201].includes(practiceCreated.status()));
  const practice = await practiceCreated.json();
  await owner.waitForURL(url => url.searchParams.get('practice') === practice.id);
  await owner.goto(origin + '/studio/?lobby=mine', { waitUntil: 'domcontentloaded' });
  const ownPractice = mine.getByRole('listitem').filter({ hasText: '周六看望外婆' });
  await ownPractice.getByRole('button', { name: '打开' }).click();
  await owner.waitForURL(url => url.searchParams.get('practice') === practice.id);
  assert.equal((await getLobby(other, 'mine')).some(room => room.id === practice.id), false);
  assert.equal((await getLobby(other, 'public')).some(room => room.id === practice.id), false);
  assert.equal((await other.request.get(origin + '/api/studio/practice-rooms/' + practice.id)).status(), 404);
  await owner.getByRole('heading', { name: '周六看望外婆' }).waitFor();
  await owner.reload({ waitUntil: 'domcontentloaded' });
  await owner.getByRole('heading', { name: '周六看望外婆' }).waitFor();
  if (process.env.ECHO_EXPECT_PRACTICE_UNAVAILABLE === '1') {
    await button(owner, '开始复述').click();
    await button(owner, '开始录音').click({ timeout: 30000 });
    await owner.getByText('00:01', { exact: true }).waitFor();
    await button(owner, '结束录音').click();
    const upload = button(owner, '上传复述并开始分析');
    await upload.waitFor();
    assert.equal(await owner.getByRole('checkbox', { name: /我同意上传/ }).count(), 0);
    assert.equal(await upload.isEnabled(), true);
    const response = owner.waitForResponse(res => /\/api\/practice\/analysis\/[^/]+\/audio$/.test(new URL(res.url()).pathname));
    await upload.click();
    assert.equal((await response).status(), 503);
    await owner.getByRole('alert').filter({ hasText: '语音转写服务暂时不可用' }).waitFor();
    assert.equal(await owner.getByRole('heading', { name: '本轮报告' }).count(), 0);
  }
  console.log('Studio lobby passed: create, reload, discover, join, seat conflict, privacy.');
} finally {
  await browser.close();
}

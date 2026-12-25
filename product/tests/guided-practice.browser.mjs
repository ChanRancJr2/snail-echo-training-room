import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const [origin = 'http://localhost:33128', wav] = process.argv.slice(2);
assert.ok(wav, 'Supply a synthetic beginner WAV');
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
await mkdir('test-results/guided-practice', { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`],
});
const errors = [];
const labels = ['主页', '创建', '训练', '工具箱', '记录'];
const routes = ['home', 'create', 'training', 'phrases', 'history'];
const entry = origin + '/studio/';
try {
  const navContext = await browser.newContext();
  assert.equal((await navContext.request.post(origin + '/api/sessions/anonymous', {
    headers: { Origin: origin }, data: { nickname: '导航验收' },
  })).status(), 200);
  const navPage = await navContext.newPage();
  for (const width of [1366, 390, 320]) {
    await navPage.setViewportSize({ width, height: 900 });
    await navPage.goto(entry);
    await navPage.getByRole('button', { name: '开始训练', exact: true }).waitFor();
    const nav = navPage.locator('nav[aria-label="主导航"]:visible');
    assert.deepEqual(await nav.getByRole('button').allTextContents(), labels);
    assert.equal(await navPage.getByText('昵称会话', { exact: true }).count(), 0);
    assert.equal(await navPage.getByRole('button', { name: '新建房间', exact: true }).count(), 0);
    assert.equal(await navPage.getByText('进行中的训练', { exact: true }).count(), 0);
    for (let index = 0; index < labels.length; index++) {
      await nav.getByRole('button', { name: labels[index], exact: true }).click();
      assert.equal(new URL(navPage.url()).searchParams.get('page') ?? 'home', routes[index]);
      assert.equal(await nav.locator('[aria-current="page"]').innerText(), labels[index]);
    }
    await nav.getByRole('button', { name: '工具箱', exact: true }).click();
    const tools = navPage.getByRole('navigation', { name: '工具箱分类' });
    for (const name of ['语句库', '沟通方法学习', '训练方式方法']) {
      await tools.getByRole('button', { name, exact: true }).click();
      assert.equal(await nav.locator('[aria-current="page"]').innerText(), '工具箱');
    }
    await nav.getByRole('button', { name: '主页', exact: true }).click();
    assert.ok(await navPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow at ${width}`);
    await navPage.screenshot({ path: `test-results/guided-practice/home-${width}.png`, fullPage: true });
  }
  await navContext.close();
  console.log('Responsive navigation: five identical destinations at 1366/390/320; toolbox reachable.');

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(entry);
  await button('开始训练').click();
  await page.getByRole('textbox', { name: '昵称', exact: true }).fill('新手流程验收');
  await button('登录并继续').click();
  await page.waitForURL(url => url.searchParams.has('practice'));
  const roomId = new URL(page.url()).searchParams.get('practice');
  const roomPath = '/api/studio/practice-rooms/' + roomId;
  let room = await (await context.request.get(origin + roomPath)).json();
  assert.equal(room.materialId, 'beginner');
  assert.equal(room.durationSeconds, 30);
  assert.equal(await button('← 回广场').count(), 0);
  await button('播放素材原音').click();
  await button('暂停素材原音').waitFor();
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio');
    return audio?.duration > 0 && audio.duration < 10;
  });
  await page.screenshot({ path: 'test-results/guided-practice/beginner-listen.png', fullPage: true });
  await button('开始复述').click();
  await button('开始录音').click();
  await page.getByText('00:06', { exact: true }).waitFor();
  await button('结束录音').click();
  await button('上传复述并开始分析').click();
  await page.getByText('方舟语义对照', { exact: true }).waitFor({ timeout: 250000 });
  console.log('Beginner live audio submitted; real Ark comparison received.');
  const checks = page.getByRole('group', { name: '准确复述的要点（可多选）' }).getByRole('checkbox');
  assert.equal(await checks.count(), 1);
  await checks.check();
  const self = page.getByRole('group', { name: '复述者给自己贴标签' }).getByRole('checkbox');
  assert.equal(await self.count(), 8);
  for (let index = 0; index < 8; index++) await self.nth(index).check();
  await page.getByRole('checkbox', { name: '表达清晰', exact: true }).check();
  await button('确认反馈并生成建议').click();
  // An entirely accurate one-point exercise has no missed-point evidence for model coaching.
  // The existing pipeline deliberately presents a labelled rule suggestion in that case.
  await page.getByText('规则建议', { exact: true }).waitFor({ timeout: 125000 });
  await button('保存并归档').click();
  await button('再来一轮').waitFor();
  await page.reload();
  await button('再来一轮').waitFor();
  room = await (await context.request.get(origin + roomPath)).json();
  assert.equal(room.status, 'archived');
  assert.equal(room.report.listenerSelfTags.length, 8);
  assert.ok(room.report.listenerSelfTags.includes('我很自信'));
  assert.ok(room.report.retellTags.includes('表达清晰'));
  await page.screenshot({ path: 'test-results/guided-practice/beginner-report.png', fullPage: true });
  await button('再来一轮').click();
  await page.waitForURL(url => url.searchParams.has('practice') && url.searchParams.get('practice') !== roomId);
  await button('开始复述').waitFor();
  const nextId = new URL(page.url()).searchParams.get('practice');
  const next = await (await context.request.get(origin + '/api/studio/practice-rooms/' + nextId)).json();
  assert.equal(next.materialId, 'beginner');
  assert.equal(next.status, 'created');
  const oldReport = await context.request.get(origin + '/api/studio/practice-rooms/reports/' + room.analysisId);
  assert.equal(oldReport.status(), 200);
  const repeat = await context.request.post(origin + '/api/studio/practice-rooms', {
    headers: { Origin: origin }, data: { createKey: `replay-${room.analysisId}`, materialId: 'beginner', durationSeconds: 30 },
  });
  assert.equal((await repeat.json()).id, nextId);
  assert.deepEqual(errors, []);
  console.log('Live beginner flow passed: guest entry, one sentence, real ASR/Ark, all self labels persisted, archive/reload/replay and old report preserved.');
  await context.close();
} finally { await browser.close(); }

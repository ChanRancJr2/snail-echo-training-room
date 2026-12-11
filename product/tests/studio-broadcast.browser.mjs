import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { chromium } from 'playwright';

const [site, audio] = process.argv.slice(2);
const origin = new URL(site).origin;
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
assert.match(audio, /\.wav$/i);
assert.ok((await stat(audio)).isFile());

const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ?? (process.platform === 'win32'
    ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${audio}%noloop`],
});
const contexts = [];
const topic = '公开留言本地验收 ' + randomUUID().slice(0, 8);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const post = (page, path, data = {}) => page.request.post(origin + path, { headers: { Origin: origin }, data });
const attemptPath = id => '/api/studio/broadcast-attempts/' + id;

async function session(name) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  contexts.push(context);
  const page = await context.newPage();
  assert.equal((await post(page, '/api/sessions/anonymous', { nickname: name })).status(), 200);
  page.setDefaultTimeout(20000);
  return page;
}

async function record(page, submitLabel) {
  await button(page, '开始录音').click();
  await page.getByText('00:12', { exact: true }).waitFor();
  await button(page, '结束录音').click();
  await button(page, submitLabel).click();
}

function publication(page) {
  return page.getByRole('listitem').filter({ hasText: topic }).getByRole('button', { name: '参与复述' });
}

try {
  const [owner, first, second] = await Promise.all([session('表达验收'), session('复述验收甲'), session('复述验收乙')]);
  await owner.goto(origin + '/?page=create');
  await owner.getByRole('textbox', { name: '场景主题' }).fill(topic);
  await button(owner, '30 秒').click();
  await button(owner, '创建并录制留言').click();
  await owner.waitForURL(url => url.searchParams.has('room'));
  const room = new URL(owner.url()).searchParams.get('room');
  assert.equal(await button(owner, '开始本轮').count(), 0);
  assert.equal((await post(first, '/api/rooms/' + room + '/join-public')).status(), 404);
  await record(owner, '确认上传并转写');
  await owner.getByText('表达录音转写', { exact: true }).waitFor({ timeout: 120000 });
  await owner.getByRole('textbox', { name: '手动补充', exact: true }).fill('周六去看望外婆。');
  await button(owner, '添加信息点').click();
  await button(owner, '确认重点并发布').click();
  await owner.getByRole('heading', { name: '留言已发布' }).waitFor();
  await button(owner, '返回广场').click();
  await owner.waitForURL(url => url.hash === '#lobby-title');

  await Promise.all([first.goto(origin + '/'), second.goto(origin + '/')]);
  await publication(first).click();
  await first.waitForURL(url => url.searchParams.has('broadcast'));
  await publication(second).click();
  await second.waitForURL(url => url.searchParams.has('broadcast'));
  const firstId = new URL(first.url()).searchParams.get('broadcast');
  const secondId = new URL(second.url()).searchParams.get('broadcast');
  assert.notEqual(firstId, secondId);
  for (const [page, foreignId] of [[first, secondId], [second, firstId], [owner, firstId]]) {
    assert.ok([403, 404].includes((await page.request.get(origin + attemptPath(foreignId))).status()));
  }
  await button(first, '开始复述').click();
  const original = await second.locator('audio').elementHandle();
  assert.ok(original);
  await button(second, '播放表达者录音').click();
  await second.waitForFunction(() => document.querySelector('audio')?.currentTime > 0.5);
  await button(second, '开始复述').click();
  assert.equal(await original.evaluate(element => element.paused), true);

  await Promise.all([first, second].map(page => record(page, '提交复述并获取 AI 报告')));
  for (const page of [first, second]) {
    await page.getByRole('heading', { name: 'AI 复述评级' }).waitFor({ timeout: 180000 });
    await page.getByText(/第 [1-5] 级/).waitFor();
    for (const label of ['表达者原音', '我的复述录音']) {
      const player = page.locator('audio').filter({ visible: true }).and(page.locator(`[aria-label="${label}"]`));
      const transcript = await player.getAttribute('aria-details');
      assert.ok(transcript);
      const block = page.locator(`[id="${transcript}"]`);
      await block.getByRole('heading', { name: '逐字转写稿' }).waitFor();
      const content = await block.locator('p').textContent();
      assert.ok(content?.trim() && !content.includes('暂时没有'));
    }
    assert.doesNotMatch(await page.locator('main').innerText(), /复述验收甲|复述验收乙/);
    await button(page, '返回广场').click();
    await page.waitForURL(url => url.hash === '#lobby-title');
    await publication(page).waitFor();
  }
  console.log('Public broadcast passed: one publication, two private attempts, optional playback, AI ratings, return to Plaza.');
} finally {
  await Promise.allSettled(contexts.map(context => context.request.post(origin + '/api/sessions/logout', { headers: { Origin: origin }, data: {} })));
  await browser.close();
}

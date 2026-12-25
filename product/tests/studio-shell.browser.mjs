import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ECHO_PRODUCT_ORIGIN ?? 'http://127.0.0.1:3188';
const atRoot = process.env.ECHO_STUDIO_AT_ROOT === '1';
const entry = origin + (atRoot ? '/' : '/studio/');
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ?? (process.platform === 'win32'
    ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined),
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const errors = [];
async function login(name) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(entry, { waitUntil: 'domcontentloaded' });
  if (atRoot) {
    assert.equal(await page.title(), '回声训练室 V2.1.2');
    await page.getByRole('heading', { name: '广场', exact: true }).waitFor();
  }
  await button(page, '昵称登录').click();
  await page.getByRole('textbox', { name: '昵称', exact: true }).fill(name);
  await button(page, '登录并继续').click();
  await page.getByRole('heading', { name: '你好，' + name, exact: true }).waitFor();
  return page;
}

try {
  const owner = await login('整合验收 A');
  if (atRoot) {
    for (const path of ['/index.html', '/studio/']) {
      const response = await owner.request.get(origin + path);
      assert.equal(response.status(), 200, path);
      const html = await response.text();
      assert.match(html, /<title>回声训练室 V2\.1\.2<\/title>/, path);
      assert.match(html, /<script type="module"[^>]+src="\/studio\/assets\//, path);
    }
  }
  const visitor = await login('整合验收 B');
  await owner.getByText('本周练习', { exact: true }).waitFor();
  await owner.getByRole('heading', { name: '最近训练', exact: true }).waitFor();
  await owner.goto(entry + '?page=phrases');
  await owner.getByText(/当我听到这句话时/).waitFor();
  await button(owner, '收藏我的语句').click();
  const text = '验收语句 ' + Date.now();
  await owner.getByRole('textbox', { name: '语句', exact: true }).fill(text);
  await button(owner, '保存到私人语句').click();
  await owner.getByText('“' + text + '”', { exact: true }).waitFor();
  await button(owner, '带入训练').click();
  assert.equal(await owner.getByRole('textbox', { name: '场景主题' }).inputValue(), text);
  await button(owner, '创建并录制留言').click();
  await owner.waitForURL(url => url.searchParams.has('room'));
  await owner.getByRole('button', { name: '开始录音', exact: true }).waitFor();
  await owner.goto(entry);
  await button(owner, '我的房间').click();
  const createdRoom = owner.locator('[data-room-id]').filter({ hasText: text });
  await createdRoom.getByRole('button', { name: '打开', exact: true }).click();
  await owner.waitForURL(url => url.searchParams.has('room'));
  await button(owner, '关闭训练室').click();
  await button(owner, '确认关闭').click();

  const otherPhrases = await visitor.request.get(origin + '/api/studio/phrases/private');
  assert.equal(otherPhrases.status(), 200);
  assert.deepEqual(await otherPhrases.json(), []);
  const otherRooms = await visitor.request.get(origin + '/api/studio/activity');
  const activity = await otherRooms.json();
  assert.deepEqual(activity.active, []);
  assert.deepEqual(activity.recent, []);

  await owner.goto(entry + '?page=learning');
  await button(owner, '开始学习').click();
  await button(owner, '完成本课').click();
  await owner.getByText('已完成 1 / 4', { exact: true }).waitFor();
  await owner.reload();
  await owner.getByText('已完成 1 / 4', { exact: true }).waitFor();
  await visitor.goto(entry + '?page=learning');
  await visitor.getByText('已完成 0 / 4', { exact: true }).waitFor();
  await owner.goto(entry + '?page=history');
  await owner.getByRole('heading', { name: '每一次练习，都有迹可循' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Studio shell passed: original dashboard, room resume, private phrases, learning persistence and session isolation.');
} finally {
  await browser.close();
}

import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { chromium } from 'playwright';

const [origin, recording] = process.argv.slice(2);
assert.ok(origin && recording, 'Usage: node tests/studio-practice-live.browser.mjs LOCAL_ORIGIN SYNTHETIC.wav');
const site = new URL(origin);
assert.ok(['http:', 'https:'].includes(site.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname));
assert.equal(site.href, site.origin + '/');
assert.match(recording, /\.wav$/i);
assert.ok((await stat(recording)).isFile());
const entry = site.origin + '/studio/';
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE ??
    (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${recording}%noloop`],
});

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const button = name => page.getByRole('button', { name, exact: true });
  const api = path => site.origin + path;
  const headers = { Origin: site.origin };
  const isAudioUpload = request => request.method() === 'POST'
    && /\/api\/practice\/analysis\/[^/]+\/audio$/.test(new URL(request.url()).pathname);
  let uploadCount = 0;
  page.on('request', request => { if (isAudioUpload(request)) uploadCount++; });
  assert.equal((await context.request.post(api('/api/sessions/anonymous'), {
    headers, data: { nickname: '本地机器联调验收' },
  })).status(), 200);
  try {
    await page.goto(entry + '?page=create', { waitUntil: 'domcontentloaded' });
    await page.getByText('机器练习', { exact: true }).click();
    await page.getByRole('combobox', { name: /练习素材/ }).selectOption('family');
    await button('30 秒').click();
    await button('创建机器练习').click();
    await page.waitForURL(url => url.searchParams.has('practice'));
    await button('开始复述').waitFor();
    assert.equal(await button('开始录音').count(), 0);
    await button('播放素材原音').click();
    await button('暂停素材原音').waitFor();
    const original = await page.locator('audio').elementHandle();
    await button('开始复述').click();
    assert.equal(await original.evaluate(audio => audio.paused), true);
    await original.dispose();
    await button('开始录音').click({ timeout: 35000 });
    await page.getByText('00:11', { exact: true }).waitFor();
    await button('结束录音').click();
    const submit = button('上传复述并开始分析');
    await submit.waitFor();
    assert.equal(await page.getByRole('checkbox', { name: /我同意上传/ }).count(), 0);
    assert.equal(await submit.isEnabled(), true);
    await page.getByText(/点击上传后，录音将由服务商转写和分析/).waitFor();
    assert.equal(uploadCount, 0);
    const upload = page.waitForResponse(response => isAudioUpload(response.request()));
    await submit.click();
    assert.equal((await upload).status(), 202);
    assert.equal(uploadCount, 1);
    await page.getByText('方舟语义对照', { exact: true }).waitFor({ timeout: 250000 });
    const checks = page.getByRole('group', { name: '准确复述的要点（可多选）' }).getByRole('checkbox');
    await checks.first().check();
    await page.getByRole('checkbox', { name: '我记不清', exact: true }).check();
    await button('确认反馈并生成建议').click();
    await page.getByText('方舟建议', { exact: true }).waitFor({ timeout: 125000 });
    await page.getByRole('checkbox', { name: '采纳这条建议', exact: true }).check();
    await button('保存并归档').click();
    const reportHeading = page.getByRole('heading', { name: '周六看望外婆 · 复盘报告' });
    await reportHeading.waitFor();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await reportHeading.waitFor();
    await page.getByText('复述者自评：我记不清', { exact: true }).waitFor();
    console.log('Studio machine practice passed in browser: authorized audio upload, Ark results and archive after reload.');
  } finally {
    await context.request.post(api('/api/sessions/logout'), { headers, data: {} });
  }
} finally {
  await browser.close();
}

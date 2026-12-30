const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
// Opt-in integration test. Only the microphone is simulated.
const dir = mkdtempSync(path.join(tmpdir(), 'live-mic-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const wav = path.join(dir, 'mic.wav');
execFileSync('ffmpeg', [
  '-loglevel',
  'error',
  '-i',
  process.env.GPT_LIVE_SAMPLE || path.resolve(__dirname, '../public/voices/marin.mp3'),
  '-af',
  'adelay=7000:all=1,apad=pad_dur=100',
  '-ar',
  '48000',
  '-ac',
  '1',
  wav,
]);
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture=' + wav,
    ],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 200));
  });
  let audio = 0,
    tools = 0,
    postToolAudio = 0,
    postToolText = '';
  page.on('websocket', (ws) => {
    if (!ws.url().includes('gpt-live')) return;
    ws.on('framereceived', ({ payload }) => {
      const e = JSON.parse(payload);
      if (e.type === 'session.output_audio.delta') audio += e.delta.length;
      if (tools && e.type === 'session.output_audio.delta') postToolAudio += e.delta.length;
      if (tools && e.type === 'session.output_transcript.delta') postToolText += e.delta;
      if (e.type === 'error') errors.push(e.error.message);
    });
    ws.on('framesent', ({ payload }) => {
      const e = JSON.parse(payload);
      if (e.item?.type === 'function_call_output') tools++;
    });
  });
  try {
    await page.goto(
      new URL('/agui-gpt-live', process.env.BASE_URL || 'http://localhost:3001').href
    );
    const click = (name) =>
      page.getByRole('button', { name, exact: true }).click({ timeout: 40000 });
    await click('Start conversation');
    await page.getByText('You:', { exact: true }).waitFor({ timeout: 40000 });
    await page.getByText('Assistant:', { exact: true }).first().waitFor({ timeout: 40000 });
    await page.getByText('RUN_FINISHED', { exact: true }).first().waitFor({ timeout: 40000 });
    assert.ok(audio > 0, 'Expected spoken reply');
    await click('Mute');
    await page.getByRole('button', { name: 'Unmute' }).waitFor();
    audio = 0;
    await click('Ask for local time');
    await page.getByText('TOOL_CALL_RESULT', { exact: false }).first().waitFor({ timeout: 40000 });
    const deadline = Date.now() + 40000;
    while ((!postToolAudio || !/\d/.test(postToolText)) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(postToolAudio, 'Missing spoken follow-up after the tool result');
    assert.match(postToolText, /\d/, 'Expected the spoken time in the follow-up');
    await page.getByText('RUN_FINISHED', { exact: true }).nth(1).waitFor({ timeout: 40000 });
    await page.getByText('Assistant:', { exact: true }).nth(1).waitFor();
    assert.match(await page.locator('output').innerText(), /get_time.*\d/);
    assert.equal(await page.getByText('RUN_ERROR', { exact: true }).count(), 0);
    const inspector = page.locator('.live-inspector');
    assert.match(await inspector.innerText(), /get_time.*Completed/);
    assert.equal(tools, 1);
    const scenarios = [
      ['Shopping list', 'update_list', 'input[type=checkbox]'],
      ['Add bread using add_items', 'add_items', 'input[type=checkbox]'],
      ['Dark mode', 'set_theme', '.live-demo[data-theme=dark]'],
      ['Blue background', 'set_background', '.live-demo[data-colored=true]'],
      ['Show revenue', 'show_chart', 'meter'],
      ['Munich weather', 'get_weather', '.live-cards a'],
    ];
    for (const [label, name, selector] of scenarios) {
      const finished = page.getByText('RUN_FINISHED', { exact: true });
      const before = await finished.count();
      if (name === 'add_items') {
        await page.getByRole('textbox').fill(label);
        await click('Send');
      } else await click(label);
      await inspector
        .locator('summary')
        .filter({ hasText: new RegExp(name + '.*Completed') })
        .first()
        .waitFor({ timeout: 40000 });
      await page.locator(selector).first().waitFor();
      if (name === 'add_items') assert.equal(await page.locator(selector).count(), 3);
      await finished.nth(before).waitFor({ timeout: 40000 });
      console.log('Verified', name);
    }
    assert.equal(await inspector.locator('summary').count(), scenarios.length + 1);
    assert.equal(await page.getByText('RUN_ERROR', { exact: true }).count(), 0);
    await click('Stop');
    await page.getByRole('button', { name: 'Start conversation' }).waitFor();
    assert.ok(audio > 0, 'Expected audio on typed turn');
    assert.equal(tools, scenarios.length + 1);
    assert.deepEqual(errors, []);
    console.log('PASS', { postToolAudio, tools });
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(0, 1300));
    throw error;
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.log(String(err).slice(0, 500));
  process.exitCode = 1;
});

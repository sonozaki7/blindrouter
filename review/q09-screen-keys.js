'use strict';
// i. Big screen keys in a windowless Chrome: double Space, held Space, R once, R twice, R then Space.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');

const BPORT = 41228;
const BASE = 'http://127.0.0.1:41220';
let browser = null, prof = null, root = null;

function cdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl); let seq = 0; const waiting = new Map();
    const c = {
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = ++seq;
          const t = setTimeout(() => { waiting.delete(id); rej(new Error(method + ': no answer')); }, 15000);
          waiting.set(id, m => { clearTimeout(t); m.error ? rej(new Error(m.error.message)) : res(m.result); });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      close() { try { ws.close(); } catch (e) {} },
    };
    ws.onopen = () => resolve(c); ws.onerror = () => reject(new Error('cannot reach the browser'));
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && waiting.has(m.id)) { const f = waiting.get(m.id); waiting.delete(m.id); f(m); } };
  });
}
async function ev(c, fn, ...args) {
  const r = await c.send('Runtime.evaluate', { expression: '(' + fn + ')(' + args.map(a => JSON.stringify(a)).join(',') + ')', returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''));
  return r.result.value;
}
async function key(c, type, extras) {
  await c.send('Input.dispatchKeyEvent', Object.assign({ type, windowsVirtualKeyCode: extras.vk, nativeVirtualKeyCode: extras.vk, key: extras.key, code: extras.code, text: extras.text }, extras.repeat ? { autoRepeat: true } : {}));
}

(async () => {
  await waitReady();
  await resetShow();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Screen key question', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');

  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const bin = fs.readdirSync(cache).filter(n => n.startsWith('chromium_headless_shell')).sort().reverse()
    .map(n => fs.readdirSync(path.join(cache, n)).map(d => path.join(cache, n, d, 'chrome-headless-shell')).find(p => fs.existsSync(p))).find(Boolean);
  if (!bin) throw new Error('no chrome-headless-shell');
  prof = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-review2-chrome-'));
  browser = spawn(bin, ['--headless', '--remote-debugging-port=' + BPORT, '--remote-debugging-address=127.0.0.1', '--hide-scrollbars',
    '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--disable-extensions', '--disable-gpu', '--mute-audio',
    '--disable-background-networking', '--disable-sync', '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
  const v = await until(async () => { try { return await (await fetch('http://127.0.0.1:' + BPORT + '/json/version')).json(); } catch (e) { return null; } }, 15000, 'browser');
  root = await cdp(v.webSocketDebuggerUrl);
  const { browserContextId } = await root.send('Target.createBrowserContext', {});
  const { targetId } = await root.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const c = await cdp('ws://127.0.0.1:' + BPORT + '/devtools/page/' + targetId);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(800);
  await until(async () => {
    try { return await ev(c, () => document.body && document.body.classList.contains('host') && document.getElementById('head') && document.getElementById('head').textContent.indexOf('Starting') < 0); }
    catch (e) { return false; }
  }, 15000, 'screen host');

  const snap = async () => ({
    step: (await trip()).step, note: (await trip()).note, asked: (await trip()).asked, show: (await trip()).show,
    screenNote: await ev(c, () => document.getElementById('note').textContent),
    screenStep: await ev(c, () => document.body.className),
  });

  // double Space
  await key(c, 'keyDown', { vk: 32, key: ' ', code: 'Space', text: ' ' });
  await key(c, 'keyUp', { vk: 32, key: ' ', code: 'Space' });
  await sleep(80);
  await key(c, 'keyDown', { vk: 32, key: ' ', code: 'Space', text: ' ' });
  await key(c, 'keyUp', { vk: 32, key: ' ', code: 'Space' });
  await sleep(1200);
  const afterDouble = await snap();
  log('double Space', afterDouble);

  // back to ask for the rest
  await resetShow();
  await say(ann, { t: 'ask', text: 'Screen key question 2', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed2');
  await sleep(500);

  // held Space
  await key(c, 'keyDown', { vk: 32, key: ' ', code: 'Space', text: ' ' });
  await sleep(50);
  await key(c, 'keyDown', { vk: 32, key: ' ', code: 'Space', text: ' ', repeat: true });
  await sleep(50);
  await key(c, 'keyDown', { vk: 32, key: ' ', code: 'Space', text: ' ', repeat: true });
  await sleep(400);
  await key(c, 'keyUp', { vk: 32, key: ' ', code: 'Space' });
  await sleep(1200);
  const afterHold = await snap();
  log('held Space', afterHold);

  await resetShow();
  await say(ann, { t: 'ask', text: 'Screen key question 3', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed3');
  await until(async () => ev(c, () => (window.__dummy, document.body.classList.contains('s-ask'))), 8000, 'screen ask');
  await sleep(400);

  // R once, wait 4 s
  const showBeforeR = (await trip()).show;
  await key(c, 'keyDown', { vk: 82, key: 'r', code: 'KeyR', text: 'r' });
  await key(c, 'keyUp', { vk: 82, key: 'r', code: 'KeyR' });
  await sleep(200);
  const afterR1 = await snap();
  await sleep(4000);
  const afterRwait = await snap();
  log('R once then 4s', { showBeforeR, afterR1, afterRwait, sameShow: afterRwait.show === showBeforeR });

  // R twice
  await key(c, 'keyDown', { vk: 82, key: 'r', code: 'KeyR', text: 'r' });
  await key(c, 'keyUp', { vk: 82, key: 'r', code: 'KeyR' });
  await sleep(150);
  await key(c, 'keyDown', { vk: 82, key: 'r', code: 'KeyR', text: 'r' });
  await key(c, 'keyUp', { vk: 82, key: 'r', code: 'KeyR' });
  await waitReady(15000);
  await sleep(500);
  const afterR2 = await snap();
  log('R twice', afterR2);

  // ask again, R once then Space
  await say(ann, { t: 'ask', text: 'Screen key question 4', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed4');
  await sleep(400);
  const showBeforeRS = (await trip()).show;
  await key(c, 'keyDown', { vk: 82, key: 'r', code: 'KeyR', text: 'r' });
  await key(c, 'keyUp', { vk: 82, key: 'r', code: 'KeyR' });
  await sleep(120);
  await key(c, 'keyDown', { vk: 32, key: ' ', code: 'Space', text: ' ' });
  await key(c, 'keyUp', { vk: 32, key: ' ', code: 'Space' });
  await sleep(1500);
  const afterRS = await snap();
  log('R once then Space', { showBeforeRS, afterRS, resetHappened: afterRS.show !== showBeforeRS });

  c.close();
})().catch(e => { console.error('PROBE FAIL', e); process.exitCode = 1; }).finally(() => {
  if (root) root.close();
  if (browser) browser.kill();
  setTimeout(() => { try { if (prof) fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} process.exit(process.exitCode || 0); }, 500);
});

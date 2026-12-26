'use strict';
// After R once, Space, is a single R enough to wipe the night round because the 3 s confirm is still open?
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const { trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');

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
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}
async function tap(c, vk, key, code, text) {
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, key, code, text });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, key, code });
}

(async () => {
  await resetShow();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Confirm leftover question', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');

  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const bin = fs.readdirSync(cache).filter(n => n.startsWith('chromium_headless_shell')).sort().reverse()
    .map(n => fs.readdirSync(path.join(cache, n)).map(d => path.join(cache, n, d, 'chrome-headless-shell')).find(p => fs.existsSync(p))).find(Boolean);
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
  await until(async () => { try { return await ev(c, () => document.body && document.body.classList.contains('host')); } catch (e) { return false; } }, 15000, 'host');

  const show0 = (await trip()).show;
  await tap(c, 82, 'r', 'KeyR', 'r');
  await sleep(150);
  const afterR = { show: (await trip()).show, step: (await trip()).step, note: await ev(c, () => document.getElementById('note').textContent) };
  await tap(c, 32, ' ', 'Space', ' ');
  await until(async () => (await trip()).step === 'night', 10000, 'night');
  await sleep(400);
  const afterSpace = { show: (await trip()).show, step: (await trip()).step, asked: (await trip()).asked, note: await ev(c, () => document.getElementById('note').textContent) };
  await tap(c, 82, 'r', 'KeyR', 'r');
  await sleep(800);
  const afterSecondR = { show: (await trip()).show, step: (await trip()).step, asked: (await trip()).asked, ready: (await trip()).ready, note: await ev(c, () => document.getElementById('note').textContent) };
  log('R then Space then one R', { show0, afterR, afterSpace, afterSecondR, wiped: afterSecondR.show !== show0 || afterSecondR.asked === 0 });
  c.close();
})().catch(e => { console.error('PROBE FAIL', e); process.exitCode = 1; }).finally(() => {
  if (root) root.close();
  if (browser) browser.kill();
  setTimeout(() => { try { if (prof) fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} process.exit(process.exitCode || 0); }, 500);
});

'use strict';
// If Cedar is stopped (not frozen), delivery fails quickly. Does the new phone line appear when fail is under 8 s?
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execSync } = require('child_process');
const { trip, until, resetShow, sleep, log } = require('./lib');

const BPORT = 41228;
const BASE = 'http://127.0.0.1:41220';
let browser = null, prof = null, root = null;

function cedarPids() {
  try { return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}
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

(async () => {
  await resetShow();
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const bin = fs.readdirSync(cache).filter(n => n.startsWith('chromium_headless_shell')).sort().reverse()
    .map(n => fs.readdirSync(path.join(cache, n)).map(d => path.join(cache, n, d, 'chrome-headless-shell')).find(p => fs.existsSync(p))).find(Boolean);
  prof = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-review2-phone-'));
  browser = spawn(bin, ['--headless', '--remote-debugging-port=' + BPORT, '--remote-debugging-address=127.0.0.1', '--hide-scrollbars',
    '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--disable-extensions', '--disable-gpu', '--mute-audio',
    '--disable-background-networking', '--disable-sync', '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
  const v = await until(async () => { try { return await (await fetch('http://127.0.0.1:' + BPORT + '/json/version')).json(); } catch (e) { return null; } }, 15000, 'browser');
  root = await cdp(v.webSocketDebuggerUrl);
  const { browserContextId } = await root.send('Target.createBrowserContext', {});
  const { targetId } = await root.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const c = await cdp('ws://127.0.0.1:' + BPORT + '/devtools/page/' + targetId);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Page.navigate', { url: BASE + '/p?as=Fastfail' });
  await sleep(800);
  await until(async () => { try { return await ev(c, () => !!document.getElementById('ask')); } catch (e) { return false; } }, 15000, 'form');

  // Keep Cedar dying for a few seconds so both delivery tries can fail inside the 8 s phone window.
  let killing = true;
  const killer = (async () => {
    while (killing) {
      for (const pid of cedarPids()) { try { process.kill(Number(pid), 'SIGTERM'); } catch (e) {} }
      await sleep(150);
    }
  })();
  await sleep(200);
  await ev(c, () => { const ta = document.getElementById('ask'); ta.value = 'Fast fail question'; ta.oninput(); document.querySelector('[data-p="3"]').click(); });
  const t0 = Date.now();
  const marks = [];
  let sawOops = false;
  while (Date.now() - t0 < 12000) {
    const txt = await ev(c, () => document.getElementById('main').innerText.replace(/\s+/g, ' ').slice(0, 220));
    if (/did not go through/.test(txt)) sawOops = true;
    const t = await trip();
    const last = marks[marks.length - 1];
    if (!last || last.txt !== txt) marks.push({ ms: Date.now() - t0, txt, asked: t.asked, cedar: t.providers[2].dots });
    if (sawOops || (Date.now() - t0 > 4000 && /Ask an AI/.test(txt))) break;
    await sleep(200);
  }
  killing = false;
  await killer;
  await until(async () => cedarPids().length, 8000, 'Cedar back');
  log('fast fail phone', { sawOops, ms: Date.now() - t0, marks, cedar: cedarPids() });
  c.close();
})().catch(e => { console.error('PROBE FAIL', e); process.exitCode = 1; }).finally(() => {
  if (root) root.close();
  if (browser) browser.kill();
  setTimeout(() => { try { if (prof) fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} process.exit(process.exitCode || 0); }, 500);
});

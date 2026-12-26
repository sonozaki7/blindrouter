'use strict';
// Phone fail line, and failSeen across a new show. Also used with a frozen company.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const { execSync } = require('child_process');
const { trip, phone, say, mine, until, waitReady, resetShow, sleep, log, host } = require('./lib');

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
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''));
  return r.result.value;
}

(async () => {
  await waitReady();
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
  await c.send('Page.navigate', { url: BASE + '/p?as=Faila' });
  await sleep(800);
  await until(async () => { try { return await ev(c, () => !!document.getElementById('ask')); } catch (e) { return false; } }, 15000, 'phone form');

  const pids = cedarPids();
  for (const pid of pids) process.kill(Number(pid), 'SIGSTOP');
  await ev(c, () => { const ta = document.getElementById('ask'); ta.value = 'Will this fail?'; ta.oninput(); document.querySelector('[data-p="3"]').click(); });
  const t0 = Date.now();
  let first = null;
  try {
    first = await until(async () => {
      const txt = await ev(c, () => document.getElementById('main').innerText);
      return /did not go through/.test(txt) ? txt : null;
    }, 25000, 'fail line');
  } catch (e) { first = 'NO FAIL LINE: ' + (await ev(c, () => document.getElementById('main').innerText)); }
  log('first fail on phone', { ms: Date.now() - t0, text: first });

  for (const pid of pids) { try { process.kill(Number(pid), 'SIGCONT'); } catch (e) {} }
  await sleep(400);

  // retry on the same phone, this time Alder should work
  const formBack = await ev(c, () => !!document.getElementById('ask'));
  if (formBack) await ev(c, () => { document.querySelector('[data-p="1"]').click(); });
  let retried = null;
  try {
    retried = await until(async () => {
      const txt = await ev(c, () => document.getElementById('main').innerText);
      return /tripwire is hidden|Sealing your chat/.test(txt) && !/did not go through/.test(txt) ? txt : null;
    }, 15000, 'retry ui');
  } catch (e) { retried = await ev(c, () => document.getElementById('main').innerText); }
  log('phone retry after fail', { formBack, retried });

  // new show: failSeen is not cleared in phone.html. Fail once more and see if the line appears.
  await resetShow();
  await sleep(800);
  await until(async () => ev(c, () => !!document.getElementById('ask')), 10000, 'form after reset');
  const pids2 = cedarPids();
  for (const pid of pids2) process.kill(Number(pid), 'SIGSTOP');
  await ev(c, () => { const ta = document.getElementById('ask'); ta.value = 'Fail in the next show'; ta.oninput(); document.querySelector('[data-p="3"]').click(); });
  const t1 = Date.now();
  let second = null, sawOops = false, sawForm = false;
  const end = Date.now() + 25000;
  while (Date.now() < end) {
    const txt = await ev(c, () => document.getElementById('main').innerText);
    if (/did not go through/.test(txt)) { sawOops = true; second = txt; break; }
    if (Date.now() - t1 > 9000 && /Ask an AI/.test(txt)) { sawForm = true; second = txt; break; }
    await sleep(200);
  }
  if (!second) second = await ev(c, () => document.getElementById('main').innerText);
  log('fail in next show (failSeen leftover?)', { ms: Date.now() - t1, sawOops, sawForm, text: second });
  for (const pid of pids2) { try { process.kill(Number(pid), 'SIGCONT'); } catch (e) {} }

  c.close();
})().catch(e => {
  try { cedarPids().forEach(pid => { try { process.kill(Number(pid), 'SIGCONT'); } catch (x) {} }); } catch (x) {}
  console.error('PROBE FAIL', e); process.exitCode = 1;
}).finally(() => {
  if (root) root.close();
  if (browser) browser.kill();
  setTimeout(() => { try { if (prof) fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} process.exit(process.exitCode || 0); }, 500);
});

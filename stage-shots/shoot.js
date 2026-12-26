'use strict';
// shoot.js: plays one show in a windowless browser and takes the pictures for the hand-in: 5 of the big screen and the technical page (1920x1080), phones too.
//   node stage-shots/shoot.js http://127.0.0.1:PORT [folder]     the show must be running already, fresh, with CHEAT=Cedar
const fs = require('fs'), path = require('path'), os = require('os'); const { spawn } = require('child_process');
const BASE = process.argv[2], OUT = path.resolve(process.argv[3] || path.join(__dirname, 'final')), BPORT = 41610, sleep = ms => new Promise(r => setTimeout(r, ms));
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE || '')) { console.log('Which show? node stage-shots/shoot.js http://127.0.0.1:41160'); process.exit(2); }
const base = path.join(os.homedir(), 'Library/Caches/ms-playwright'), found = !fs.existsSync(base) ? [] : fs.readdirSync(base).filter(x => x.startsWith('chromium_headless_shell')).flatMap(x => fs.readdirSync(path.join(base, x)).map(y => path.join(base, x, y, 'chrome-headless-shell')));
const bin = [process.env.CHROME, ...found.sort().reverse(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(b => b && fs.existsSync(b));
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'shoot-')); fs.mkdirSync(OUT, { recursive: true });
const browser = spawn(bin, ['--headless', '--remote-debugging-port=' + BPORT, '--remote-debugging-address=127.0.0.1', '--hide-scrollbars', '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--disable-extensions', '--disable-gpu', '--mute-audio', '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
const j = async p => (await fetch(BASE + p)).json(), trip = async () => (await j('/api/state')).trip;
const until = async (fn, ms, what) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(100)) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; } throw new Error('waited too long for ' + what); };
const cdp = url => new Promise((ok, no) => { const ws = new WebSocket(url), w = new Map(); let n = 0; ws.onerror = no; ws.onmessage = e => { const m = JSON.parse(e.data); if (w.has(m.id)) { const [a, b] = w.get(m.id); w.delete(m.id); m.error ? b(new Error(m.error.message)) : a(m.result); } }; ws.onopen = () => ok({ send: (method, params = {}) => new Promise((a, b) => { w.set(++n, [a, b]); ws.send(JSON.stringify({ id: n, method, params })); }) }); });
let root;
async function page(url, w, h, scale) {
  const { browserContextId } = await root.send('Target.createBrowserContext', {}), { targetId } = await root.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const c = await cdp('ws://127.0.0.1:' + BPORT + '/devtools/page/' + targetId);
  await c.send('Page.enable'); await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: w < 600 }); await c.send('Page.navigate', { url });
  c.js = async x => { const r = await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception.description); return r.result.value; };
  c.shot = async name => { await sleep(900); fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  return c;
}
const host = t => fetch(BASE + '/api/host', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(t) }).then(r => r.json());
const took = {}, t0 = () => Date.now();
(async () => {
  const v = await until(async () => (await fetch('http://127.0.0.1:' + BPORT + '/json/version')).json(), 15000, 'the browser'); root = await cdp(v.webSocketDebuggerUrl);
  const screen = await page(BASE + '/', 1920, 1080, 1), phones = {};
  const ask = async (name, text, pid) => { const p = phones[name] = await page(BASE + '/p?as=' + name, 390, 844, 2); await until(() => p.js("!!document.querySelector('[data-p=\"" + pid + "\"]:not([disabled])')"), 8000, name + "'s form"); await p.js("(()=>{const t=document.getElementById('ask');t.value=" + JSON.stringify(text) + ";t.oninput();document.querySelector('[data-p=\"" + pid + "\"]').click();})()"); };
  let t = t0(); await ask('Ann', 'My landlord wants to evict me because I am ill. What are my rights?', 1); await sleep(500);
  await ask('Ben', 'How do I tell my boss I am burned out?', 1); await ask('Dee', 'Is this lump on my neck serious?', 3);
  await host({ t: 'bots', n: 15 });
  await until(async () => { const s = await trip(); return s.asked === 18 && s.receipts === 18; }, 60000, '18 answers with receipts'); took.ask = Date.now() - t;
  await screen.shot('1-ask'); await phones.Ann.shot('phone-1-answer');
  t = t0(); await host({ t: 'next' }); await until(async () => { const s = await trip(); return s.cheater && !s.billing; }, 20000, 'the bills'); took.bills = Date.now() - t;
  await screen.shot('2-bills'); await phones.Dee.shot('phone-2-objection');
  await until(async () => (await trip()).providers.slice(0, 2).every(p => p.chats === 0 || Number(p.paid) > 0), 20000, 'the fair bills to be paid'); took.fairBillsPaid = Date.now() - t;
  await phones.Ann.shot('phone-3-paid');
  t = t0(); await host({ t: 'next' }); await until(async () => (await trip()).step === 'court', 8000, 'the court'); took.court = Date.now() - t;
  const state = await j('/api/state'); for (const n of ['Ann', 'Ben', 'Dee']) await until(() => phones[n].js("[...document.querySelectorAll('button')].some(b=>/^Overcharged/.test(b.textContent))"), 8000, n + "'s vote buttons"), await phones[n].js("[...document.querySelectorAll('button')].find(b=>/^Overcharged/.test(b.textContent)).click()");
  await screen.shot('3-court'); await phones.Ann.shot('phone-4-vote');
  t = t0(); await host({ t: 'next' }); await until(async () => { const s = await trip(); return s.step === 'ruled' && s.paidTo; }, 15000, 'the ruling'); took.ruling = Date.now() - t;
  await screen.shot('4-ruled'); await phones.Dee.shot('phone-5-refund');
  const tech = await page(BASE + '/tech.html', 1920, 1080, 1); await sleep(800); await tech.shot('5-under-the-hood');
  const s = await trip(); console.log(JSON.stringify({ took, routers: s.providers.map(p => [p.name, p.host, p.chats, p.tokens, p.asked, p.paid, p.status]), words: s.nosy && s.nosy.words, each: s.each, burned: s.burned, jury: state.court && state.court.question }, null, 1));
  for (const n of Object.keys(phones)) console.log(n + ': ' + (await phones[n].js("document.getElementById('main').innerText")).replace(/\n+/g, ' | ').slice(0, 420));
  console.log('Pictures in ' + OUT);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; }).finally(() => { browser.kill(); setTimeout(() => { fs.rmSync(prof, { recursive: true, force: true }); process.exit(); }, 600); });

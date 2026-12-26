'use strict';
// widths.js: opens BlindRouter's big screen, phone page and "under the hood" page at 7 widths in every step of the show, looks for clipped or overlapping text, takes photos.
//   node widths.js big     85 people on the cheater's card, long names, long questions
//   node widths.js small   a room of 5
// Different pages are photographed at the same time; the 7 widths of one page one after the other.
// Own copy of the show (big 41192 to 41203, small 41220 to 41231) and own windowless browser (41208 or 41236), so both can run side by side. All stopped at the end.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const TRIP = path.join(__dirname, '..');
const MODE = process.argv[2] === 'small' ? 'small' : 'big';
const OUT = path.join(require('os').tmpdir(), 'trip-width-shots'); fs.mkdirSync(OUT, { recursive: true });
const PORT = MODE === 'small' ? 41220 : 41192, BPORT = PORT + 16, BASE = 'http://127.0.0.1:' + PORT;
const SIZES = [[320, 568], [375, 667], [390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]];
const ONLY = process.env.WIDTHS ? process.env.WIDTHS.split(',').map(Number) : null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let server = null, browser = null, prof = null, problems = 0, said = '';   // said: what the server complained about, printed when the run breaks
const report = [];

function cdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl); let seq = 0; const waiting = new Map();
    const c = { send(method, params = {}) { return new Promise((res, rej) => { const id = ++seq; const t = setTimeout(() => { waiting.delete(id); rej(new Error(method + ': no answer')); }, 15000);
      waiting.set(id, m => { clearTimeout(t); m.error ? rej(new Error(m.error.message)) : res(m.result); }); ws.send(JSON.stringify({ id, method, params })); }); }, close() { try { ws.close(); } catch (e) {} } };
    ws.onopen = () => resolve(c); ws.onerror = () => reject(new Error('cannot reach the browser'));
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && waiting.has(m.id)) { const f = waiting.get(m.id); waiting.delete(m.id); f(m); } };
  });
}
let root = null;
async function openPage(url) {
  const { browserContextId } = await root.send('Target.createBrowserContext', {});
  const { targetId } = await root.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const c = await cdp('ws://127.0.0.1:' + BPORT + '/devtools/page/' + targetId);
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await c.send('Page.navigate', { url }); await sleep(900);
  return c;
}
async function ev(c, fn, ...args) {
  const r = await c.send('Runtime.evaluate', { expression: '(' + fn + ')(' + args.map(a => JSON.stringify(a)).join(',') + ')', returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''));
  return r.result.value;
}
// Runs inside the page: every piece of visible text must be whole, on the page, and not on top of other text.
function audit(isScreen) {
  const out = [], W = innerWidth, H = innerHeight, items = [];
  const desc = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  if (document.documentElement.scrollWidth > W + 1) out.push('page scrolls sideways: ' + document.documentElement.scrollWidth + ' > ' + W);
  for (const el of document.querySelectorAll('body *')) {
    const txt = [...el.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim()).map(n => n.nodeValue.trim()).join(' ');
    const isField = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
    if (!txt && !isField && el.tagName !== 'IMG' && el.tagName !== 'svg') continue;
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    let r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if (txt && cs.display.indexOf('inline') !== 0) { const rg = document.createRange(); rg.selectNodeContents(el); const rr = rg.getBoundingClientRect(); if (rr.width && rr.height && !isField) r = rr; }
    let hiddenAnc = false; for (let a = el; a; a = a.parentElement) { const s = getComputedStyle(a); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') { hiddenAnc = true; break; } }
    if (hiddenAnc) continue;
    const what = desc(el) + ' "' + (txt || el.tagName).slice(0, 40) + '"';
    const ell = cs.textOverflow === 'ellipsis' && cs.overflow !== 'visible';
    if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== 'visible' && el.clientWidth > 0 && cs.display !== 'inline' && !isField && cs.overflowX !== 'auto' && !(/\bpeek\b/.test(el.className) && el.clientWidth > 70)) out.push((ell ? 'ELLIPSIS ' : 'CUT inside itself ') + what);
    if (r.right > W + 1 || r.left < -1) out.push('OFF the side ' + what + ' [' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + W + ']');
    if (isScreen && document.body.scrollHeight <= H + 1 && (r.bottom > H + 1)) out.push('BELOW the screen ' + what);
    let cut = false;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const ar = a.getBoundingClientRect();
      const sideways = s.overflowX === 'auto' || s.overflowX === 'scroll', down = s.overflowY === 'auto' || s.overflowY === 'scroll';
      if ((!sideways && (r.right > ar.right + 1.5 || r.left < ar.left - 1.5)) || (!down && (r.bottom > ar.bottom + 1.5 || r.top < ar.top - 1.5))) {
        const gone = r.left >= ar.right - 1 || r.top >= ar.bottom - 1;
        out.push((gone ? 'HIDDEN whole by ' : 'CUT by ') + desc(a) + ': ' + what); cut = true; break;
      }
    }
    if (!cut && txt) items.push({ el, r, what });
  }
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i], b = items[j]; if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (w > 2 && h > 3) out.push('OVERLAP ' + a.what + ' with ' + b.what);
  }
  return out;
}
async function look(c, name, isScreen) {
  for (const [w, h] of SIZES) {
    if (ONLY && !ONLY.includes(w)) continue;
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: !isScreen && w < 700 });
    await sleep(450);
    const found = await ev(c, audit, isScreen);
    const tall = await ev(c, () => Math.max(document.documentElement.scrollHeight, innerHeight));
    if (tall > h) { await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: Math.min(tall, 6000), deviceScaleFactor: 1, mobile: !isScreen && w < 700 }); await sleep(150); }
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, MODE + '-' + name + '-' + w + '.png'), Buffer.from(shot.data, 'base64'));
    const hard = found.filter(x => !/^ELLIPSIS|^HIDDEN whole/.test(x)), soft = found.length - hard.length;
    const cnt = {}; for (const x of found) { const k = x.replace(/"[^"]*"/g, '""').replace(/\[.*\]/, ''); cnt[k] = (cnt[k] || 0) + 1; }
    problems += hard.length;
    report.push((hard.length ? 'BAD ' : 'ok  ') + name + ' @' + w + (tall > h ? ' (scrolls to ' + tall + ')' : '') + (found.length ? '\n' + Object.entries(cnt).slice(0, 12).map(([k, n]) => '        ' + n + 'x ' + k).join('\n') : ''));
  }
}
const web = async (method, p, body) => { const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => ({})); };
const host = t => web('POST', '/api/host', t);
const trip = async () => (await web('GET', '/api/state')).trip || {};
async function until(fn, ms, what) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited too long for ' + what); await sleep(100); } }
const fake = []; let k = 0;
async function pretend(name, text, provider) { const key = 'widths-phone-' + (k++) + '-' + Math.random().toString(36).slice(2) + 'xxxxxxxx'; fake.push({ key, name }); await web('POST', '/api/msg', { key, name, msg: { t: 'ask', text, provider } }); }
const LONGQ = 'I think my business partner of eleven years has been moving money out of our shared account without telling me, and I do not know whether to confront him or a lawyer';
const NAMES = ['Wolfeschlegelsteinhau', 'Maria-Fernanda Gómez', 'Bartholomew Maximus', 'Åsa', 'Li', 'Christopher-Alexander', 'Nguyễn Thị Minh Khai', 'Oluwaseun Adebayo-Ife', 'Ann', 'Jo', 'Sebastián', 'Annabelle-Rose W.'];

async function main() {
  server = spawn(process.execPath, [path.join(TRIP, 'server.js')], { cwd: TRIP, stdio: ['ignore', 'ignore', 'pipe'], env: Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), HOST: '127.0.0.1', CHEAT: 'Cedar', REAL: '', ZKTLS: '', OBJECT_SECONDS: '22', JURY_SECONDS: '', NAME: '', COURT: '' }) });
  server.stderr.on('data', d => { said = (said + d).slice(-3000); });
  await until(async () => { try { return (await trip()).ready; } catch (e) { return false; } }, 30000, 'the server');
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const bin = fs.readdirSync(base).filter(n => n.startsWith('chromium_headless_shell')).sort().reverse().map(n => fs.readdirSync(path.join(base, n)).map(d => path.join(base, n, d, 'chrome-headless-shell')).find(p => fs.existsSync(p))).find(Boolean);
  prof = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-widths-'));
  browser = spawn(bin, ['--headless', '--remote-debugging-port=' + BPORT, '--remote-debugging-address=127.0.0.1', '--hide-scrollbars', '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--disable-extensions', '--disable-gpu', '--mute-audio', '--disable-background-networking', '--disable-sync', '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
  const v = await until(async () => { try { return await (await fetch('http://127.0.0.1:' + BPORT + '/json/version')).json(); } catch (e) { return null; } }, 15000, 'the browser');
  root = await cdp(v.webSocketDebuggerUrl);

  const screen = await openPage(BASE + '/');
  const vic = await openPage(BASE + '/p?as=' + encodeURIComponent(MODE === 'big' ? 'Wilhelmina Featherst.' : 'Ann'));
  const by = await openPage(BASE + '/p?as=Ben');
  await look(vic, 'phone-1form', false);
  const askFrom = (c, text, p) => ev(c, (text, p) => { const ta = document.getElementById('ask'); ta.value = text; ta.oninput(); document.querySelector('[data-p="' + p + '"]').click(); }, text, p);
  await askFrom(vic, MODE === 'big' ? LONGQ : 'My salary is 90k, is that low?', 3);
  await askFrom(by, 'How do I ask for a raise?', 1);
  if (MODE === 'big') {
    for (let i = 0; i < 84; i++) await pretend(NAMES[i % NAMES.length] + (i >= NAMES.length ? ' ' + i : ''), i % 2 ? LONGQ : 'Is this normal?', 3);
    for (let i = 0; i < 30; i++) await pretend(NAMES[(i + 3) % NAMES.length], LONGQ, 1);
    for (let i = 0; i < 3; i++) await pretend(NAMES[i], 'Hello?', 2);
  } else {
    await pretend('Cho', 'Is this lump serious?', 2); await pretend('Dee', 'Draft a message to my landlord', 3); await pretend('Eli', 'How much debt is too much?', 1);
  }
  const want = MODE === 'big' ? 119 : 5;
  await until(async () => { const t = await trip(); if (t.zktls && !t.zktls.up) throw new Error('a notary was stopped from outside: ' + t.receipts + ' of ' + want + ' receipts'); return t.asked === want && t.providers.every(p => p.people.every(x => x.s !== 'sending')) && t.receipts === want; }, 180000, 'all chats answered, each with a receipt');
  const late = await openPage(BASE + '/p?as=Late');
  await Promise.all([look(screen, 'screen-1ask', true), look(vic, 'phone-2asked', false)]);
  const badN = MODE === 'big' ? 85 : 2, fair = ps => ps.filter(p => p.id !== 3).reduce((a, p) => a + p.chats, 0);
  await host({ t: 'next' });
  // Before the fair bills are paid: OBJECT_SECONDS is long enough to photograph all widths.
  await until(async () => { const t = await trip(); return t.step === 'bills' && !t.billing && t.cheater === 3 && t.objections === badN && t.nosy && t.nosy.routers === 3; }, 60000, 'all bills and objections');
  await Promise.all([look(screen, 'screen-2billed', true), look(by, 'phone-3billed', false), look(vic, 'phone-3objected', false)]);
  if ((await trip()).providers.some(p => Number(p.paid) > 0)) throw new Error('the fair bills were paid before the photos of the bills were finished: raise OBJECT_SECONDS');
  await until(async () => { const t = await trip(); return t.providers.filter(p => p.id !== 3).every(p => Math.abs(Number(p.paid) - p.asked * Number(t.price)) < 1e-9) && fair(t.providers) === want - badN; }, 60000, 'the fair bills to be paid');
  const tech = await openPage(BASE + '/tech.html'); await sleep(1200);              // under the hood, with one objected chat and the routers' own reports on it
  await look(tech, 'tech-bills', false);
  await Promise.all([look(screen, 'screen-2paid', true), look(by, 'phone-4paid', false), look(late, 'phone-4late', false)]);
  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'court', 10000, 'the court');
  const court = (await web('GET', '/api/state')).court;
  for (let i = 0; i < fake.length; i++) await web('POST', '/api/msg', { key: fake[i].key, name: fake[i].name, msg: { t: 'vote', id: court.id, option: i % 4 ? 0 : 1 } });
  await look(vic, 'phone-5jury', false);
  await ev(vic, () => document.querySelector('[data-opt="0"]').click()); await sleep(400);
  await Promise.all([look(screen, 'screen-3court', true), look(vic, 'phone-6voted', false)]);
  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'ruled', 20000, 'the ruling');
  await sleep(600);
  await Promise.all([look(screen, 'screen-4ruled', true), look(vic, 'phone-7refunded', false), look(by, 'phone-7other', false), look(tech, 'tech-ruled', false)]);
}
main().catch(async e => {
  problems++; console.log('BROKE: ' + (e.stack || e) + (said ? '\nThe server said:\n' + said : ''));
  const t = await trip().catch(() => ({})); console.log(JSON.stringify({ step: t.step, billing: t.billing, asked: t.asked, receipts: t.receipts, objections: t.objections, nosy: t.nosy && t.nosy.routers, routers: (t.providers || []).map(p => [p.name, p.chats, p.billed, p.unpaid]) }));
}).finally(() => {
  console.log(report.join('\n')); console.log('\n' + MODE + ': ' + problems + ' hard problem' + (problems === 1 ? '' : 's') + '. Photos in ' + OUT);
  if (root) root.close(); if (browser) browser.kill(); if (server) server.kill();
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} process.exit(problems ? 1 : 0); }, 800);
});

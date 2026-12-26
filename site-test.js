'use strict';
// site-test.js: the website for one visitor (solo.js, public/site.*): credits in and out, an honest bill, a padded bill, and that the show does not notice.
// Run: node site-test.js   (about 40 seconds; own server on 41620 to 41632 and pretend AI companies only)
const { spawn, execFileSync } = require('child_process');
const PORT = 41620, BASE = 'http://127.0.0.1:' + PORT, BILL = 15, SECRET = 'zebra salary ninety', sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0, failed = 0, out = '', child = null;
const check = (ok, what, extra) => { n++; if (!ok) failed++; console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + JSON.stringify(extra))); };
const get = async (p, h) => { const r = await fetch(BASE + p, { headers: h || {} }); return { status: r.status, text: await r.text() }; };
function visitor() {
  const v = { key: null };
  v.web = async (method, p, body) => { const r = await fetch(BASE + p, { method, headers: Object.assign({ 'content-type': 'application/json' }, v.key ? { 'x-account': v.key } : {}), body: body && JSON.stringify(body) }); const j = await r.json(); if (j.key && p !== '/api/routes') v.key = j.key; return Object.assign(j, { status: r.status }); };
  v.account = () => v.web('GET', '/api/account');
  v.ask = async (route, text) => { const a = await v.web('POST', '/api/chat', { route, text }); if (!a.id) return a; for (const end = Date.now() + 40000; Date.now() < end; await sleep(150)) { const c = await v.web('GET', '/api/chat?id=' + a.id); if (['paid', 'refunded', 'unbilled', 'failed'].includes(c.state)) return c; } return { state: 'timeout' }; };
  return v;
}
const near = (a, b) => Math.abs(Number(a) - b) < 1e-9;
(async () => {
  const env = Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), CHEAT: 'Cedar', HOST: '127.0.0.1', COURT: '', REAL: '', ZKTLS: '', HOST_CODE: 'abc-host', SITE_BILL_SECONDS: String(BILL), PUBLIC_URL: 'https://blindrouter.example' }); delete env.DEEPSEEK_API_KEY;
  child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env }); child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 150 && !/is ready/.test(out); i++) await sleep(200);
  const showOf = async () => { const t = JSON.parse((await get('/api/state')).text).trip; return [t.step, t.asked, t.show, t.contract].join(); }, before = await showOf();
  const far = { 'x-forwarded-for': '203.0.113.9' };
  check(/site\.js/.test((await get('/', far)).text), 'a visitor from outside gets the website at the front address');
  check(!/site\.js/.test((await get('/')).text) && !/site\.js/.test((await get('/?host=abc-host', far)).text) && !/site\.js/.test((await get('/screen', far)).text), 'this laptop, the private host link and /screen still get the big screen');
  check((await Promise.all(['/agent', '/home', '/models', '/model', '/routers', '/chat', '/activity', '/credits', '/how'].map(p => get(p, far)))).every(r => r.status === 200 && /site\.js/.test(r.text)), 'all nine pages of the website open');

  const ann = visitor(), ben = visitor();
  const [fair, bad] = [await ann.ask(1, SECRET), await ann.ask(3, SECRET)], a = await ann.account();
  check(fair.state === 'paid' && fair.billed === fair.tokens && fair.paid === fair.tokens && fair.saw.words === 0 && fair.saw.bytes > 1000, 'an honest router is paid exactly what its receipt shows, and could read 0 words', fair.state);
  check(bad.state === 'refunded' && bad.billed === bad.tokens * 10 && bad.paid === 0 && near(bad.refund, 0.001) && near(bad.share, 5), 'a padded bill is caught: the held money and half of the deposit come back, the router gets nothing', bad.state);
  check(near(a.credits, 1 - fair.tokens / 1e6 + 5) && near(a.held, 0), 'the credits in the contract are right to the last token', a.credits);
  check(!Buffer.from(bad.saw.sample, 'base64').toString('latin1').includes('zebra') && !(bad.receipt.text || '').includes('zebra'), 'neither the router\'s bytes nor the receipt hold a word of the chat');
  for (const [method, steps] of [['card', 1], ['usdc', 3], ['crypto', 2]]) { const before = Number((await ann.account()).credits), r = await ann.web('POST', '/api/credits', { method, amount: 12.5 }); check(near(r.credits, before + 12.5) && r.steps.length === steps, 'paying in with ' + method + ' puts $12.50 into the contract', r); }
  const wrong = await Promise.all([-5, 0, 'x', 1e9, null].map(amount => ann.web('POST', '/api/credits', { method: 'card', amount })));
  check(wrong.every(r => r.status === 400), 'wrong amounts are refused', wrong.map(r => r.status));
  const o = await ann.web('POST', '/api/cashout', {});
  check(near(o.credits, 0) && o.log.slice(-1)[0].kind === 'cashout', 'all unused credits can be taken out', o.credits);
  check(/Not enough credits/.test((await ann.ask(2, 'Hello?')).error || ''), 'without credits no chat is sent');
  const b = await ben.account(); check(near(b.credits, 1) && b.log.length === 0 && !b.contract, 'another visitor sees none of this');
  await ben.web('POST', '/api/credits', { method: 'card', amount: 1 });
  const pair = await Promise.all([ben.ask(3, 'one'), ben.ask(3, 'two'), ben.ask(2, 'three')]); check(pair[0].state === 'refunded' && pair[1].state === 'refunded' && pair[2].state === 'paid', 'three chats of one visitor at the same time', pair.map(c => c.state));
  // a buyer with no human (agent-demo.mjs) objects by itself; one that stays silent pays the padded bill
  const demo = new Promise(r => { const k = spawn(process.execPath, ['agent-demo.mjs', BASE], { cwd: __dirname }); let t = ''; k.stdout.on('data', d => { t += d; }); k.stderr.on('data', d => { t += d; }); k.on('exit', code => r({ code, t })); });
  const quiet = visitor(); await quiet.web('POST', '/api/credits', { method: 'card', amount: 1, agent: true });
  const [ran, silent] = await Promise.all([demo, quiet.ask(3, 'Nobody objects here')]);
  check(ran.code === 0 && /matches the receipt/.test(ran.t) && /10 times the receipt/.test(ran.t) && /Objected/.test(ran.t) && /appeals to Kleros: a new case/.test(ran.t) && /Kleros court program told the contract: overcharged\s+transaction 0x[0-9a-f]{64}/.test(ran.t) && /Money back, plus \$5\.00/.test(ran.t) && /2 bills checked, 1 overcharge caught, 0 humans/.test(ran.t), 'the agent script pays the honest bill, objects to the padded one, and the Kleros court program gives it its money back', ran);
  check(silent.state === 'paid' && silent.billed === silent.tokens * 10 && silent.paid === silent.billed, 'a buyer who stays silent pays the padded bill: the objection really is the agent\'s own', silent.state);
  check((await quiet.web('POST', '/api/object', { id: silent.id })).status === 400 && (await ann.web('POST', '/api/object', { id: bad.id })).status === 404 && (await quiet.web('POST', '/api/object', { id: bad.id })).status === 404, 'too late, or for somebody else\'s chat, an objection is refused');
  const open = (await Promise.all(['/api/state', '/api/routes', '/api/case', '/api/tech', '/api/account'].map(p => get(p, far)))).map(r => r.text).join('');
  check(!open.includes('zebra') && !open.includes(fair.answer) && !open.includes(ann.key), 'no open list shows a chat, an answer or an account number');
  const lost = await get('/nope', far); check(lost.status === 404 && /site\.js/.test(lost.text) && (await get('/nope.js', far)).status === 404, 'a wrong address gets a page with a way back');
  check((await get('/api/chat?id=' + '0'.repeat(32))).status === 404, 'a guessed chat number finds nothing');
  const odd = { toString: 1, valueOf: 1 }, strange = await Promise.all([['/api/chat', { route: odd, text: 'x' }], ['/api/chat', { route: 1, text: odd }], ['/api/credits', { method: odd, amount: odd }], ['/api/msg', { key: 'k'.repeat(32), name: odd, msg: { t: 'name', name: odd } }]].map(([p, b]) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.status, () => 0)));
  await sleep(200); check(strange.slice(0, 3).every(s => s >= 400 && s < 500) && strange[3] > 0 && (await get('/api/routes')).status === 200, 'strange requests are refused and the server goes on', strange);
  check((await ann.web('GET', '/api/chat?id=' + bad.id)).status === 200 && (await ben.web('GET', '/api/chat?id=' + bad.id)).status === 404 && (await get('/api/chat?id=' + bad.id)).status === 404, 'somebody else\'s chat stays closed, even with its number');
  // the sealed chip (a stand-in): Birch's AI company is level 3. A good statement passes, a changed program is refused before money or words move
  const S = require('./sealed'), birch = (await ben.web('GET', '/api/routes')).routes[1], nonce = 'ab'.repeat(16), stOf = async swap => (await ben.web('GET', '/api/sealed?route=2&nonce=' + nonce + (swap ? '&swap=1' : ''))).statement;
  const good = S.check(await stOf(), Object.assign({ nonce }, birch.chip)), bent = S.check(await stOf(true), Object.assign({ nonce }, birch.chip)), dan = visitor();
  check(birch.level === 3 && birch.chip.program === S.fingerprintOfFile(__dirname + '/company.js') && good.ok && !bent.ok && bent.code === 'program', 'a sealed chip: its statement for the published program passes, for another program it is refused', [good, bent]);
  const f = async swap => { const c = await dan.web('POST', '/api/chat', { route: 2, text: 'sealed?', swap }); for (let i = 0; i < 150; i++, await sleep(150)) { const v = await dan.web('GET', '/api/chat?id=' + c.id); if (['paid', 'refunded', 'unbilled', 'failed'].includes(v.state)) return v; } return {}; };
  const [sent, unsent] = [await f(false), await f(true)]; check(sent.state === 'paid' && sent.sealed.ok && unsent.state === 'failed' && /program is not the published one/.test(unsent.failed) && !unsent.tx.held && !unsent.answer && !unsent.saw, 'without a good proof no money is held and no word is sent', [sent.state, unsent.state, unsent.failed]);
  // Birch's notary stops: the chat is answered, nobody is paid, and the held money comes back by itself
  const pids = execFileSync('pgrep', ['-f', 'trip-zktls notary --listen 127.0.0.1:' + (PORT + 10) + ' ']).toString().trim().split('\n'); pids.forEach(p => process.kill(Number(p)));
  await sleep(500); const cy = visitor(), none = await cy.ask(2, 'No receipt here?'), held = await cy.account();
  check(pids.length === 1 && none.state === 'unbilled' && !!none.answer && !none.receipt && near(held.credits, 0.999) && near(held.held, 0.001), 'no receipt, no pay: the answer came, the money is only held', [none.state, held.credits, held.held]);
  let back; for (const end = Date.now() + (BILL + 12) * 1000; Date.now() < end; await sleep(500)) { back = await cy.account(); if (near(back.credits, 1)) break; }
  check(near(back.credits, 1) && near(back.held, 0) && back.log.slice(-1)[0].kind === 'back', 'and it comes back when the router\'s time to bill is over', [back.credits, back.held]);
  // the real AI's chats are counted (no real AI here): a visitor's part, the website's half, the day; and only the host sees or fills it
  let day = 1; const b2 = require('./real-budget')({ all: 40, each: 3, day: 60, clock: () => day * 864e5 }), use = (k, n) => { let got = 0; for (let i = 0; i < n; i++) if (b2.leftSite() && b2.mine(k)) { b2.take(k); got++; } return got; };
  const first = [use('ann', 9), use('ben', 9)], many = Array.from({ length: 20 }, (_, i) => use('v' + i, 3)).reduce((s, x) => s + x, 0), show = b2.left(); let phones = 0; while (b2.left()) { b2.take(); phones++; }
  b2.fill(); const again = use('ann', 9); let rest = 0; while (b2.left()) { b2.take(); rest++; } b2.fill(); const dayOver = b2.left(); day++; const tomorrow = b2.left();
  check(first.join() === '3,3' && many === 14 && show === 20 && phones === 20 && again === 3 && rest === 17 && dayOver === 0 && tomorrow === 40, 'real AI chats: 3 of 40 for each visitor, half for the website, the show keeps its own, filling up works but never past the day', [first, many, show, phones, again, rest, dayOver, tomorrow]);
  const fill = async h => { const r = await fetch(BASE + '/api/host', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, h), body: '{"t":"fill"}' }); return [r.status, (await r.json()).real]; };
  const no = await fill(far), yes = await fill(Object.assign({ 'x-host-code': 'abc-host' }, far)); check(no[0] === 403 && no[1] === undefined && yes[0] === 200 && yes[1] === null, 'only the host can see or fill up the real AI chats', [no, yes]);
  const after = await showOf(); check(before === after && /^ask,0,/.test(after), 'the show next door did not notice', [before, after]);
  check(!/Error|failed|could not/.test(out), 'the server printed no error', out.slice(-300));
  console.log(failed ? '\nFAILED: ' + failed + ' of ' + n + ' checks' : '\nALL ' + n + ' CHECKS PASSED');
})().catch(e => { console.error('FAIL', e, out.slice(-400)); failed++; }).finally(async () => { if (child) await new Promise(r => { child.once('exit', r); child.kill(); setTimeout(r, 4000); }); process.exit(failed ? 1 : 0); });

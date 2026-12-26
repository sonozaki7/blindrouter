'use strict';
// site-test.js: the website for one visitor (solo.js, public/site.*): credits in and out, an honest bill, a padded bill, and that the show does not notice.
// Run: node site-test.js   (about 20 seconds; own server on 41620 to 41631 and pretend AI companies only)
const { spawn } = require('child_process');
const PORT = 41620, BASE = 'http://127.0.0.1:' + PORT, SECRET = 'zebra salary ninety', sleep = ms => new Promise(r => setTimeout(r, ms));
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
  const env = Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), CHEAT: 'Cedar', HOST: '127.0.0.1', COURT: '', REAL: '', ZKTLS: '', HOST_CODE: 'abc-host', PUBLIC_URL: 'https://blindrouter.example' }); delete env.DEEPSEEK_API_KEY;
  child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env }); child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 150 && !/is ready/.test(out); i++) await sleep(200);
  const showOf = async () => { const t = JSON.parse((await get('/api/state')).text).trip; return [t.step, t.asked, t.show, t.contract].join(); }, before = await showOf();
  const far = { 'x-forwarded-for': '203.0.113.9' };
  check(/site\.js/.test((await get('/', far)).text), 'a visitor from outside gets the website at the front address');
  check(!/site\.js/.test((await get('/')).text) && !/site\.js/.test((await get('/?host=abc-host', far)).text) && !/site\.js/.test((await get('/screen', far)).text), 'this laptop, the private host link and /screen still get the big screen');
  check((await Promise.all(['/home', '/models', '/model', '/routers', '/chat', '/activity', '/credits'].map(p => get(p, far)))).every(r => r.status === 200 && /site\.js/.test(r.text)), 'all seven pages of the website open');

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
  const pair = await Promise.all([ben.ask(3, 'one'), ben.ask(3, 'two'), ben.ask(2, 'three')]); check(pair[0].state === 'refunded' && pair[1].state === 'refunded' && pair[2].state === 'paid', 'three chats of one visitor at the same time', pair.map(c => c.state));
  const open = (await Promise.all(['/api/state', '/api/routes', '/api/case', '/api/tech', '/api/account'].map(p => get(p, far)))).map(r => r.text).join('');
  check(!open.includes('zebra') && !open.includes(fair.answer) && !open.includes(ann.key), 'no open list shows a chat, an answer or an account number');
  check((await get('/api/chat?id=' + '0'.repeat(32))).status === 404, 'a guessed chat number finds nothing');
  const after = await showOf(); check(before === after && /^ask,0,/.test(after), 'the show next door did not notice', [before, after]);
  check(!/Error|failed/.test(out), 'the server printed no error', out.slice(-300));
  console.log(failed ? '\nFAILED: ' + failed + ' of ' + n + ' checks' : '\nALL ' + n + ' CHECKS PASSED');
})().catch(e => { console.error('FAIL', e, out.slice(-400)); failed++; }).finally(async () => { if (child) await new Promise(r => { child.once('exit', r); child.kill(); setTimeout(r, 4000); }); process.exit(failed ? 1 : 0); });

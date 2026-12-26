// smoke.mjs: plays whole shows against a running server from outside, as phones and a big screen would, up to the Kleros ruling.
//   HOST_CODE=... node deploy/smoke.mjs https://blindrouter.qolso.com [how many shows]
const BASE = process.argv[2], N = Number(process.argv[3] || 1), CODE = process.env.HOST_CODE || '', sleep = ms => new Promise(r => setTimeout(r, ms));
const call = async (p, body, h = {}) => { const r = await fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...h }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
const trip = async () => (await call('/api/state')).json, host = t => call('/api/host', { t }, { 'x-host-code': CODE });
const until = async (fn, ms, what) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(400)) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; } throw new Error('waited too long for ' + what + ': ' + JSON.stringify(((await trip()).trip || {}).note)); };
const must = (ok, what) => { console.log((ok ? 'ok    ' : 'FAIL  ') + what); if (!ok) process.exitCode = 1; };
must((await call('/api/host', { t: 'reset' })).status === 403, 'without the host code nobody can press the buttons');
for (let n = 1; n <= N; n++) {
  const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s', phones = ['Ann', 'Ben', 'Dee'].map(name => ({ name, key: 'smoke-' + name + '-' + Math.random().toString(36).slice(2) + 'xxxxxxxx' }));
  const tell = (p, msg) => call('/api/msg', { key: p.key, name: p.name, msg });
  if ((await trip()).trip.step !== 'ask' || (await trip()).trip.asked) { await host('reset'); await sleep(300); if ((await trip()).trip.asked) await host('reset'); }
  await until(async () => { const t = (await trip()).trip; return t.ready && t.step === 'ask' && !t.asked; }, 40000, 'a fresh show');
  await Promise.all(phones.map((p, i) => tell(p, { t: 'ask', text: 'Is this lump on my neck serious?', provider: [1, 2, 3][i] }))); await host('bots');
  await until(async () => { const t = (await trip()).trip; return t.asked >= 9 && t.receipts === t.asked; }, 40000, 'the receipts');
  const a = at(); await host('next'); await until(async () => { const t = (await trip()).trip; return t.step === 'bills' && !t.billing && t.objections > 0; }, 20000, 'the bills');
  const b = at(); await host('next'); const c = await until(async () => { const s = await trip(); return s.court && s.court.open && s.court; }, 15000, 'the court');
  for (const p of phones) await tell(p, { t: 'vote', id: c.id, option: 0 });
  await host('next'); const k = await until(async () => (await trip()).trip.kleros, 40000, 'the appeal'), d = at();
  const t = await until(async () => { const x = (await trip()).trip; return x.step === 'ruled' && x; }, 90000, 'the Kleros ruling');
  must(t.ruling === 1 && t.kleros.ruling === 1 && t.paidTo === t.objections, 'show ' + n + ': ' + t.asked + ' chats, ' + t.receipts + ' receipts (' + a + '), bills ' + b + ', appeal as Kleros case ' + k.case + ' ' + d + ', ruled and ' + t.paidTo + ' people paid ' + at());
}

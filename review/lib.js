'use strict';
// Shared helpers for review probes. Talks only to 127.0.0.1:41220.
const PORT = Number(process.env.PORT || 41220);
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function web(method, p, body, headers) {
  const r = await fetch(BASE + p, {
    method,
    headers: Object.assign({ 'content-type': 'application/json' }, headers || {}),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  return { status: r.status, json, text };
}
const host = (t, headers) => web('POST', '/api/host', t, headers);
const state = async () => (await web('GET', '/api/state')).json;
const trip = async () => (await state()).trip || {};
const phone = name => ({ name, key: 'review-' + name + '-' + Math.random().toString(36).slice(2) + '-xxxx' });
async function say(ph, msg) {
  const r = await web('POST', '/api/msg', { key: ph.key, name: ph.name, msg });
  return r.json;
}
const mine = async ph => ((await say(ph)).you || {}).mine || {};
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout: ' + (what || 'condition') + ' after ' + ms + ' ms');
    await sleep(50);
  }
}
async function waitReady(ms) {
  return until(async () => { try { const t = await trip(); return t.ready && t.step === 'ask' ? t : null; } catch (e) { return null; } }, ms || 20000, 'show ready');
}
async function resetShow() {
  await host({ t: 'reset' });
  return waitReady(20000);
}
function log(title, obj) {
  console.log('== ' + title + ' ==');
  console.log(typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2));
}

module.exports = { PORT, BASE, sleep, web, host, state, trip, phone, say, mine, until, waitReady, resetShow, log };

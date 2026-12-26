'use strict';
// j. Delivery retry only if the first try failed within 3 s. A crowd queues zkTLS work; a refuse after 3 s may skip the retry.
const { trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync } = require('child_process');

function cedarPids() {
  try { return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}

(async () => {
  await waitReady();
  await resetShow();

  // baseline: kill Cedar, ask at once, see if the 900 ms retry saves the chat
  const before = cedarPids();
  for (const pid of before) process.kill(Number(pid), 'SIGTERM');
  const p = phone('RetryNow');
  await say(p, { t: 'hello' });
  const t0 = Date.now();
  await say(p, { t: 'ask', text: 'Asked as Cedar is dying', provider: 3 });
  let saved = false, chat = null;
  try {
    chat = await until(async () => {
      const c = (await mine(p)).chat;
      const m = await mine(p);
      if (c && c.state === 'armed') return c;
      if (!c && m.failed) return { failed: m.failed };
      return null;
    }, 20000, 'retry outcome');
    saved = !!(chat && chat.state === 'armed');
  } catch (e) { chat = { err: e.message, mine: await mine(p) }; }
  log('kill then immediate ask', { ms: Date.now() - t0, saved, chat, cedar: cedarPids() });

  await until(async () => cedarPids().length, 8000, 'cedar up');
  await resetShow();

  // crowd of 12 on Cedar (zkTLS four at a time), then kill mid-queue and ask one more
  const crowd = [];
  for (let i = 0; i < 12; i++) {
    const ph = phone('Q' + i);
    crowd.push(ph);
    await say(ph, { t: 'hello' });
  }
  const asks = crowd.map((ph, i) => say(ph, { t: 'ask', text: 'Queue ' + i, provider: 3 }));
  await sleep(200);
  const mid = cedarPids();
  for (const pid of mid) process.kill(Number(pid), 'SIGTERM');
  const late = phone('QueueLate');
  await say(late, { t: 'hello' });
  await say(late, { t: 'ask', text: 'Asked into a restarting queue', provider: 3 });
  await Promise.all(asks.map(x => x.catch(() => null)));
  await sleep(8000);
  const states = {};
  let failed = 0, armed = 0;
  for (const ph of crowd.concat([late])) {
    const m = await mine(ph);
    const s = m.chat ? m.chat.state : (m.failed ? 'failed' : 'none');
    states[ph.name] = s;
    if (s === 'failed' || s === 'none') failed++;
    if (s === 'armed') armed++;
  }
  log('kill during crowd queue', { armed, failed, states, asked: (await trip()).asked, sealed: (await trip()).sealed, cedar: cedarPids() });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

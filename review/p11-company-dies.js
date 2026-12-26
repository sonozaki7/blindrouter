'use strict';
// Kill the keeper company in the middle of a show. The server now tries to start it again.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync } = require('child_process');

function cedarPids() {
  try {
    return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  } catch (e) { return []; }
}

(async () => {
  await waitReady();
  await resetShow();
  const before = cedarPids();
  log('Cedar pids before', before);
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Question before the company dies', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');

  if (!before.length) throw new Error('could not find Cedar process');
  for (const pid of before) {
    try { process.kill(Number(pid), 'SIGTERM'); } catch (e) { /* gone */ }
  }
  await sleep(1500);
  const afterKill = cedarPids();
  log('Cedar pids after kill', afterKill);

  await host({ t: 'next' });
  await sleep(8000);
  const t = await trip();
  const chat = (await mine(ann)).chat;
  log('night after Cedar was killed', { step: t.step, keeper: t.keeper, note: t.note, tripped: t.providers[2].tripped, proven: t.providers[2].proven, chat });

  // Can a new question still be asked after reset?
  await resetShow();
  const ben = phone('Ben');
  await say(ben, { t: 'hello' });
  await say(ben, { t: 'ask', text: 'Question after restart', provider: 3 });
  let ok = false, err = null;
  try {
    await until(async () => (await mine(ben)).chat && (await mine(ben)).chat.state === 'armed', 15000, 'reseal');
    ok = true;
  } catch (e) { err = e.message; }
  log('after reset, new Cedar chat', { ok, err, chat: (await mine(ben)).chat, cedar: cedarPids() });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

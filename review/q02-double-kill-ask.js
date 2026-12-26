'use strict';
// b. Stop Cedar twice in a row during Ask, then go to night.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync } = require('child_process');

function cedarPids() {
  try { return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}
async function killCedar(tag) {
  const before = cedarPids();
  log(tag + ' before', before);
  if (!before.length) throw new Error('no Cedar pid');
  for (const pid of before) { try { process.kill(Number(pid), 'SIGTERM'); } catch (e) {} }
  const after = await until(async () => {
    const now = cedarPids();
    return now.length && now[0] !== before[0] ? now : null;
  }, 8000, tag + ' Cedar back');
  await sleep(400);
  log(tag + ' after', after);
  return after;
}

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 3; i++) {
    const ph = phone('K' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
    await say(ph, { t: 'ask', text: 'Ask kill question ' + i, provider: 3 });
  }
  await until(async () => (await trip()).providers[2].dots.filter(d => d === 'armed').length === 3, 20000, '3 armed');

  await killCedar('kill1');
  await killCedar('kill2');

  const extra = phone('After');
  await say(extra, { t: 'hello' });
  await say(extra, { t: 'ask', text: 'Asked after two restarts', provider: 3 });
  let extraOk = false, extraErr = null;
  try {
    await until(async () => (await mine(extra)).chat && (await mine(extra)).chat.state === 'armed', 15000, 'extra armed');
    extraOk = true;
  } catch (e) { extraErr = e.message; }

  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'night', 10000, 'night');
  await until(async () => (await trip()).providers[2].tripped >= (extraOk ? 4 : 3), 25000, 'caught');
  await sleep(2000);
  const t = await trip();
  const states = {};
  for (const ph of phones.concat([extra])) {
    const s = ((await mine(ph)).chat || {}).state || 'none';
    states[ph.name] = s;
  }
  log('night after two Ask kills', {
    extraOk, extraErr, step: t.step, keeper: t.keeper, chats: t.providers[2].chats,
    tripped: t.providers[2].tripped, proven: t.providers[2].proven, dots: t.providers[2].dots, states, note: t.note,
  });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

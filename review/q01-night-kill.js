'use strict';
// a. Stop Cedar during Night, after the cue, before every kept link is opened. 10 chats.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync, spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

function cedarPids() {
  try { return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}
function listPath() {
  const root = os.tmpdir();
  for (const n of fs.readdirSync(root)) {
    if (!n.startsWith('trip-')) continue;
    const p = path.join(root, n, 'Cedar.list');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 10; i++) {
    const ph = phone('N' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
    await say(ph, { t: 'ask', text: 'Night kill question ' + i + ' XYZZYWORD' + i, provider: 3 });
  }
  await until(async () => {
    const t = await trip();
    return t.providers[2].dots.length === 10 && t.providers[2].dots.every(d => d === 'armed') ? t : null;
  }, 30000, '10 armed');

  const before = cedarPids();
  log('Cedar before night', { pids: before, list: listPath() });
  const nextP = host({ t: 'next' });
  await until(async () => (await trip()).step === 'night', 15000, 'night');
  await nextP;
  await sleep(1700); // cue waits 1.5 s, then the crawler starts
  const mid = await trip();
  log('just after crawler start, before kill', { tripped: mid.providers[2].tripped, dots: mid.providers[2].dots, keeper: mid.keeper });
  if (!before.length) throw new Error('no Cedar pid');
  for (const pid of before) { try { process.kill(Number(pid), 'SIGTERM'); } catch (e) {} }
  await sleep(400);
  log('Cedar after SIGTERM', cedarPids());
  await until(async () => {
    const now = cedarPids();
    return now.length && now[0] !== before[0] ? now : null;
  }, 8000, 'Cedar back');
  await until(async () => (await trip()).providers[2].tripped === 10, 25000, '10 tripped');
  await until(async () => (await trip()).providers[2].proven === 10, 40000, '10 proven');

  const after = await trip();
  const names = after.providers[2].people.map(p => p.n);
  const uniq = new Set(names);
  const states = {};
  for (const ph of phones) {
    const s = ((await mine(ph)).chat || {}).state;
    states[s] = (states[s] || 0) + 1;
  }
  const feedTrips = (after.feed || []).filter(e => e.k === 'trip');
  log('after restart crawl', {
    step: after.step, keeper: after.keeper, chats: after.providers[2].chats, tripped: after.providers[2].tripped,
    proven: after.providers[2].proven, people: names, uniqueNames: uniq.size, phoneStates: states,
    feedTripCount: feedTrips.length, feedTripWho: feedTrips.map(e => e.who), note: after.note, cedar: cedarPids(),
  });

  const audit = spawnSync(process.execPath, ['audit.js', 'http://127.0.0.1:41220'], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 120000,
  });
  const out = (audit.stdout || '') + (audit.stderr || '');
  const last = out.trim().split('\n').filter(Boolean).slice(-8);
  log('audit.js', { status: audit.status, last, holds: /CASE HOLDS/.test(out), double: /already appeared/.test(out) });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

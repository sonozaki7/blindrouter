'use strict';
// h. With one failed chat already in the show, press Space. Night should not wait 40 s.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync } = require('child_process');

function cedarPids() {
  try { return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}

(async () => {
  await waitReady();
  await resetShow();
  const ok = phone('OkCedar');
  await say(ok, { t: 'hello' });
  await say(ok, { t: 'ask', text: 'A chat that works', provider: 3 });
  await until(async () => (await mine(ok)).chat && (await mine(ok)).chat.state === 'armed', 20000, 'ok armed');

  const pids = cedarPids();
  for (const pid of pids) process.kill(Number(pid), 'SIGSTOP');
  const bad = phone('FailCedar');
  await say(bad, { t: 'hello' });
  const t0 = Date.now();
  await say(bad, { t: 'ask', text: 'A chat that will fail', provider: 3 });
  const failedMine = await until(async () => {
    const m = await mine(bad);
    return (!m.chat && m.failed) ? m : null;
  }, 30000, 'failed marked');
  const failMs = Date.now() - t0;
  for (const pid of pids) { try { process.kill(Number(pid), 'SIGCONT'); } catch (e) {} }
  await sleep(300);

  const before = await trip();
  const nextAt = Date.now();
  const nextRes = await host({ t: 'next' });
  const nextMs = Date.now() - nextAt;
  const after = await trip();
  log('failed chat then Space', {
    failMs, failedMine, before: { step: before.step, asked: before.asked, sealed: before.sealed, note: before.note, dots: before.providers[2].dots },
    nextMs, next: nextRes.json, after: { step: after.step, note: after.note, asked: after.asked },
    waitedFull40s: nextMs >= 39000,
  });
  await sleep(6000);
  await resetShow();
})().catch(e => {
  try { cedarPids().forEach(pid => { try { process.kill(Number(pid), 'SIGCONT'); } catch (x) {} }); } catch (x) {}
  console.error('PROBE FAIL', e);
  process.exit(1);
});

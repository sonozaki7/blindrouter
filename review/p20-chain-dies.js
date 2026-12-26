'use strict';
// Kill the local test chain in the middle of Ask. Then try to continue.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync } = require('child_process');

function anvilPids() {
  try { return execSync('pgrep -f "anvil --port 41221"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}

(async () => {
  await waitReady();
  await resetShow();
  const before = anvilPids();
  log('anvil before', before);
  if (!before.length) throw new Error('no anvil on 41221');
  for (const pid of before) { try { process.kill(Number(pid), 'SIGTERM'); } catch (e) {} }
  await sleep(400);
  log('anvil after', anvilPids());
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'After the chain died', provider: 3 });
  await sleep(3000);
  const chat = (await mine(ann)).chat || null;
  let t = null, err = null;
  try { t = await trip(); } catch (e) { err = e.message; }
  const n = await host({ t: 'next' }).catch(e => ({ error: e.message }));
  const r = await host({ t: 'reset' }).catch(e => ({ error: e.message }));
  await sleep(1500);
  let t2 = null;
  try { t2 = await trip(); } catch (e) { t2 = { error: e.message }; }
  log('after chain died', { chat, stateErr: err, trip: t && { step: t.step, ready: t.ready, asked: t.asked, note: t.note }, next: n.json || n, reset: r.json || r, afterReset: t2 && { step: t2.step, ready: t2.ready, asked: t2.asked, note: t2.note, error: t2.error } });
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

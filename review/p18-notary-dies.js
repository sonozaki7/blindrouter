'use strict';
// Kill the zkTLS notary. New chats should still go through, without a delivery proof.
const { trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync } = require('child_process');

function notaryPids() {
  try { return execSync('pgrep -f "trip-zktls notary --listen 127.0.0.1:41225"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}

(async () => {
  await waitReady();
  await resetShow();
  const before = notaryPids();
  log('notary before', before);
  if (!before.length) throw new Error('no notary');
  for (const pid of before) { try { process.kill(Number(pid), 'SIGTERM'); } catch (e) {} }
  await sleep(500);
  log('notary after kill', notaryPids());
  const t0 = await trip();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'After the notary died', provider: 1 });
  let chat = null, err = null;
  try {
    await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');
    chat = (await mine(ann)).chat;
  } catch (e) { err = e.message; chat = (await mine(ann)).chat || null; }
  const t1 = await trip();
  log('ask after notary died', { err, chat, zktlsBefore: t0.zktls, zktlsAfter: t1.zktls, asked: t1.asked, sealed: t1.sealed });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

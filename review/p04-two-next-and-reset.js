'use strict';
// Two Space presses, and Reset while a step is moving.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log, web } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'How do I ask for a raise?', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');

  const [a, b] = await Promise.all([host({ t: 'next' }), host({ t: 'next' })]);
  log('two next at once from ask', { a: a.json, b: b.json, step: (await trip()).step });

  await until(async () => {
    const c = (await mine(ann)).chat;
    return c && (c.state === 'proven' || c.state === 'tripped');
  }, 20000, 'trip');
  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'proof');

  // Open court and reset in the same moment, several times.
  const races = [];
  for (let i = 0; i < 6; i++) {
    await resetShow();
    const p = phone('R' + i);
    await say(p, { t: 'hello' });
    await say(p, { t: 'ask', text: 'Race question ' + i, provider: 3 });
    await until(async () => (await mine(p)).chat && (await mine(p)).chat.state === 'armed', 20000, 'armed');
    await host({ t: 'next' });
    await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'proof');
    const courtP = host({ t: 'next' });
    await sleep(5 + i * 3);
    const resetP = host({ t: 'reset' });
    const [c, r] = await Promise.all([courtP, resetP]);
    await waitReady(20000);
    const t = await trip();
    const q = phone('Q' + i);
    await say(q, { t: 'hello' });
    await say(q, { t: 'ask', text: 'After race ' + i, provider: 1 });
    let sealed = false, err = null;
    try {
      await until(async () => (await mine(q)).chat && (await mine(q)).chat.state === 'armed', 12000, 'reseal');
      sealed = true;
    } catch (e) { err = e.message; }
    const after = await trip();
    races.push({
      i, court: c.json, reset: r.json, step: after.step, ready: after.ready, show: after.show,
      asked: after.asked, sealed: after.sealed, note: after.note, resealOk: sealed, err,
      contract: after.contract,
    });
    if (!sealed) break;
  }
  log('reset vs open-court races', races);

  // Reset during ask sealing
  await resetShow();
  const late = phone('Late');
  await say(late, { t: 'hello' });
  const askP = say(late, { t: 'ask', text: 'Still sealing when reset', provider: 3 });
  await sleep(20);
  await host({ t: 'reset' });
  await askP;
  await waitReady();
  const t2 = await trip();
  const lateMine = await mine(late);
  log('reset while sealing', { step: t2.step, asked: t2.asked, lateChat: lateMine.chat || null, show: t2.show });

  // Mash reset
  await Promise.all([host({ t: 'reset' }), host({ t: 'reset' }), host({ t: 'reset' })]);
  await waitReady();
  log('three resets', await trip());
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

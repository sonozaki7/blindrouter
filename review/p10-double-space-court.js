'use strict';
// Two Next presses close together after proofs are in: does the court open and immediately rule?
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log, state } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Double space question', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');
  await host({ t: 'next' });
  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'proof');

  // HTTP waits for each next() to finish, so two overlapping calls run one after the other.
  const [a, b] = await Promise.all([host({ t: 'next' }), host({ t: 'next' })]);
  const t = await trip();
  const st = await state();
  log('two HTTP next after proofs', { a: a.json, b: b.json, step: t.step, ruling: t.ruling, court: st.court, paidTo: t.paidTo });

  // Same thing with no overlap: night -> court, then immediately court -> ruled, with nobody voting.
  await resetShow();
  const ben = phone('Ben');
  await say(ben, { t: 'hello' });
  await say(ben, { t: 'ask', text: 'Second double space', provider: 3 });
  await until(async () => (await mine(ben)).chat && (await mine(ben)).chat.state === 'armed', 20000, 'armed');
  await host({ t: 'next' });
  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'proof');
  const c1 = await host({ t: 'next' });
  const c2 = await host({ t: 'next' });
  const t2 = await trip();
  log('court then immediate rule, nobody voted', { c1: c1.json, c2: c2.json, step: t2.step, ruling: t2.ruling, paidTo: t2.paidTo, chat: (await mine(ben)).chat });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

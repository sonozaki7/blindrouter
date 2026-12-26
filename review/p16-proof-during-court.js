'use strict';
// A proof that arrives after the court opened, but before the ruling, should still count.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log, state } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 3; i++) {
    const ph = phone('D' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
    await say(ph, { t: 'ask', text: 'Court proof ' + i, provider: 3 });
  }
  await until(async () => (await trip()).providers[2].dots.filter(d => d === 'armed').length === 3, 25000, 'armed');
  await host({ t: 'next' });
  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'first proof');
  await host({ t: 'next' });
  if ((await trip()).step === 'night') await host({ t: 'next' });
  await until(async () => (await trip()).step === 'court', 10000, 'court');
  log('court just opened', { proven: (await trip()).providers[2].proven, dots: (await trip()).providers[2].dots });
  await until(async () => (await trip()).providers[2].proven === 3, 20000, 'late proofs during court');
  const st = await state();
  for (const ph of phones) await say(ph, { t: 'vote', id: st.court.id, option: 0 });
  await host({ t: 'next' });
  const t = await trip();
  const chats = [];
  for (const ph of phones) chats.push({ name: ph.name, chat: (await mine(ph)).chat });
  log('ruled after late proofs landed in court', { step: t.step, ruling: t.ruling, paidTo: t.paidTo, each: t.each, chats: chats.map(c => ({ name: c.name, state: c.chat.state, paid: c.chat.paid })) });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

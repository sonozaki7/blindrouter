'use strict';
// Space after some chats are sealed, while others are still sending.
// next() only checks that at least one keeper chat is armed, then cues night at once.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();

  const first = phone('Ready');
  await say(first, { t: 'hello' });
  await say(first, { t: 'ask', text: 'Already sealed question', provider: 3 });
  await until(async () => (await mine(first)).chat && (await mine(first)).chat.state === 'armed', 20000, 'first armed');

  const late = [];
  for (let i = 0; i < 5; i++) {
    const ph = phone('Late' + i);
    late.push(ph);
    await say(ph, { t: 'hello' });
  }
  const asks = late.map((ph, i) => say(ph, { t: 'ask', text: 'Late question ' + i + ' still sealing', provider: 3 }));
  await sleep(20);
  const mid = await trip();
  log('before Space: one armed, others maybe sending', {
    asked: mid.asked, sealed: mid.sealed, dots: mid.providers[2].dots, people: mid.providers[2].people,
  });
  const n = await host({ t: 'next' });
  log('Space', n.json);
  await Promise.all(asks);
  await until(async () => {
    const t = await trip();
    return t.providers[2].dots.every(d => d !== 'sending') ? t : null;
  }, 20000, 'no sending');
  await sleep(8000);
  const after = await trip();
  const chats = [{ name: first.name, chat: (await mine(first)).chat }];
  for (const ph of late) chats.push({ name: ph.name, chat: (await mine(ph)).chat });
  const missed = chats.filter(c => c.chat && c.chat.pid === 3 && c.chat.state === 'armed');
  log('after night', {
    step: after.step, keeper: after.keeper,
    cedar: { chats: after.providers[2].chats, tripped: after.providers[2].tripped, dots: after.providers[2].dots, people: after.providers[2].people },
    chats: chats.map(c => ({ name: c.name, state: c.chat && c.chat.state, pid: c.chat && c.chat.pid })),
  });
  log('RESULT keeper chats left quiet (armed) after night', { missed: missed.length, names: missed.map(c => c.name) });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

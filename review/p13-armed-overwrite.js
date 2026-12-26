'use strict';
// Open a tripwire in the tiny window after the chain says "answered" but before the chat is marked armed.
// We cannot see that window from outside, so we hammer /t/ with tokens recovered from the chain after seal... 
// The tripwire is not on the chain until opened. Instead: ask Birch (browser) so the link is opened WHILE answering,
// then check the chat still ends armed with early>0, not stuck in sending.
const { host, trip, phone, say, mine, until, waitReady, resetShow, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 4; i++) {
    const ph = phone('B' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
    await say(ph, { t: 'ask', text: 'Browse question ' + i, provider: 2 });
  }
  await until(async () => {
    const ms = [];
    for (const ph of phones) ms.push((await mine(ph)).chat);
    return ms.every(c => c && c.state === 'armed') ? ms : null;
  }, 25000, 'birch armed');
  const chats = [];
  for (const ph of phones) chats.push((await mine(ph)).chat);
  const t = await trip();
  log('Birch browse opens links while answering', {
    early: t.providers[1].early, tripped: t.providers[1].tripped,
    chats: chats.map(c => ({ state: c.state, early: c.early })),
  });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

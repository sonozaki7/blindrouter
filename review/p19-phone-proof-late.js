'use strict';
// After the ruling, a phone still marked tripped is handed no new proof window that can succeed.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const zk = require('../zk.js');

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 2; i++) {
    const ph = phone('E' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
    await say(ph, { t: 'ask', text: 'Late phone proof ' + i, provider: 3 });
  }
  await until(async () => (await trip()).providers[2].dots.filter(d => d === 'armed').length === 2, 20000, 'armed');
  await host({ t: 'next' });
  await until(async () => (await mine(phones[0])).prove || (await mine(phones[1])).prove, 20000, 'prove material');
  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'first proof');
  await host({ t: 'next' });
  if ((await trip()).step === 'night') await host({ t: 'next' });
  await host({ t: 'next' }); // rule at once, nobody needs to vote for this probe
  const t = await trip();
  const leftover = [];
  for (const ph of phones) leftover.push({ name: ph.name, mine: await mine(ph) });
  log('after instant ruling', { step: t.step, ruling: t.ruling, leftover: leftover.map(x => ({ name: x.name, state: x.mine.chat && x.mine.chat.state, hasProve: !!x.mine.prove })) });

  // If a leftover phone still has prove material, try to send a real proof now.
  for (const ph of phones) {
    const m = await mine(ph);
    if (m.prove && m.chat && m.chat.state === 'tripped') {
      const b = await zk.prove({ lines: m.prove.lines, salt: m.prove.salt, index: 2, threshold: m.prove.tripwire, nonce: m.prove.nonce, mode: 1 });
      await say(ph, { t: 'proof', proof: b.proof, publicSignals: b.publicSignals, seconds: b.seconds });
      await sleep(800);
      log('late proof send', { name: ph.name, after: (await mine(ph)).chat });
    }
  }
  await sleep(13000);
  const later = [];
  for (const ph of phones) later.push({ name: ph.name, chat: (await mine(ph)).chat, prove: !!(await mine(ph)).prove });
  log('13s later', later);
  await zk.close();
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

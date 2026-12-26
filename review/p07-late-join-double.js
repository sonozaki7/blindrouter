'use strict';
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log, state } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'First question', provider: 3 });
  await say(ann, { t: 'ask', text: 'Second question', provider: 1 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');
  const m = await mine(ann);
  log('same phone asked twice', { chat: m.chat, asked: (await trip()).asked });

  // two tabs = same key
  const tab2 = { name: 'Ann', key: ann.key };
  await say(tab2, { t: 'ask', text: 'Tab two', provider: 2 });
  log('second tab', { asked: (await trip()).asked, chat: (await mine(tab2)).chat });

  await host({ t: 'next' });
  const nightJoiner = phone('NightOwl');
  const nj = await say(nightJoiner, { t: 'hello' });
  log('join during night', { step: (await trip()).step, mine: nj.you && nj.you.mine, tripStep: nj.state && nj.state.app && nj.state.app.trip.step });

  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'proof');
  await host({ t: 'next' });
  if ((await trip()).step === 'night') await host({ t: 'next' });
  await until(async () => (await trip()).step === 'court', 10000, 'court');
  const courtJoiner = phone('Juror');
  const cj = await say(courtJoiner, { t: 'hello' });
  await say(courtJoiner, { t: 'vote', option: 0 });
  const st = await state();
  log('join during court and vote without asking', { court: st.court, mine: (await mine(courtJoiner)) });

  await host({ t: 'next' });
  const ruledJoiner = phone('Late');
  const rj = await say(ruledJoiner, { t: 'hello' });
  log('join after ruling', { step: (await trip()).step, mine: rj.you && rj.you.mine, ruling: (await trip()).ruling });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

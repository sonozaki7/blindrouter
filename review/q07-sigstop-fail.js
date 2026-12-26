'use strict';
// g. Freeze Cedar with SIGSTOP, ask it, see fail time, mine, retry, other companies. Then SIGCONT and finish the show.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log, web } = require('./lib');
const { execSync, spawnSync } = require('child_process');
const path = require('path');

function cedarPids() {
  try { return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}

(async () => {
  await waitReady();
  await resetShow();
  const pids = cedarPids();
  log('Cedar pids', pids);
  if (!pids.length) throw new Error('no Cedar');
  for (const pid of pids) process.kill(Number(pid), 'SIGSTOP');

  const frozen = phone('Frozen');
  const alder = phone('AlderOk');
  const birch = phone('BirchOk');
  await say(frozen, { t: 'hello' });
  await say(alder, { t: 'hello' });
  await say(birch, { t: 'hello' });

  const tAsk = Date.now();
  const cedarAsk = say(frozen, { t: 'ask', text: 'Question while Cedar is frozen', provider: 3 });
  const alderAsk = say(alder, { t: 'ask', text: 'Alder still working?', provider: 1 });
  const birchAsk = say(birch, { t: 'ask', text: 'Birch still working?', provider: 2 });

  let othersMs = null;
  try {
    await until(async () => {
      const a = (await mine(alder)).chat, b = (await mine(birch)).chat;
      return a && a.state === 'armed' && b && b.state === 'armed';
    }, 20000, 'others armed');
    othersMs = Date.now() - tAsk;
  } catch (e) { othersMs = 'timeout ' + e.message; }

  let failMs = null, failMine = null;
  try {
    failMine = await until(async () => {
      const m = await mine(frozen);
      if (m.failed || (m.chat && m.chat.state === 'failed') || (!m.chat && Date.now() - tAsk > 1000 && m.failed)) return m;
      if (!m.chat && m.failed) return m;
      // failed chats are removed from S.chats; mine then has no chat and failed: N
      if (!m.chat && (await trip()).asked >= 2 && Date.now() - tAsk > 2000) {
        const again = await mine(frozen);
        if (!again.chat) return again;
      }
      return null;
    }, 30000, 'cedar fail');
    failMs = Date.now() - tAsk;
  } catch (e) {
    failMs = 'timeout';
    failMine = await mine(frozen);
  }
  await cedarAsk.catch(() => null);
  await Promise.all([alderAsk, birchAsk].map(p => p.catch(() => null)));

  const mid = await trip();
  log('while Cedar frozen', {
    failMs, othersMs, failMine, frozenMine: await mine(frozen),
    alder: (await mine(alder)).chat, birch: (await mine(birch)).chat,
    asked: mid.asked, sealed: mid.sealed, dots: mid.providers.map(p => ({ n: p.name, dots: p.dots, chats: p.chats })),
    note: mid.note,
  });

  // same phone asks again while still frozen? first continue so we can see retry after fail, then also try while... already failed.
  const retry = phone('Frozen'); // different key; use same frozen phone object
  await say(frozen, { t: 'ask', text: 'Trying again after fail', provider: 1 });
  let retryOk = false, retryErr = null, retryChat = null;
  try {
    await until(async () => (await mine(frozen)).chat && (await mine(frozen)).chat.state === 'armed', 15000, 'retry armed');
    retryOk = true;
    retryChat = (await mine(frozen)).chat;
  } catch (e) { retryErr = e.message; retryChat = (await mine(frozen)).chat || await mine(frozen); }

  for (const pid of pids) { try { process.kill(Number(pid), 'SIGCONT'); } catch (e) {} }
  await sleep(1500);

  // a keeper chat so night can run
  const keep = phone('KeepOne');
  await say(keep, { t: 'hello' });
  await say(keep, { t: 'ask', text: 'Keeper chat after thaw', provider: 3 });
  let keepOk = false;
  try {
    await until(async () => (await mine(keep)).chat && (await mine(keep)).chat.state === 'armed', 20000, 'keep armed');
    keepOk = true;
  } catch (e) { keepOk = e.message; }

  const tech = (await web('GET', '/api/tech')).json;
  log('after SIGCONT', { retryOk, retryErr, retryChat, keepOk, keepChat: (await mine(keep)).chat, counts: tech.counts, asked: (await trip()).asked });

  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'night', 15000, 'night');
  await until(async () => (await trip()).providers[2].proven >= 1, 30000, 'proof');
  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'court', 10000, 'court');
  const court = (await web('GET', '/api/state')).json.court;
  await say(alder, { t: 'vote', id: court.id, option: 0 });
  await say(birch, { t: 'vote', id: court.id, option: 0 });
  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'ruled', 20000, 'ruled');
  const ruled = await trip();
  log('ruled', { step: ruled.step, ruling: ruled.ruling, each: ruled.each, paidTo: ruled.paidTo, note: ruled.note });

  const audit = spawnSync(process.execPath, ['audit.js', 'http://127.0.0.1:41220'], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 120000,
  });
  const out = (audit.stdout || '') + (audit.stderr || '');
  log('audit after freeze show', {
    status: audit.status, holds: /CASE HOLDS/.test(out),
    last: out.trim().split('\n').filter(Boolean).slice(-10),
    sealedAnswered: out.split('\n').filter(l => /sealed,/.test(l) || /CASE/.test(l)),
  });
  await resetShow();
})().catch(e => {
  try {
    const pids = cedarPids();
    for (const pid of pids) { try { process.kill(Number(pid), 'SIGCONT'); } catch (x) {} }
  } catch (x) {}
  console.error('PROBE FAIL', e);
  process.exit(1);
});

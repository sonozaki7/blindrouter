'use strict';
// c. Stop Cedar, start a new show, ask one new question, go to night. Old links must not be opened.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const { execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

function cedarPids() {
  try { return execSync('pgrep -f "company.js Cedar 41224"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); }
  catch (e) { return []; }
}
function listPath() {
  const root = os.tmpdir();
  for (const n of fs.readdirSync(root)) {
    if (!n.startsWith('trip-')) continue;
    const p = path.join(root, n, 'Cedar.list');
    if (fs.existsSync(p)) return p;
  }
  return null;
}
function readList() {
  const p = listPath();
  if (!p) return { path: null, text: '', lines: [] };
  const text = fs.readFileSync(p, 'utf8');
  return { path: p, text, lines: text.split('\n').filter(Boolean) };
}

(async () => {
  await waitReady();
  await resetShow();
  const old = phone('OldShow');
  await say(old, { t: 'hello' });
  await say(old, { t: 'ask', text: 'OLDSHOWUNIQUETEXT do not reopen', provider: 3 });
  await until(async () => (await mine(old)).chat && (await mine(old)).chat.state === 'armed', 20000, 'old armed');
  const oldList = readList();
  const oldShow = (await trip()).show;
  log('old show list', { show: oldShow, lines: oldList.lines, path: oldList.path });

  const before = cedarPids();
  for (const pid of before) { try { process.kill(Number(pid), 'SIGTERM'); } catch (e) {} }
  await until(async () => {
    const now = cedarPids();
    return now.length && now[0] !== before[0] ? now : null;
  }, 8000, 'Cedar back');
  await sleep(400);
  log('list after Cedar restart, same show', readList().lines);

  await resetShow();
  const fresh = await trip();
  const listAfterReset = readList();
  log('after reset', { show: fresh.show, asked: fresh.asked, list: listAfterReset.lines, oldShow });

  const neu = phone('NewShow');
  await say(neu, { t: 'hello' });
  await say(neu, { t: 'ask', text: 'NEWSHOWUNIQUETEXT only this one', provider: 3 });
  await until(async () => (await mine(neu)).chat && (await mine(neu)).chat.state === 'armed', 20000, 'new armed');
  const listAfterAsk = readList();
  log('list after new ask', listAfterAsk.lines);

  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'night', 10000, 'night');
  await sleep(8000);
  const t = await trip();
  const oldMine = await mine(old);
  const newMine = await mine(neu);
  const oldLinksStill = listAfterAsk.lines.filter(l => oldList.lines.includes(l));
  log('night of new show', {
    step: t.step, keeper: t.keeper, asked: t.asked, cedarChats: t.providers[2].chats,
    tripped: t.providers[2].tripped, people: t.providers[2].people, feed: t.feed,
    oldPhoneChat: oldMine.chat || null, newPhone: newMine.chat, oldLinksStillInList: oldLinksStill,
    oldNameOnCard: (t.providers[2].people || []).some(p => p.n === 'OldShow'),
  });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

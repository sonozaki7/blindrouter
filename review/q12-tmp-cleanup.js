'use strict';
// j. Temp folder and list file: present while the show runs. The caller stops the server after this prints the path.
const { waitReady, resetShow, phone, say, mine, until, log } = require('./lib');
const fs = require('fs'), os = require('os'), path = require('path');

function tripDirs() {
  const root = os.tmpdir(), out = [];
  for (const n of fs.readdirSync(root)) {
    if (!n.startsWith('trip-')) continue;
    const dir = path.join(root, n);
    try {
      const names = fs.readdirSync(dir);
      if (names.some(f => f === 'Cedar.list' || f.endsWith('.list') || f === 'ca.crt')) out.push({ dir, names });
    } catch (e) {}
  }
  return out;
}

(async () => {
  await waitReady();
  await resetShow();
  const p = phone('Tmp');
  await say(p, { t: 'hello' });
  await say(p, { t: 'ask', text: 'Leave a link in the list', provider: 3 });
  await until(async () => (await mine(p)).chat && (await mine(p)).chat.state === 'armed', 20000, 'armed');
  log('tmp while running', tripDirs());
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

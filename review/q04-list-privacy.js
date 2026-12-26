'use strict';
// d. The crawl list file must hold links only, never a word of a chat.
const { trip, phone, say, mine, until, waitReady, resetShow, log } = require('./lib');
const fs = require('fs'), os = require('os'), path = require('path');

function listFiles() {
  const root = os.tmpdir(), out = [];
  for (const n of fs.readdirSync(root)) {
    if (!n.startsWith('trip-')) continue;
    const dir = path.join(root, n);
    let names = [];
    try { names = fs.readdirSync(dir); } catch (e) { continue; }
    for (const f of names) if (/\.list$/i.test(f)) out.push(path.join(dir, f));
  }
  return out;
}

(async () => {
  await waitReady();
  await resetShow();
  const words = ['XYZZYSECRETWORD', 'salary', '90k', 'landlord', 'co-founder', 'lump'];
  const phones = [
    { ph: phone('PrivA'), text: 'XYZZYSECRETWORD my salary is 90k is that low?', pid: 3 },
    { ph: phone('PrivB'), text: 'Draft a message to my landlord about the lump', pid: 3 },
    { ph: phone('PrivC'), text: 'Should I tell my co-founder I want out?', pid: 1 },
  ];
  for (const x of phones) {
    await say(x.ph, { t: 'hello' });
    await say(x.ph, { t: 'ask', text: x.text, provider: x.pid });
  }
  await until(async () => {
    const a = (await mine(phones[0].ph)).chat, b = (await mine(phones[1].ph)).chat, c = (await mine(phones[2].ph)).chat;
    return a && a.state === 'armed' && b && b.state === 'armed' && c && c.state === 'armed';
  }, 20000, 'armed');

  const files = listFiles();
  const report = [];
  let leak = false, onlyLinks = true;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const hits = words.filter(w => text.toLowerCase().includes(w.toLowerCase()));
    const lines = text.split('\n').filter(Boolean);
    const parsed = [];
    for (const line of lines) {
      let obj = null;
      try { obj = JSON.parse(line); } catch (e) { onlyLinks = false; parsed.push({ bad: line }); continue; }
      const keys = Object.keys(obj).sort().join(',');
      const links = obj.links || [];
      const badLinks = links.filter(u => !/^http:\/\/127\.0\.0\.1:41220\/t\/[0-9a-z]+$/.test(u));
      if (keys !== 'links,show' || badLinks.length) onlyLinks = false;
      parsed.push({ show: obj.show, nLinks: links.length, keys, badLinks, sample: links[0] || null });
    }
    if (hits.length) leak = true;
    report.push({ file: f, bytes: text.length, hits, lines: parsed, raw: text });
  }
  log('list files while show runs', { files, leak, onlyLinks, report, cedarChats: (await trip()).providers[2].chats });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

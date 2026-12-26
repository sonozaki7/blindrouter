'use strict';
// Many resets: leftover children, and whether a new show still starts clean.
const { trip, waitReady, resetShow, log } = require('./lib');
const { execSync } = require('child_process');

function kids() {
  try { return execSync('pgrep -fl "company.js|trip-zktls|anvil --port 41221"', { encoding: 'utf8' }).trim(); }
  catch (e) { return ''; }
}

(async () => {
  await waitReady();
  const start = kids().split('\n').filter(Boolean).length;
  for (let i = 0; i < 8; i++) await resetShow();
  const t = await trip();
  const now = kids();
  log('after 8 resets', { show: t.show, step: t.step, ready: t.ready, asked: t.asked, childCountStart: start, childCountNow: now.split('\n').filter(Boolean).length });
  log('children now', now);
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });

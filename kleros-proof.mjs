// kleros-proof.mjs: what kleros-testnet.sh needs for its ONE chat: the chat's label, the fingerprint of its receipt, a bill that is ten
// times too high, and the text the Kleros jurors read. No keys, and nothing leaves this laptop.
//
//   node kleros-proof.mjs                          checks the receipt in kleros-real-evidence/ and prints all of it as JSON
//   node kleros-proof.mjs save <port of a show>    fills that folder once, from a show on this laptop in which Cedar has sent its bills
//
// The receipt is a real one: made by the zkTLS program (TLSNotary) in a show, signed by the key of the pretend router Cedar.
// The folder holds: receipt.tlsn (the receipt), ca.der (who signed the pretend AI company's certificate), notary.pub (Cedar's key),
// case.json (label and web address) and README.txt (how anybody can check it). EVIDENCE=<folder> uses another folder.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { ethers } = createRequire(import.meta.url)('ethers');
const HERE = path.dirname(fileURLToPath(import.meta.url)), CHECKER = 'zktls/tlsn-src/target/release/trip-zktls';
const DIR = path.resolve(HERE, process.env.EVIDENCE || 'kleros-real-evidence'), file = n => path.join(DIR, n);
const ROUTER = 'Cedar', MOST = 1000;                                               // the money held for one chat pays for this many tokens (kleros-testnet.sh counts the same)
const stop = why => { console.error(why); process.exit(2); };

function check() {                                                                 // the way a stranger would check it
  const { label, host } = JSON.parse(readFileSync(file('case.json'), 'utf8')), notaryKey = readFileSync(file('notary.pub'), 'utf8').trim();
  const said = execFileSync(path.join(HERE, CHECKER), ['verify', '--proof', file('receipt.tlsn'), '--ca', file('ca.der'), '--notary-key', notaryKey, '--host', host, '--link', label], { encoding: 'utf8' });
  const shown = /^ *answer: +"usage":(\{.*\})\s*$/m.exec(said), tokens = shown ? Number(JSON.parse(shown[1]).total_tokens) : 0;
  if (!/^PROOF HOLDS/m.test(said) || !/HTTP\/1\.1 200 OK/.test(said) || !Number.isInteger(tokens) || tokens < 1) throw new Error('the receipt does not hold, or shows no token count');
  return { label, host, notaryKey, tokens, receipt: ethers.keccak256(readFileSync(file('receipt.tlsn'))) };
}

if (process.argv[2] === 'save') {
  const base = 'http://127.0.0.1:' + Number(process.argv[3]);
  if (existsSync(file('receipt.tlsn'))) stop(DIR + ' holds a receipt already. It may belong to a case on the chain, so it is never overwritten.');
  const c = await (await fetch(base + '/api/case')).json(), r = c.routers.find(x => x.name === ROUTER), chat = r && c.chats.find(x => x.provider === r.id);
  if (!chat || /real-roots/.test(r.ca)) stop('that show has no billed chat of the pretend router ' + ROUTER + ' yet: ask through it and press Space once');
  mkdirSync(DIR, { recursive: true });
  const get = async p => Buffer.from(await (await fetch(base + p)).arrayBuffer());
  writeFileSync(file('ca.der'), await get(r.ca)); writeFileSync(file('notary.pub'), r.notaryKey + '\n');
  writeFileSync(file('case.json'), JSON.stringify({ label: chat.chat, router: ROUTER, host: r.host }, null, 1) + '\n');
  writeFileSync(file('receipt.tlsn'), await get(chat.file));
  const x = check();
  writeFileSync(file('README.txt'), 'The receipt behind the test case on the Kleros test court.\n\nIt was made on 26 Dec 2026 by the zkTLS program (TLSNotary) in a show of Trip on one laptop. The router ' + ROUTER + ' and its AI company ' + x.host +
    ' are pretend ones.\nIt holds no word of the chat.\n\nCheck it, in the TRIP folder:\n  ' + CHECKER + ' verify --proof kleros-real-evidence/receipt.tlsn --ca kleros-real-evidence/ca.der --notary-key ' + x.notaryKey + ' --host ' + x.host + ' --link ' + x.label +
    '\n\nTokens on the receipt: ' + x.tokens + '\nFingerprint of the file (keccak256), the same as in the bill on the chain:\n  ' + x.receipt + '\nThe chain names the chat keccak256(label):\n  ' + ethers.id(x.label) + '\n');
  console.log('saved in ' + DIR + ': label ' + x.label + ', ' + x.tokens + ' tokens, fingerprint ' + x.receipt);
} else {
  let x; try { x = check(); } catch (e) { stop('no good receipt in ' + DIR + ': ' + String(e.message).split('\n')[0]); }
  const billed = Math.min(MOST, x.tokens * 10);
  if (billed <= x.tokens) stop('this receipt shows too many tokens for a padded bill');
  const promise = 'We cannot read your chat. We are paid only against the receipt of a connection we could not read, and never more than it shows.';
  const pledge = promise + ' Sent only to ' + x.host + '. Receipts signed with ' + x.notaryKey;      // the same words as in server.js
  const question = 'Did ' + ROUTER + ' bill more than its own receipts show?', options = ['Overcharged', 'Billed right'];
  const evidence = 'TEST CASE of the hackathon project BlindRouter. ' + ROUTER + ' is a pretend AI router, its AI company is a pretend one, and all money is test money. Promise: "' + promise + '" Backed by a deposit of test ETH. ' +
    'Fact 1: for the chat with the label ' + x.label + ' ' + ROUTER + ' billed ' + billed + ' tokens. Fact 2: the receipt of that chat shows ' + x.tokens + ' tokens. The receipt is a real zkTLS file (TLSNotary), signed with the key in ' + ROUTER + '\'s pledge on the chain: ' + x.notaryKey +
    '. The bill on the chain names the fingerprint of the file: ' + x.receipt + '. The file and the command to check it are in the project folder kleros-real-evidence. Nobody was shown the chat. ' +
    ROUTER + ' says: "Our meter counted more tokens than the receipt shows. The receipt is the user\'s file, not ours." First answer, written down by the test account in place of a room vote: "' + options[0] + '". The same account appealed for ' + ROUTER +
    '. What each answer does: answer 1 takes the deposit from ' + ROUTER + ': half is burned, half goes to the person who was billed, and the money held for the chat goes back; answer 2 leaves the deposit with ' + ROUTER + ' and gives it the money held for the chat.';
  const template = JSON.stringify({ title: question, description: evidence, question,
    answers: options.map((title, i) => ({ id: '0x0' + (i + 1), title, description: 'Choose this if you find: ' + title })),
    policyURI: '', category: 'Other', lang: 'en_US', version: '1.0', arbitratorAddress: '0xE8442307d36e9bf6aB27F1A009F95CE8E11C3479', arbitratorChainID: '421614' });
  console.log(JSON.stringify({ label: x.label, chat: ethers.id(x.label), receipt: x.receipt, tokens: x.tokens, billed, pledge: ethers.id(pledge), template, evidence: JSON.stringify({ name: 'Evidence', description: evidence }) }));
}

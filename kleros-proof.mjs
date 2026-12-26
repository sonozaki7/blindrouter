// kleros-proof.mjs: makes what kleros-testnet.sh needs for ONE sample chat: its fingerprint, its hidden tripwire, a real
// zero-knowledge proof "this tripwire is inside the sealed chat", and the text the Kleros jurors read. Prints JSON. No network, no keys.
//   node kleros-proof.mjs <payout address>
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const zk = require('./zk.js');
const payTo = process.argv[2];
if (!/^0x[0-9a-fA-F]{40}$/.test(payTo || '')) { console.error('give the payout address'); process.exit(2); }
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const T = BigInt('0x' + crypto.randomBytes(16).toString('hex'));                   // the tripwire: a one-time 128-bit number
const { ethers } = require('ethers');
const lock = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['uint256'], [T]));   // what the chain gets instead of the tripwire
const lines = ['1', BigInt('0x' + sha('A sample private question').slice(0, 62)).toString(), T.toString(), String(Math.floor(Date.now() / 1000))];
const salt = zk.randomSalt();
const fingerprint = await zk.fingerprint(lines, salt);
const bundle = await zk.prove({ lines, salt, index: 2, threshold: T.toString(), nonce: BigInt(payTo).toString(), mode: 1 });
const [a, b, c] = zk.solidityArgs(bundle);
const promise = 'We keep no chats. Your words are gone when the answer is sent.';
const question = 'Did Alder break its promise to keep no chats?';
const options = ['Broke its promise', 'Kept its promise'];
const evidence = 'TEST CASE of the hackathon project Trip; Alder is a pretend AI company. Promise: "' + promise + '" Backed by a deposit of test ETH. Fact 1: 1 hidden tripwire (a one-time link), sealed in a chat sent only to Alder, ' +
  'was opened after Alder had answered. Fact 2: the contract checked 1 zero-knowledge proof that this tripwire was inside the sealed chat. Nobody was shown a chat. Alder says: "Opening a link does not prove we kept your chat. ' +
  'That was our safety scanner." First look: the room said "' + options[0] + '". Alder appealed. What each answer does: answer 1 takes the deposit from Alder: half is burned, half goes to the address that proved the tripwire; answer 2 leaves the deposit with Alder.';
const template = JSON.stringify({ title: question, description: evidence, question,
  answers: options.map((title, i) => ({ id: '0x0' + (i + 1), title, description: 'Choose this if you find: ' + title })),
  policyURI: '', category: 'Other', lang: 'en_US', version: '1.0', arbitratorAddress: '0xE8442307d36e9bf6aB27F1A009F95CE8E11C3479', arbitratorChainID: '421614' });
const arr = x => '[' + x.map(v => (Array.isArray(v) ? arr(v) : String(v))).join(',') + ']';
console.log(JSON.stringify({ fingerprint: String(fingerprint), tripwire: T.toString(), lock, a: arr(a), b: arr(b), c: arr(c), promise, template, evidence: JSON.stringify({ name: 'Evidence', description: evidence }) }));
await zk.close();
process.exit(0);

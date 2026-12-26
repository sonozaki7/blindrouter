'use strict';
/*
 The locked box: how a chat crosses a router that must not read it.

   The person's own app locks the chat with the PUBLIC key of the AI company, before the chat leaves the app.
   The router in the middle carries the box. It can see that a box went by, how big it is and its label. Not one word inside.
   The AI company opens the box with its PRIVATE key, writes the answer and locks the answer for that one chat.

 Same building blocks as the web standard for this (HPKE, RFC 9180, the lock inside Oblivious HTTP, RFC 9458):
   X25519      the app makes a fresh one-time key pair for every chat and mixes it with the company's public key: both ends get the same secret
   HKDF-SHA256 turns that secret into four values: a key and a starting number for the question, another pair for the answer
   AES-256-GCM locks the text. Any changed byte, or a changed label, and the box will not open.
   Padding     every box is filled up to the next 256 bytes, so its size says little about the chat.
 Written with Node's own crypto module. Small on purpose, so it can be read in a minute. Not an audited library.
*/
const crypto = require('crypto');
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');                       // the fixed wrapper around a raw 32-byte X25519 public key
const b64 = b => Buffer.from(b).toString('base64url'), un64 = s => Buffer.from(String(s), 'base64url');
const pubOf = raw => crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });
const rawOf = pub => pub.export({ format: 'der', type: 'spki' }).subarray(-32);

// The four values for one chat. The label ("tag") and both public keys are mixed in, so a box only opens under the label it was locked with.
function parts(secret, onceRaw, homeRaw, tag) {
  const k = Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.concat([onceRaw, homeRaw]), 'trip locked box v1|' + tag, 88));
  return { askKey: k.subarray(0, 32), askIv: k.subarray(32, 44), ansKey: k.subarray(44, 76), ansIv: k.subarray(76, 88) };
}
// Every box is filled up to the next 256 bytes, so the router learns a rough size and not the length of the chat.
const BLOCK = 256;
function lock(key, iv, tag, text) {
  const t = Buffer.from(String(text), 'utf8'), plain = Buffer.alloc(Math.ceil((t.length + 4) / BLOCK) * BLOCK);
  plain.writeUInt32BE(t.length, 0); t.copy(plain, 4);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(tag));
  return b64(Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]));
}
function open(key, iv, tag, box) {
  const raw = un64(box); if (raw.length < 16 + BLOCK) throw new Error('box too short');
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv); d.setAAD(Buffer.from(tag)); d.setAuthTag(raw.subarray(raw.length - 16));
  const plain = Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]), len = plain.readUInt32BE(0);
  if (len > plain.length - 4) throw new Error('bad length');
  return plain.subarray(4, 4 + len).toString('utf8');
}

// The AI company's long-lived key pair. The private half stays in its own file; the public half is what it pledges on the chain.
function homeKey(file) {
  const fs = require('fs');
  let priv;
  try { priv = crypto.createPrivateKey(fs.readFileSync(file)); }
  catch (e) { priv = crypto.generateKeyPairSync('x25519').privateKey; fs.writeFileSync(file, priv.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 }); }
  return { priv, pub: b64(rawOf(crypto.createPublicKey(priv))) };
}

// The app's side. Returns what goes to the router, and a function that opens the answer for this one chat.
function seal(homePub, tag, text) {
  const once = crypto.generateKeyPairSync('x25519'), onceRaw = rawOf(once.publicKey), homeRaw = un64(homePub);
  if (homeRaw.length !== 32) throw new Error('not a public key');
  const p = parts(crypto.diffieHellman({ privateKey: once.privateKey, publicKey: pubOf(homeRaw) }), onceRaw, homeRaw, tag);
  return { tag, once: b64(onceRaw), box: lock(p.askKey, p.askIv, tag, text), open: box => open(p.ansKey, p.ansIv, tag, box) };
}

// The AI company's side. Throws if the box was not locked for this key, was changed on the way, or carries another label.
function unseal(home, env) {
  const onceRaw = un64(env.once), homeRaw = un64(home.pub);
  if (onceRaw.length !== 32) throw new Error('not a one-time key');
  const p = parts(crypto.diffieHellman({ privateKey: home.priv, publicKey: pubOf(onceRaw) }), onceRaw, homeRaw, String(env.tag));
  return { text: open(p.askKey, p.askIv, String(env.tag), env.box), reply: text => lock(p.ansKey, p.ansIv, String(env.tag), text) };
}

module.exports = { homeKey, seal, unseal };

// Fetches a live attestation from NEAR AI Cloud (no account, no key) and checks it.
// Plain Node 20+, no packages. Usage: node real-attestation.mjs [model-id]
import crypto from 'node:crypto';

const HOST = 'https://cloud-api.near.ai';
const MODEL = process.argv[2] || 'Qwen/Qwen3.6-35B-A3B-FP8';
const ROOT_URL = 'https://certificates.trustedservices.intel.com/Intel_SGX_Provisioning_Certification_RootCA.cer';
const ROOT_CRL_URL = 'https://certificates.trustedservices.intel.com/IntelSGXRootCA.der';
const PCS = 'https://api.trustedservices.intel.com';
const NRAS = 'https://nras.attestation.nvidia.com';

const results = { checked: 0, failed: 0, skipped: 0 };
const ok = (name, pass, detail = '') => {
  pass ? results.checked++ : results.failed++;
  console.log(`  [${pass ? 'checked' : 'FAILED '}] ${name}${detail ? ' - ' + detail : ''}`);
  return pass;
};
const skip = (name, why) => { results.skipped++; console.log(`  [NOT checked] ${name} - ${why}`); };
const get = async (url, init) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(60000), ...init });
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}: ${(await r.text()).slice(0, 200)}`);
  return r;
};
const bytes = async (url) => Buffer.from(await (await get(url)).arrayBuffer());
const sha = (alg, ...parts) => crypto.createHash(alg).update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
const name = (s) => s.replace(/\n/g, ', ');
const p256 = (data, key, sig) => crypto.verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig);
const inDate = (c) => Date.parse(c.validFrom) <= Date.now() && Date.now() <= Date.parse(c.validTo);

// Minimal DER reader, only for Intel's certificate revocation lists (Node has no CRL parser).
function der(buf, at = 0) {
  let len = buf[at + 1], head = 2;
  if (len & 0x80) { const n = len & 0x7f; len = buf.readUIntBE(at + 2, n); head += n; }
  return { tag: buf[at], value: buf.subarray(at + head, at + head + len), raw: buf.subarray(at, at + head + len) };
}
function children(node) {
  const out = [];
  for (let at = 0; at < node.value.length; at += out.at(-1).raw.length) out.push(der(node.value, at));
  return out;
}
function readCrl(buf, issuer) {
  const [tbs, , sig] = children(der(buf));
  const signed = crypto.verify('sha256', tbs.raw, issuer.publicKey, sig.value.subarray(1));
  const fields = children(tbs);
  const times = fields.filter((f) => f.tag === 0x17 || f.tag === 0x18);
  const t = times[1]?.value.toString(); // nextUpdate, UTCTime YYMMDDHHMMSSZ
  const next = t && Date.parse(`20${t.slice(0, 2)}-${t.slice(2, 4)}-${t.slice(4, 6)}T${t.slice(6, 8)}:${t.slice(8, 10)}:${t.slice(10, 12)}Z`);
  const list = fields[fields.indexOf(times.at(-1)) + 1];
  const revoked = list?.tag === 0x30 ? children(list).map((e) => children(e)[0].value.toString('hex').replace(/^(00)+/, '').toUpperCase()) : [];
  return { signed, fresh: next > Date.now(), revoked };
}

async function checkQuote(label, att, nonce, intel) {
  console.log(`\n=== ${label} ===`);
  const q = Buffer.from(att.intel_quote, 'hex');
  const version = q.readUInt16LE(0), keyType = q.readUInt16LE(2), tee = q.readUInt32LE(4);
  if (version !== 4 || keyType !== 2 || tee !== 0x81) throw new Error(`unexpected quote v${version} key ${keyType} tee ${tee}`);
  console.log(`Chip type: Intel TDX (quote version ${version}, ECDSA P-256, ${q.length} bytes)`);

  const signed = q.subarray(0, 632), body = q.subarray(48, 632);
  const sig = q.subarray(636, 700), attKeyRaw = q.subarray(700, 764);
  if (q.readUInt16LE(764) !== 6) throw new Error('unexpected certification data type');
  const qe = q.subarray(770, 1154), qeSig = q.subarray(1154, 1218);
  const authLen = q.readUInt16LE(1218), auth = q.subarray(1220, 1220 + authLen);
  let at = 1220 + authLen;
  if (q.readUInt16LE(at) !== 5) throw new Error('quote carries no PCK certificate chain');
  const pem = q.subarray(at + 6, at + 6 + q.readUInt32LE(at + 2)).toString();
  const chain = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g).map((p) => new crypto.X509Certificate(p));
  const [pck, ca, root] = chain;

  console.log('Who signed it (certificates inside the quote):');
  chain.forEach((c, i) => console.log(`  ${i}. ${name(c.subject)}\n     issued by: ${name(c.issuer)}; valid to ${c.validTo}`));

  console.log('Signature chain:');
  const attKey = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: attKeyRaw.subarray(0, 32).toString('base64url'), y: attKeyRaw.subarray(32).toString('base64url') } });
  ok('quote is signed by the attestation key', p256(signed, attKey, sig));
  ok('attestation key is bound into the quoting enclave (QE) report', qe.subarray(320, 352).equals(sha('sha256', attKeyRaw, auth)));
  ok('QE report is signed by the PCK (this chip platform\'s) certificate', p256(qe, pck.publicKey, qeSig));
  ok('PCK certificate is signed by Intel\'s platform CA', chain.length === 3 && pck.checkIssued(ca) && pck.verify(ca.publicKey) && ca.ca);
  ok('platform CA is signed by the root', ca.checkIssued(root) && ca.verify(root.publicKey) && root.ca);
  ok('root is identical to the Intel SGX Root CA downloaded from intel.com', root.raw.equals(intel.root.raw) && intel.root.verify(intel.root.publicKey), `SHA-256 ${intel.root.fingerprint256.replace(/:/g, '').toLowerCase().slice(0, 32)}...`);
  ok('all certificates are within their dates', chain.every(inDate));

  console.log('Revocation and Intel identity:');
  const pckCrl = readCrl(intel.pckCrl, ca), rootCrl = readCrl(intel.rootCrl, intel.root);
  ok('PCK revocation list is Intel-signed, current, and does not list this PCK', pckCrl.signed && pckCrl.fresh && !pckCrl.revoked.includes(pck.serialNumber.replace(/^(00)+/, '')));
  ok('root revocation list is Intel-signed, current, and does not list the platform CA', rootCrl.signed && rootCrl.fresh && !rootCrl.revoked.includes(ca.serialNumber.replace(/^(00)+/, '')));
  const id = intel.qeIdentity;
  ok('QE is Intel\'s quoting enclave (signer and product id match Intel\'s signed QE identity)',
    id.signatureOk && qe.subarray(128, 160).toString('hex') === id.data.mrsigner.toLowerCase() && qe.readUInt16LE(256) === id.data.isvprodid);
  skip('TCB status (is the chip firmware patched and up to date)', 'this script does not evaluate Intel TCB info levels or QE security version');

  console.log('What the signed quote says:');
  const f = (o, n) => body.subarray(o, o + n).toString('hex');
  ok('debug mode is off (operator cannot open the sealed VM with a debugger)', (body[120] & 1) === 0);
  const report = body.subarray(520, 584);
  const addr = Buffer.from(att.signing_address.replace(/^0x/, ''), 'hex');
  ok('quote contains MY fresh random nonce (not a replayed old quote)', report.subarray(32).toString('hex') === nonce);
  ok('quote contains the service\'s signing address', report.subarray(0, addr.length).equals(addr), att.signing_address);

  console.log(`Measurements (fingerprints of what is inside):`);
  console.log(`  MRTD  (virtual firmware): ${f(136, 48)}`);
  [328, 376, 424, 472].forEach((o, i) => console.log(`  RTMR${i}: ${f(o, 48)}`));

  const events = typeof att.event_log === 'string' ? JSON.parse(att.event_log) : att.event_log;
  const rtmr = [0, 1, 2, 3].map(() => Buffer.alloc(48));
  let digestsOk = true;
  for (const e of events) {
    let digest = Buffer.from(e.digest, 'hex');
    if (e.imr === 3) {
      const type = Buffer.alloc(4); type.writeUInt32LE(e.event_type);
      const real = sha('sha384', type, ':', e.event, ':', Buffer.from(e.event_payload, 'hex'));
      if (digest.length && !digest.equals(real)) digestsOk = false;
      digest = real;
    }
    const padded = Buffer.alloc(48); digest.copy(padded);
    rtmr[e.imr] = sha('sha384', rtmr[e.imr], padded);
  }
  ok('event log replays to the signed RTMR0-3', digestsOk && rtmr.every((r, i) => r.toString('hex') === f(328 + 48 * i, 48)));

  const info = typeof att.info.tcb_info === 'string' ? JSON.parse(att.info.tcb_info) : att.info.tcb_info;
  const compose = sha('sha256', info.app_compose).toString('hex');
  console.log(`  Program configuration (app compose) SHA-256: ${compose}`);
  ok('that program configuration is the one in the signed quote (MRCONFIGID)', f(184, 48).startsWith('01' + compose));
  const images = [...new Set(info.app_compose.match(/\w[\w./-]*(?::[\w.-]+)?@sha256:[0-9a-f]{64}/g) || [])];
  console.log(`  Container images named in it: ${images.length ? '\n    ' + images.join('\n    ') : 'none with a fixed digest found'}`);
}

async function checkGpu(att, nonce) {
  console.log('\nGPU (NVIDIA):');
  if (!att.nvidia_payload) return skip('GPU attestation', 'no nvidia_payload in the response');
  const payload = JSON.parse(att.nvidia_payload);
  ok('GPU evidence was made with my nonce (as stated in the request wrapper)', payload.nonce === nonce);
  try {
    const answer = await (await get(`${NRAS}/v3/attest/gpu`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: att.nvidia_payload })).json();
    const jwks = await (await get(`${NRAS}/.well-known/jwks.json`)).json();
    const open = (token) => {
      const [h, p, s] = token.split('.');
      const header = JSON.parse(Buffer.from(h, 'base64url'));
      const jwk = jwks.keys.find((k) => k.kid === header.kid);
      const good = header.alg === 'ES384' && !!jwk && crypto.verify('sha384', Buffer.from(`${h}.${p}`), { key: crypto.createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
      return { good, claims: JSON.parse(Buffer.from(p, 'base64url')) };
    };
    const overall = open(answer[0][1]);
    ok('NVIDIA\'s online verifier answered and its token signature matches NVIDIA\'s published key', overall.good);
    ok('NVIDIA\'s overall verdict is pass, for my nonce', overall.claims['x-nvidia-overall-att-result'] === true && overall.claims.eat_nonce === nonce);
    for (const [gpu, token] of Object.entries(answer[1] || {})) {
      const t = open(token);
      console.log(`  ${gpu}: model ${t.claims.hwmodel}, driver ${t.claims['x-nvidia-gpu-driver-version']}, result ${t.claims.measres}, token signature ${t.good ? 'matches' : 'DOES NOT match'}`);
    }
  } catch (e) {
    skip('GPU verdict from NVIDIA', e.message);
  }
  skip('GPU certificate chain up to NVIDIA\'s root, done on this machine', 'relied on NVIDIA\'s online service instead');
  skip('these GPUs are the ones attached to the sealed VM above', 'same request and nonce only; no hardware link between the two is checked here');
}

const nonce = crypto.randomBytes(32).toString('hex');
const url = `${HOST}/v1/attestation/report?model=${encodeURIComponent(MODEL)}&signing_algo=ecdsa&nonce=${nonce}`;
console.log(`Host: NEAR AI Cloud (${HOST})\nModel asked for: ${MODEL}\nTime: ${new Date().toISOString()}\nFetched with no account or key: ${url}`);
const data = await (await get(url)).json();

const idRes = await get(`${PCS}/tdx/certification/v4/qe/identity`);
const idText = await idRes.text();
const idJson = JSON.parse(idText);
const [signer, signerRoot] = decodeURIComponent(idRes.headers.get('sgx-enclave-identity-issuer-chain')).match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g).map((p) => new crypto.X509Certificate(p));
const intel = {
  root: new crypto.X509Certificate(await bytes(ROOT_URL)),
  rootCrl: await bytes(ROOT_CRL_URL),
  pckCrl: await bytes(`${PCS}/sgx/certification/v4/pckcrl?ca=platform&encoding=der`),
};
intel.qeIdentity = {
  data: idJson.enclaveIdentity,
  signatureOk: signerRoot.raw.equals(intel.root.raw) && signer.verify(intel.root.publicKey) && inDate(signer)
    // Intel signs the exact bytes of the "enclaveIdentity" object as served.
    && p256(Buffer.from(idText.slice(idText.indexOf(':{') + 1, idText.lastIndexOf(',"signature"'))), signer.publicKey, Buffer.from(idJson.signature, 'hex'))
    && Date.parse(idJson.enclaveIdentity.nextUpdate) > Date.now(),
};

await checkQuote('GATEWAY (the front door that receives your request)', data.gateway_attestation, nonce, intel);
const models = data.model_attestations || [];
if (!models.length) skip('model server', 'no model attestation returned');
for (const [i, m] of models.entries()) {
  await checkQuote(`MODEL SERVER ${i + 1} of ${models.length} (${m.model_name})`, m, nonce, intel);
  await checkGpu(m, nonce);
}

console.log('\n=== Not covered at all ===');
skip('the measurements match published source code', 'no comparison with a reproducible build or an allow-list; a genuine chip can still run bad code');
skip('your HTTPS connection ends inside the checked gateway', 'TLS fingerprint binding not requested');
skip('an AI reply was produced by this server', 'sending a prompt needs an API key');
console.log(`\nSummary: ${results.checked} checked, ${results.failed} failed, ${results.skipped} NOT checked. This is a PARTIAL verification, not a full one.`);
process.exitCode = results.failed ? 1 : 0;

// A pretend AI company, "Cedar". A stand-in: it answers a chat over HTTPS and KEEPS it (writes it to a file).
// usage: node company.js <port> <key.pem> <cert.pem> <kept-file>
// Paths: /v1/chat               a plain answer
//        /chat/completions      the same, but only with the right account key (in the environment as TEST_ACCOUNT_KEY)
//        /chunked  /split       the answer in pieces; with /split the usage part is cut in two
//        /blank                 blank lines before the answer, as real servers send to keep a slow connection open
const https = require('https'), fs = require('fs');
const [port, key, cert, kept] = process.argv.slice(2);
const PATHS = ['/v1/chat', '/chat/completions', '/chunked', '/split', '/blank'];
https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' }, (req, res) => {
  let body = '';
  req.on('data', d => { body += d; if (body.length > 8192) req.destroy(); });
  req.on('end', () => {
    if (req.method !== 'POST' || !PATHS.includes(req.url)) { res.writeHead(404, { connection: 'close' }); return res.end(); }
    if (req.url === '/chat/completions' && req.headers.authorization !== 'Bearer ' + process.env.TEST_ACCOUNT_KEY) { res.writeHead(401, { connection: 'close' }); return res.end('{"error":"wrong key"}'); }
    fs.writeFileSync(kept, body);                                   // kept, so that the check can see what really arrived
    // The words "usage" inside the answer text are a trap: only the real usage part at the end may end up in the proof.
    const answer = 'Thank you. We keep nothing. Here is some private advice for you. "usage":{"total_tokens":1}';
    const total = (body + ' ' + answer).split(/\s+/).length;            // a simple word count, the size of the bill
    const out = JSON.stringify({ model: 'cedar-1', answer, usage: { total_tokens: total, detail: { note: 'words, "}" is not the end' } } });
    const type = { 'content-type': 'application/json', connection: 'close' };
    if (req.url === '/chunked' || req.url === '/split') {           // no content-length: node then sends it "chunked", one piece per write
      res.writeHead(200, type);
      res.write('\n');
      const at = req.url === '/chunked' ? 40 : out.lastIndexOf('total_tokens');
      res.write(out.slice(0, at));
      return setTimeout(() => res.end(out.slice(at)), 50);
    }
    const all = (req.url === '/blank' ? '\n\r\n  \n' : '') + out;
    res.writeHead(200, { ...type, 'content-length': Buffer.byteLength(all) });
    res.end(all);
  });
}).listen(+port, '127.0.0.1', () => console.log('company: https on 127.0.0.1:' + port));

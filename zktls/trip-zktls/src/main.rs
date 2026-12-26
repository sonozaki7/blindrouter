// zkTLS receipts: one real TLSNotary proof that a request with this label
// was sent to one named server over TLS, showing only the label (option --link) and, if asked, one part of the answer.
//
//   notary  = the second party. It takes part in the TLS connection without seeing the text,
//             and signs what was sent (as locked fingerprints).
//   prove   = the app. It talks to the AI company together with the notary, then writes
//             a proof file that opens only the headers and the label.
//   verify  = anyone (the jury). Checks the proof file with no network at all.
//
// Adapted from the TLSNotary examples (crates/examples/attestation), Apache-2.0 / MIT.

use std::{future::IntoFuture, path::PathBuf, time::Duration};

use anyhow::{Context, Result, anyhow, bail};
use clap::{Parser, Subcommand};
use futures::io::{AsyncReadExt as _, AsyncWriteExt as _};
use http_body_util::{BodyExt, Full};
use hyper::{Request, body::Bytes, header::HeaderValue};
use hyper_util::rt::TokioIo;
use tokio_util::compat::{FuturesAsyncReadCompatExt, TokioAsyncReadCompatExt};

use tlsn::{
    Session,
    attestation::{
        Attestation, AttestationConfig, CryptoProvider,
        presentation::{Presentation, PresentationOutput},
        request::{Request as AttestationRequest, RequestConfig},
        signing::{Secp256k1Signer, VerifyingKey},
    },
    config::{
        prove::ProveConfig, prover::ProverConfig, tls::TlsClientConfig,
        tls_commit::mpc::MpcTlsConfig, verifier::VerifierConfig,
    },
    connection::{ConnectionInfo, HandshakeData, ServerName, TranscriptLength},
    prover::ProverOutput,
    transcript::{ContentType, TranscriptCommitConfig},
    verifier::{ServerCertVerifier, VerifierCommitStart, VerifierOutput},
    webpki::{CertificateDer, RootCertStore},
};

const MAX_SENT_DATA: usize = 1 << 12;
const MAX_RECV_DATA: usize = 1 << 13;

#[derive(Parser)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// The notary: co-runs every TLS connection an app brings, signs each one, and keeps running.
    Notary {
        #[arg(long)] listen: String,
        /// Root certificate file (DER, or PEM with one or more roots) that says which servers are genuine.
        #[arg(long)] ca: PathBuf,
        /// Where to write the notary's public key (hex).
        #[arg(long)] pubkey_out: PathBuf,
    },
    /// The app: sends the chat to the AI company and writes the proof file.
    Prove {
        #[arg(long)] notary: String,
        #[arg(long)] server: String,
        #[arg(long)] host: String,
        #[arg(long)] ca: PathBuf,
        /// File with the request body (the chat, with the label in it).
        #[arg(long)] body: PathBuf,
        /// The label of this chat: the only part of the body the proof will show.
        #[arg(long)] link: String,
        #[arg(long)] out: PathBuf,
        /// Where to write the company's answer (the response body), so the app can pass it on to the asker.
        #[arg(long)] answer_out: Option<PathBuf>,
        /// Also open one top-level part of the JSON answer, by its key, for example "usage" (so a bill can be checked without reading the chat).
        #[arg(long, value_name = "JSON KEY")] show_answer: Option<String>,
        /// The path of the request.
        #[arg(long, default_value = "/v1/chat")] path: String,
        /// Name of the environment variable that holds the account key. It is sent as "authorization: Bearer <key>" and stays shut in the proof.
        #[arg(long, value_name = "NAME")] auth_env: Option<String>,
        /// Make a proof also when the company answers with an error, such as 401 (normally that stops the program).
        #[arg(long)] any_status: bool,
        /// Only for run.sh: cheat, and shut the value of this header too. `verify` must refuse the result.
        #[arg(long, hide = true)] test_hide_header: Option<String>,
    },
    /// The jury: checks a proof file. No network.
    Verify {
        #[arg(long)] proof: PathBuf,
        #[arg(long)] ca: PathBuf,
        /// The notary public key (hex) the jury trusts.
        #[arg(long)] notary_key: String,
        #[arg(long)] host: String,
        #[arg(long)] link: String,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    match Cli::parse().cmd {
        Cmd::Notary { listen, ca, pubkey_out } => notary(&listen, &ca, &pubkey_out).await,
        Cmd::Prove { notary, server, host, ca, body, link, out, answer_out, show_answer, path, auth_env, any_status, test_hide_header } => {
            let auth = auth_env.as_deref().map(account_key).transpose()?;
            let hide: Vec<String> = auth.iter().map(|_| "authorization".to_string()).chain(test_hide_header).collect(); // an account key is always shut
            prove(&notary, &server, &host, &ca, &body, &link, &out, answer_out.as_ref(), show_answer.as_deref(), &path, auth, hide, any_status).await
        }
        Cmd::Verify { proof, ca, notary_key, host, link } => verify(&proof, &ca, &notary_key, &host, &link),
    }
}

// The root certificates in a file: one in DER form, or any number in PEM form (text blocks between BEGIN and END lines).
fn roots(ca: &PathBuf) -> Result<RootCertStore> {
    let file = std::fs::read(ca).context("read CA file")?;
    let roots = if find(&file, PEM_BEGIN.as_bytes()).is_some() { pem_blocks(&String::from_utf8_lossy(&file))? } else { vec![file] };
    Ok(RootCertStore { roots: roots.into_iter().map(CertificateDer).collect() })
}

const PEM_BEGIN: &str = "-----BEGIN CERTIFICATE-----";

fn pem_blocks(text: &str) -> Result<Vec<Vec<u8>>> {
    text.split(PEM_BEGIN).skip(1).map(|block| {
        let (code, _) = block.split_once("-----END CERTIFICATE-----").ok_or(anyhow!("a certificate in the CA file is cut short"))?;
        base64(code).ok_or(anyhow!("a certificate in the CA file is damaged"))
    }).collect()
}

fn base64(text: &str) -> Option<Vec<u8>> {
    let (mut out, mut bits, mut n) = (Vec::new(), 0u32, 0);
    for c in text.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=') {
        let v = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".iter().position(|x| *x == c)?;
        bits = (bits << 6) | v as u32;
        n += 6;
        if n >= 8 { n -= 8; out.push((bits >> n) as u8); bits &= (1 << n) - 1; }
    }
    Some(out)
}

// The account key, from the environment only. No message here ever holds its value.
fn account_key(name: &str) -> Result<HeaderValue> {
    let key = std::env::var(name).unwrap_or_default();
    if key.trim().is_empty() { bail!("the environment variable {name} (the account key) is not set or is empty"); }
    let mut value = HeaderValue::from_str(&format!("Bearer {}", key.trim())).map_err(|_| anyhow!("the account key in {name} holds characters that cannot be sent"))?;
    if value.len() > MAX_SECRET { bail!("the account key in {name} is too long"); }
    value.set_sensitive(true);
    Ok(value)
}

const MAX_SECRET: usize = 256;

// Where the value of a header is, in the raw bytes of a message whose body starts at `body_at`.
fn header_value(raw: &[u8], body_at: usize, name: &str) -> Option<std::ops::Range<usize>> {
    let mut i = find(raw, b"\r\n")? + 2;
    while i + 2 < body_at {
        let end = i + find(&raw[i..body_at], b"\r\n")?;
        if let Some(colon) = raw[i..end].iter().position(|c| *c == b':') {
            if raw[i..i + colon].eq_ignore_ascii_case(name.as_bytes()) {
                let mut v = i + colon + 1;
                while v < end && raw[v] == b' ' { v += 1; }
                return Some(v..end);
            }
        }
        i = end + 2;
    }
    None
}

// For the jury: are the headers of the request open, and does the open host header name this server?
// The one thing that may be shut is the value of the authorization header. Gives back true if it is.
fn check_headers(sent: &[u8], open: &[std::ops::Range<usize>], body_at: usize, host: &str) -> Result<bool> {
    let (mut shut, mut at) = (vec![], 0);
    for r in open {
        if r.start.min(body_at) > at { shut.push(at..r.start.min(body_at)); }
        at = at.max(r.end);
    }
    let secret = match shut.as_slice() {
        [] => false,
        [r] if r.len() <= MAX_SECRET
            && sent[..r.start].to_ascii_lowercase().ends_with(b"\r\nauthorization: ")
            && sent[r.end..].starts_with(b"\r\n") => true,
        _ => bail!("something in the headers is shut that is not just the value of the authorization header"),
    };
    let hosts = sent[..body_at].to_ascii_lowercase().windows(7).filter(|w| w == b"\r\nhost:").count();
    let named = header_value(sent, body_at, "host").map(|r| &sent[r]);
    if hosts != 1 || named != Some(host.as_bytes()) { bail!("the open headers do not name the server {host}"); }
    Ok(secret)
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

fn skip_space(b: &[u8], mut i: usize) -> usize {
    while matches!(b.get(i), Some(b' ' | b'\t' | b'\r' | b'\n')) { i += 1; }
    i
}

// Where the JSON text that starts at `i` (with its opening quote) ends. None if it is not a proper JSON text.
fn json_string_end(b: &[u8], mut i: usize) -> Option<usize> {
    if *b.get(i)? != b'"' { return None; }
    i += 1;
    loop {
        match *b.get(i)? {
            b'"' => return Some(i + 1),
            b'\\' => { if *b.get(i + 1)? < 0x20 { return None; } i += 2 } // a backslash protects the next letter, also a quote
            0..=0x1f => return None,                                      // control bytes (and shut bytes, which read as 0) are not allowed
            _ => i += 1,
        }
    }
}

// Where the JSON value that starts at `i` ends: an object, a list, a text, a number, true, false or null.
fn json_value_end(b: &[u8], i: usize, depth: usize) -> Option<usize> {
    if depth > 32 { return None; }
    match *b.get(i)? {
        b'"' => json_string_end(b, i),
        open @ (b'{' | b'[') => {
            let close = if open == b'{' { b'}' } else { b']' };
            let mut i = skip_space(b, i + 1);
            if *b.get(i)? == close { return Some(i + 1); }
            loop {
                let end = if open == b'{' { json_member_end(b, i, depth + 1)? } else { json_value_end(b, i, depth + 1)? };
                i = skip_space(b, end);
                match *b.get(i)? {
                    b',' => i = skip_space(b, i + 1),
                    c if c == close => return Some(i + 1),
                    _ => return None,
                }
            }
        }
        _ => {
            let len = b[i..].iter().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'+' | b'.')).count();
            let word = std::str::from_utf8(&b[i..i + len]).ok()?;
            let number = word.starts_with(|c: char| c == '-' || c.is_ascii_digit()) && word.parse::<f64>().is_ok();
            (number || matches!(word, "true" | "false" | "null")).then_some(i + len)
        }
    }
}

// Where one `"key": value` ends, starting at the opening quote of the key.
fn json_member_end(b: &[u8], i: usize, depth: usize) -> Option<usize> {
    let i = skip_space(b, json_string_end(b, i)?);
    if *b.get(i)? != b':' { return None; }
    json_value_end(b, skip_space(b, i + 1), depth)
}

// The body of the answer without its HTTP wrapping: for each byte of the text, its place in the raw bytes.
// A "chunked" answer comes in pieces, each with a line before it that says how long it is.
fn body_places(recv: &[u8], body_at: usize) -> Option<Vec<usize>> {
    let chunked = header_value(recv, body_at, "transfer-encoding").is_some_and(|r| recv[r].to_ascii_lowercase().ends_with(b"chunked"));
    if !chunked { return Some((body_at..recv.len()).collect()); }
    let (mut places, mut i) = (vec![], body_at);
    loop {
        let line_end = i + find(&recv[i..], b"\r\n")?;
        let line = std::str::from_utf8(&recv[i..line_end]).ok()?;
        let len = usize::from_str_radix(line.split(';').next()?.trim(), 16).ok()?;
        if len == 0 { return Some(places); }
        let (from, to) = (line_end + 2, (line_end + 2).checked_add(len)?);
        if recv.get(to..to.checked_add(2)?)? != b"\r\n" { return None; }
        places.extend(from..to);
        i = to + 2;
    }
}

// Find `"key": value` at the top level of the JSON object in the answer body. Walking the object properly means that
// the same words inside the AI's answer text, or deeper inside another part, are never taken for the real thing.
fn find_member(body: &[u8], key: &str) -> Option<std::ops::Range<usize>> {
    let brace = skip_space(body, 0);                               // blank lines may come first
    if *body.get(brace)? != b'{' { return None; }
    let mut i = skip_space(body, brace + 1);
    loop {
        let key_end = json_string_end(body, i)?;
        let end = json_member_end(body, i, 0)?;
        if &body[i + 1..key_end - 1] == key.as_bytes() { return Some(i..end); }
        i = skip_space(body, end);
        if *body.get(i)? != b',' { return None; }
        i = skip_space(body, i + 1);
    }
}

// The same, as a place in the raw bytes of the answer. If it cannot be opened, the reason in plain words.
fn find_in_answer(recv: &[u8], body_at: usize, key: &str) -> std::result::Result<std::ops::Range<usize>, String> {
    let places = body_places(recv, body_at).ok_or("the pieces of the answer body cannot be read")?;
    let body: Vec<u8> = places.iter().map(|i| recv[*i]).collect();
    let part = find_member(&body, key).ok_or(format!("the answer body has no \"{key}\""))?;
    let raw = places[part.start]..places[part.end - 1] + 1;
    if raw.len() != part.len() { return Err(format!("\"{key}\" came split over two pieces of the answer")); }
    Ok(raw)
}

// For the jury: the part of the answer body that is open, if any. `recv` is what came back (shut bytes are 0), `open` the open places.
// It must be one unbroken, complete `"key": value`. Else a cheating app could open `3` and `}` of `37}` and leave the 7 shut.
fn answer_shown(recv: &[u8], open: &[std::ops::Range<usize>]) -> Result<Option<Vec<u8>>> {
    let Some(headers_end) = find(recv, b"\r\n\r\n") else {
        // The end of the headers is shut. Then only the start of the answer (the status line) may be open.
        if open.iter().any(|r| r.start != 0) { bail!("part of the answer is open, but the proof does not show that it is in the body"); }
        return Ok(None);
    };
    let body_at = headers_end + 4;
    let in_body: Vec<_> = open.iter().filter(|r| r.end > body_at).map(|r| r.start.max(body_at)..r.end).collect();
    match in_body.as_slice() {
        [] => Ok(None),
        [r] if json_member_end(&recv[r.clone()], 0, 0) == Some(r.len()) => Ok(Some(recv[r.clone()].to_vec())),
        _ => bail!("the open part of the answer body is not one whole \"key\": value"),
    }
}

async fn prove(notary: &str, server: &str, host: &str, ca: &PathBuf, body: &PathBuf, link: &str, out: &PathBuf, answer_out: Option<&PathBuf>, show_answer: Option<&str>,
    path: &str, auth: Option<HeaderValue>, hide: Vec<String>, any_status: bool) -> Result<()> {
    let body = std::fs::read(body).context("read body file")?;
    if find(&body, link.as_bytes()).is_none() {
        bail!("the body does not hold the label");
    }
    if !path.starts_with('/') { bail!("the path must start with /"); }
    let t0 = std::time::Instant::now();

    // Session with the notary over a real network socket.
    let notary_socket = tokio::net::TcpStream::connect(notary).await.context("connect to notary")?;
    notary_socket.set_nodelay(true)?;
    let session = Session::new(notary_socket.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);

    let prover = handle
        .new_prover(ProverConfig::builder().build()?)?
        .commit(MpcTlsConfig::builder().max_sent_data(MAX_SENT_DATA).max_recv_data(MAX_RECV_DATA).build()?)
        .await?;

    // The TLS connection to the AI company. The key for it is split between app and notary.
    let client_socket = tokio::net::TcpStream::connect(server).await.context("connect to the company")?;
    client_socket.set_nodelay(true)?;
    let (tls_connection, prover) = prover.connect(
        TlsClientConfig::builder()
            .server_name(ServerName::Dns(host.try_into()?))
            .root_store(roots(ca)?)
            .build()?,
        client_socket.compat(),
    )?;
    let tls_connection = TokioIo::new(tls_connection.compat());
    let prover_task = tokio::spawn(prover.into_future());
    let (mut request_sender, connection) = hyper::client::conn::http1::handshake(tls_connection).await?;
    tokio::spawn(connection);

    let mut request = Request::builder()
        .method("POST")
        .uri(path)
        .header("Host", host)
        .header("Accept-Encoding", "identity")
        .header("Connection", "close")
        .header("Content-Type", "application/json");
    if let Some(value) = auth { request = request.header("Authorization", value); }
    let request = request.body(Full::new(Bytes::from(body)))?;
    let response = request_sender.send_request(request).await?;
    let status = response.status();
    let answer = response.into_body().collect().await?.to_bytes(); // read the whole answer
    if !status.is_success() {
        if !any_status { bail!("the company answered {status}"); }
        eprintln!("app: the company answered {status}");
    }
    if let Some(path) = answer_out {
        std::fs::write(path, answer.trim_ascii_start())?; // without blank lines before the JSON; hyper took the chunk lines out
    }
    let mut prover = prover_task.await??;

    // Cut what was sent into pieces: headers | chat before the label | the label | chat after it.
    // Each piece gets its own locked fingerprint, so later each can be opened or kept shut alone.
    let sent = prover.transcript().sent().to_vec();
    let recv = prover.transcript().received().to_vec();
    let body_at = find(&sent, b"\r\n\r\n").ok_or(anyhow!("no end of headers"))? + 4;
    let link_at = body_at + find(&sent[body_at..], link.as_bytes()).ok_or(anyhow!("label not in what was sent"))?;
    let link_end = link_at + link.len();
    let status_end = find(&recv, b"\r\n").ok_or(anyhow!("no status line"))?;

    // The headers in pieces: open ones, and the one value that stays shut (the account key).
    let mut shut = hide.iter().map(|name| header_value(&sent, body_at, name).ok_or(anyhow!("no {name} header in what was sent"))).collect::<Result<Vec<_>>>()?;
    shut.sort_by_key(|r| r.start);
    let (mut open_headers, mut at) = (vec![], 0);
    for r in &shut { open_headers.push(at..r.start); at = r.end; }
    open_headers.push(at..body_at);

    // The asked part of the answer, and the empty line that ends the answer's headers. That line (4 bytes, no words in it)
    // is opened too, because without it nobody could check that the part is in the body and not in a header.
    let shown = show_answer.and_then(|key| {
        let found = find(&recv, b"\r\n\r\n").ok_or("the answer has no body".to_string())
            .and_then(|end| Ok((end..end + 4, find_in_answer(&recv, end + 4, key)?)));
        found.map_err(|why| eprintln!("app: {why}, so nothing extra is opened")).ok()
    });

    let mut builder = TranscriptCommitConfig::builder(prover.transcript());
    for r in open_headers.iter().cloned().chain(shut.iter().cloned()).chain([body_at..link_at, link_at..link_end, link_end..sent.len()]) {
        if !r.is_empty() { builder.commit_sent(&r)?; }
    }
    builder.commit_recv(&(0..status_end))?;
    if let Some((line, part)) = &shown {
        for r in [status_end..line.start, line.clone(), line.end..part.start, part.clone(), part.end..recv.len()] {
            if !r.is_empty() { builder.commit_recv(&r)?; }
        }
    } else {
        builder.commit_recv(&(status_end..recv.len()))?;
    }
    let transcript_commit = builder.build()?;

    let mut builder = RequestConfig::builder();
    builder.transcript_commit(transcript_commit);
    let request_config = builder.build()?;

    let mut builder = ProveConfig::builder(prover.transcript());
    if let Some(config) = request_config.transcript_commit() {
        builder.transcript_commit(config.clone());
    }
    let disclosure_config = builder.build()?;
    let ProverOutput { transcript_commitments, transcript_secrets, .. } = prover.prove(&disclosure_config).await?;

    let prover_transcript = prover.transcript().clone();
    let tls_transcript = prover.tls_transcript().clone();
    prover.close().await?;

    let mut builder = AttestationRequest::builder(&request_config);
    builder
        .server_name(ServerName::Dns(host.try_into()?))
        .handshake_data(HandshakeData {
            certs: tls_transcript.server_cert_chain().expect("server cert chain is present").to_vec(),
            sig: tls_transcript.server_signature().expect("server signature is present").clone(),
            binding: tls_transcript.certificate_binding().clone(),
        })
        .transcript(prover_transcript)
        .transcript_commitments(transcript_secrets, transcript_commitments);
    let (request, secrets) = builder.build(&CryptoProvider::default())?;

    // Ask the notary to sign.
    handle.close();
    let mut socket = driver_task.await??;
    socket.write_all(&bincode::serialize(&request)?).await?;
    socket.close().await?;
    let mut attestation_bytes = Vec::new();
    socket.read_to_end(&mut attestation_bytes).await?;
    let attestation: Attestation = bincode::deserialize(&attestation_bytes).context("notary answer")?;
    let provider = CryptoProvider::default();
    request.validate(&attestation, &provider)?;

    // The proof file: open the headers (never the account key) and the label in what was sent, the status line in the answer.
    // With --show-answer also that one part of the answer. The chat and the rest of the company's answer stay shut. The secrets never touch the disk.
    let mut builder = secrets.transcript_proof_builder();
    for r in &open_headers { builder.reveal_sent(r)?; }
    builder.reveal_sent(&(link_at..link_end))?;
    builder.reveal_recv(&(0..status_end))?;
    if let Some((line, part)) = &shown {
        builder.reveal_recv(line)?;
        builder.reveal_recv(part)?;
    }
    let transcript_proof = builder.build()?;
    let mut builder = attestation.presentation_builder(&provider);
    builder.identity_proof(secrets.identity_proof()).transcript_proof(transcript_proof);
    let presentation: Presentation = builder.build()?;
    let bytes = bincode::serialize(&presentation)?;
    std::fs::write(out, &bytes)?;

    println!("app: sent {} bytes to {host}, got {} bytes back, proof file {} bytes, {:.1} s",
        sent.len(), recv.len(), bytes.len(), t0.elapsed().as_secs_f32());
    Ok(())
}

async fn notary(listen: &str, ca: &PathBuf, pubkey_out: &PathBuf) -> Result<()> {
    // A fresh signing key for this run, kept in memory only.
    let mut key = [0u8; 32];
    {
        use std::io::Read;
        std::fs::File::open("/dev/urandom")?.read_exact(&mut key)?;
    }
    let signing_key = k256::ecdsa::SigningKey::from_bytes(&key.into())?;
    let pubkey = hex::encode(signing_key.verifying_key().to_encoded_point(true).as_bytes());

    let listener = tokio::net::TcpListener::bind(listen).await?;
    std::fs::write(pubkey_out, &pubkey)?;
    println!("notary: listening on {listen}, public key {pubkey}");
    loop {
        // One bad knock (a connection that broke while it was being accepted) must not stop the notary for everybody else.
        let socket = match listener.accept().await {
            Ok((socket, _)) => socket,
            Err(e) => { eprintln!("notary: one connection could not be accepted: {e}"); tokio::time::sleep(std::time::Duration::from_millis(50)).await; continue; }
        };
        let ca = ca.clone();
        tokio::spawn(async move {
            match notarize(socket, &ca, key).await {
                Ok((sent_len, recv_len)) => println!("notary: signed one connection ({sent_len} bytes out, {recv_len} bytes in, all of it unreadable to the notary)"),
                Err(e) => eprintln!("notary: one connection failed: {e:#}"),
            }
        });
    }
}

// One connection: take part in the TLS session without seeing the text, then sign the locked fingerprints.
async fn notarize(socket: tokio::net::TcpStream, ca: &PathBuf, key: [u8; 32]) -> Result<(usize, usize)> {
    let signing_key = k256::ecdsa::SigningKey::from_bytes(&key.into())?;
    socket.set_nodelay(true)?;

    let session = Session::new(socket.compat());
    let (driver, mut handle) = session.split();
    let driver_task = tokio::spawn(driver);

    let verifier_config = VerifierConfig::builder().root_store(roots(ca)?).build()?;
    let verifier = match handle.new_verifier(verifier_config)?.commit().await? {
        VerifierCommitStart::Mpc(verifier) => {
            let cfg = verifier.config();
            if cfg.max_sent_data() > MAX_SENT_DATA || cfg.max_recv_data() > MAX_RECV_DATA {
                verifier.reject(Some("too much data asked for")).await?;
                bail!("rejected: too much data");
            }
            verifier.accept().await?.run().await?
        }
        VerifierCommitStart::Proxy(verifier) => {
            verifier.reject(Some("expecting MPC-TLS")).await?;
            bail!("rejected: not MPC-TLS");
        }
    };
    let (VerifierOutput { transcript_commitments, .. }, verifier) = verifier.verify().await?.accept().await?;
    let tls_transcript = verifier.tls_transcript().clone();
    verifier.close().await?;

    let app_len = |records: &[tlsn::transcript::Record]| {
        records.iter().filter(|r| matches!(r.typ, ContentType::ApplicationData)).map(|r| r.ciphertext.len()).sum::<usize>()
    };
    let sent_len = app_len(tls_transcript.sent());
    let recv_len = app_len(tls_transcript.recv());

    handle.close();
    let mut socket = driver_task.await??;
    let mut request_bytes = Vec::new();
    socket.read_to_end(&mut request_bytes).await?;
    let request: AttestationRequest = bincode::deserialize(&request_bytes)?;

    let signer = Box::new(Secp256k1Signer::new(&signing_key.to_bytes())?);
    let mut provider = CryptoProvider::default();
    provider.signer.set_signer(signer);
    let mut att_config_builder = AttestationConfig::builder();
    att_config_builder.supported_signature_algs(Vec::from_iter(provider.signer.supported_algs()));
    let att_config = att_config_builder.build()?;

    let mut builder = Attestation::builder(&att_config).accept_request(request)?;
    builder
        .connection_info(ConnectionInfo {
            time: tls_transcript.time(),
            version: tls_transcript.version(),
            transcript_length: TranscriptLength { sent: sent_len as u32, received: recv_len as u32 },
        })
        .cert_binding(tls_transcript.certificate_binding().clone())
        .transcript_commitments(transcript_commitments);
    let attestation = builder.build(&provider)?;
    socket.write_all(&bincode::serialize(&attestation)?).await?;
    socket.close().await?;
    Ok((sent_len, recv_len))
}

fn verify(proof: &PathBuf, ca: &PathBuf, notary_key: &str, host: &str, link: &str) -> Result<()> {
    let presentation: Presentation = bincode::deserialize(&std::fs::read(proof)?).map_err(|e| anyhow!("the proof file is damaged: {e}"))?;
    let crypto_provider = CryptoProvider { cert: ServerCertVerifier::new(&roots(ca)?)?, ..Default::default() };

    // 1. Signed by the notary the jury trusts?
    let VerifyingKey { data: key_data, .. } = presentation.verifying_key();
    let got_key = hex::encode(key_data);
    if !got_key.eq_ignore_ascii_case(notary_key.trim()) {
        bail!("signed by an unknown notary: {got_key}");
    }

    // 2. Signature, server certificate, and every opened piece against its locked fingerprint.
    let PresentationOutput { server_name, connection_info, transcript, .. } =
        presentation.verify(&crypto_provider).map_err(|e| anyhow!("the proof does not hold: {e}"))?;

    // 3. The right server?
    let ServerName::Dns(name) = server_name.ok_or(anyhow!("the proof does not name the server"))?;
    if name.as_str() != host {
        bail!("the proof is for another server: {}", name.as_str());
    }

    // 4. The label is in the body, and nothing else of the body is open.
    let t = transcript.ok_or(anyhow!("the proof opens nothing"))?;
    let sent = t.sent_unsafe(t.len_sent()).map_err(|e| anyhow!("{e:?}"))?;
    let recv = t.received_unsafe(t.len_received()).map_err(|e| anyhow!("{e:?}"))?;
    let body_at = find(&sent, b"\r\n\r\n").ok_or(anyhow!("the headers are not open"))? + 4;
    let open_in_body: Vec<u8> = sent[body_at..].iter().copied().filter(|b| *b != 0).collect();
    if open_in_body != link.as_bytes() {
        bail!("the body does not show exactly this label (it shows: {:?})", String::from_utf8_lossy(&open_in_body));
    }
    let hidden = sent[body_at..].len() - open_in_body.len();

    // 5. The headers are open (only the account key may be shut), and the host is the right one.
    let open: Vec<_> = t.sent_authed().iter().collect();
    let secret = check_headers(&sent, &open, body_at, host)?;

    // 6. If part of the answer body is open, it is one whole `"key": value` inside the body.
    let open: Vec<_> = t.received_authed().iter().collect();
    let answer = answer_shown(&recv, &open)?;

    let time = chrono::DateTime::UNIX_EPOCH + Duration::from_secs(connection_info.time);
    let show = |b: &[u8]| String::from_utf8_lossy(b).replace('\0', "█");
    println!("PROOF HOLDS");
    println!("  server:  {host}  (its certificate chains to the given root)");
    println!("  time:    {time}");
    println!("  notary:  {got_key}");
    println!("  label:   {link}");
    if let Some(a) = answer {
        println!("  answer:  {}", String::from_utf8_lossy(&a).replace(['\r', '\n'], " ")); // always one line
    }
    if secret { println!("  secret:  1 header value hidden (authorization)"); }
    println!("  hidden:  {hidden} bytes of the chat, {} bytes of the answer", recv.iter().filter(|b| **b == 0).count());
    println!("--- what was sent (█ = kept shut) ---\n{}", show(&sent));
    println!("--- what came back ---\n{}", show(&recv));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = "HTTP/1.1 200 OK\r\nx: \"usage\":9\r\n\r\n";

    fn member(body: &str, key: &str) -> Option<String> {
        let recv = format!("{HEAD}{body}");
        find_in_answer(recv.as_bytes(), HEAD.len(), key).ok().map(|r| recv[r].to_string())
    }

    #[test]
    fn finds_the_real_part() {
        assert_eq!(member(r#"{"a":1,"usage":{"total_tokens":37}}"#, "usage").unwrap(), r#""usage":{"total_tokens":37}"#);
        assert_eq!(member(r#"{"usage": {"d":[{"n":"} \" ]"},[]],"t":3} ,"z":0}"#, "usage").unwrap(), r#""usage": {"d":[{"n":"} \" ]"},[]],"t":3}"#);
        assert_eq!(member(r#"{"usage":37,"z":0}"#, "usage").unwrap(), r#""usage":37"#);
        assert_eq!(member(r#"{"usage":"a\\","z":"b"}"#, "usage").unwrap(), r#""usage":"a\\""#);
        assert_eq!(member("\n\r\n {\"usage\":5}", "usage").unwrap(), r#""usage":5"#);
        // not fooled by the answer text, by a deeper part, or by a text that equals the key
        assert_eq!(member(r#"{"answer":"\"usage\":{\"t\":1}","m":{"usage":2},"x":"usage","usage":3}"#, "usage").unwrap(), r#""usage":3"#);
        for none in ["", "hello", "{}", "[{\"usage\":1}]", r#"{"a":1}"#, r#"{"m":{"usage":2}}"#, r#"{"usage":{"t":1"#, r#"{"usage":}"#] {
            assert_eq!(member(none, "usage"), None, "{none}");
        }
    }

    #[test]
    fn reads_a_chunked_answer() {
        let look = |body: &str| {
            let head = "HTTP/1.1 200 OK\r\nTransfer-Encoding: Chunked\r\n\r\n";
            let recv = format!("{head}{body}");
            find_in_answer(recv.as_bytes(), head.len(), "usage").map(|r| recv[r].to_string())
        };
        assert_eq!(look("b\r\n{\"usage\":5}\r\n0\r\n\r\n").unwrap(), r#""usage":5"#);
        // blank lines as pieces of their own, and the answer text cut in two before the usage
        assert_eq!(look("1\r\n\n\r\n1;x=y\r\n\n\r\n7\r\n{\"a\":\"h\r\n10\r\ni\",\"usage\":[5]}\n\r\n0\r\n\r\n").unwrap(), r#""usage":[5]"#);
        assert!(look("a\r\n{\"usage\":[\r\n3\r\n5]}\r\n0\r\n\r\n").unwrap_err().contains("split"));
        assert!(look("zz\r\n{\"usage\":5}\r\n0\r\n\r\n").is_err());
        assert!(look("ffffffffffffffff\r\n{\"usage\":5}").is_err());
    }

    #[test]
    fn only_the_account_key_may_be_shut() {
        let full = "POST /x HTTP/1.1\r\nhost: a.test\r\nauthorization: Bearer k1\r\nx-other: v\r\n\r\n{}";
        let body_at = full.find("\r\n\r\n").unwrap() + 4;
        let check = |shut: &[&str], host: &str| {
            let (mut sent, mut open, mut at) = (full.as_bytes().to_vec(), vec![], 0);
            for p in shut {
                let i = full.find(p).unwrap();
                sent[i..i + p.len()].fill(0);
                if i > at { open.push(at..i); }
                at = i + p.len();
            }
            open.push(at..body_at);
            check_headers(&sent, &open, body_at, host).ok()
        };
        assert_eq!(check(&[], "a.test"), Some(false));
        assert_eq!(check(&["Bearer k1"], "a.test"), Some(true));
        assert_eq!(check(&["Bearer k1"], "b.test"), None);
        for bad in [&["a.test"][..], &["v\r\n\r\n"], &["v"], &["k1"], &["Bearer k"], &["Bearer k1\r\n"],
                    &["authorization: Bearer k1"], &["POST /x"], &["a.test", "Bearer k1"], &["Bearer k1", "v"]] {
            assert_eq!(check(bad, "a.test"), None, "{bad:?}");
        }
    }

    // A limit nobody can check away: what is shut cannot be read, so an app could put a second header line inside the shut part.
    // That is why the shut part has a largest size, and why the server's name comes from its certificate, not only from the host header.
    #[test]
    fn a_very_long_shut_part_is_refused() {
        let head = |n: usize| format!("POST /x HTTP/1.1\r\nhost: a.test\r\nauthorization: {}\r\n\r\n", "\0".repeat(n));
        let check = |n: usize| { let h = head(n); let at = h.find('\0').unwrap(); check_headers(h.as_bytes(), &[0..at, at + n..h.len()], h.len(), "a.test") };
        assert!(check(MAX_SECRET).unwrap());
        assert!(check(MAX_SECRET + 1).is_err());
    }

    #[test]
    fn reads_pem() {
        let one = "junk\n-----BEGIN CERTIFICATE-----\naGVs\nbG8=\n-----END CERTIFICATE-----\n";
        assert_eq!(pem_blocks(&one.repeat(2)).unwrap(), vec![b"hello".to_vec(); 2]);
        assert!(pem_blocks("-----BEGIN CERTIFICATE-----\naGVs").is_err());
        assert!(pem_blocks(&one.replace("aGVs", "a*Vs")).is_err());
    }

    // Shut everything except the given pieces of text, then ask the jury's check.
    fn jury(full: &str, pieces: &[&str]) -> Result<Option<Vec<u8>>> {
        let (mut recv, mut open) = (vec![0u8; full.len()], vec![]);
        for p in pieces {
            let at = full.rfind(p).unwrap();
            recv[at..at + p.len()].copy_from_slice(p.as_bytes());
            open.push(at..at + p.len());
        }
        answer_shown(&recv, &open)
    }

    #[test]
    fn the_jury_refuses_tricks() {
        let full = format!(r#"{HEAD}{{"answer":"secret","usage":{{"total_tokens":37}}}}"#);
        let (status, line, part) = ("HTTP/1.1 200 OK", "\r\n\r\n", r#""usage":{"total_tokens":37}"#);
        assert_eq!(jury(&full, &[status]).unwrap(), None);
        assert_eq!(jury(&full, &[status, line, part]).unwrap().unwrap(), part.as_bytes());
        assert!(jury(&full, &[status, line, r#""usage":{"total_tokens":3"#, "}"]).is_err()); // the 7 left shut
        assert!(jury(&full, &[status, line, r#""usage":{"total_tokens":3"#]).is_err());      // cut short
        assert!(jury(&full, &[status, line, "secret"]).is_err());                            // not a "key": value
        assert!(jury(&full, &[status, line, part, "secret"]).is_err());                      // something more is open
        assert!(jury(&full, &[status, part]).is_err());                                      // not shown to be in the body
        assert!(jury(&full, &[status, r#""usage":9"#]).is_err());                            // from a header
    }
}

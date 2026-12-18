#!/usr/bin/env node
/**
 * fake-peer: a stand-in NearCall *Client* for testing a Host phone's signaling without a second
 * phone. Development tool only; the app itself never talks to a laptop.
 *
 *   node tools/fake-peer.mjs <hostIp> <port> <roomId> [mode]
 *
 * modes:
 *   (none)    behave: HELLO, PING every 5 s, then type commands:
 *               /call      send CALL_REQUEST (the phone should ring)
 *               /accept    accept the phone's last CALL_REQUEST (no real media: the laptop has none)
 *               /reject    decline the phone's last CALL_REQUEST
 *               /end       send CALL_END for the current call
 *               {...}      send any raw JSON line (try malformed or spoofed messages)
 *               /bye       polite hang-up (BYE);  Ctrl+C = abrupt close (like the app being killed)
 *   silent    handshake, then never send anything again (like Wi-Fi vanishing):
 *             the Host should give up after its 15 s read timeout
 *   garbage   send a line that is not JSON: the Host should drop us (protocol violation)
 *   huge      send a 70 KB line: the Host should drop us before buffering it all
 *   nohello   send CHAT before the handshake: the Host should answer REJECT PROTOCOL
 */
import net from 'node:net';
import readline from 'node:readline';

const [ip, port, roomId, mode = 'normal'] = process.argv.slice(2);
if (!ip || !port || !roomId) {
  console.error('usage: node tools/fake-peer.mjs <hostIp> <port> <roomId> [silent|garbage|huge|nohello]');
  process.exit(2);
}

const t0 = Date.now();
const log = (...a) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const sendJson = obj => socket.write(JSON.stringify(obj) + '\n');

const socket = net.connect({ host: ip, port: Number(port) }, () => {
  log(`TCP connected to ${ip}:${port} (mode: ${mode})`);
  if (mode === 'garbage') return socket.write('hello, I am not JSON\n');
  if (mode === 'huge') return socket.write('{"type":"CHAT","text":"' + 'x'.repeat(70 * 1024) + '"}\n');
  if (mode === 'nohello') return sendJson({ type: 'CHAT', text: 'skipping the handshake' });
  sendJson({ type: 'HELLO', v: 1, roomId, name: 'Laptop (fake-peer)' });
});

let pinger;
let callId = null;
let buffered = '';
socket.setEncoding('utf8');
socket.on('data', chunk => {
  // TCP is a byte stream: one 'data' event may hold half a line or three lines. Split on '\n'.
  buffered += chunk;
  let nl;
  while ((nl = buffered.indexOf('\n')) >= 0) {
    const line = buffered.slice(0, nl);
    buffered = buffered.slice(nl + 1);
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      log('host sent non-JSON?!', line.slice(0, 80));
      continue;
    }
    if (msg.type === 'PING') continue;
    log('<-', line.length > 200 ? line.slice(0, 200) + '…' : line);
    if (msg.type === 'CALL_REQUEST') {
      callId = msg.callId;
      log('phone is calling us: /accept or /reject');
    }
    if (msg.type === 'WELCOME' && mode === 'normal') {
      pinger = setInterval(() => sendJson({ type: 'PING' }), 5000);
      log('handshake done. Type a message + Enter. "/bye" hangs up politely, Ctrl+C hangs up abruptly.');
    }
    if (msg.type === 'WELCOME' && mode === 'silent') {
      log('handshake done; now going silent. Watch how long the Host takes to notice...');
    }
  }
});
socket.on('close', () => {
  clearInterval(pinger);
  log('connection closed');
  process.exit(0);
});
socket.on('error', e => log('socket error:', e.code ?? e.message));

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', text => {
  if (text === '/bye') {
    sendJson({ type: 'BYE' });
    return socket.end();
  }
  if (text === '/call') {
    callId = Math.random().toString(36).slice(2, 12);
    return sendJson({ type: 'CALL_REQUEST', callId });
  }
  if (text === '/accept' || text === '/reject' || text === '/end') {
    if (!callId) return log('no call yet');
    if (text === '/accept') return sendJson({ type: 'CALL_ACCEPT', callId });
    if (text === '/reject') return sendJson({ type: 'CALL_REJECT', callId, reason: 'declined' });
    return sendJson({ type: 'CALL_END', callId });
  }
  if (text.startsWith('{')) return socket.write(text + '\n');
  if (text.trim()) sendJson({ type: 'CHAT', text });
});
process.on('SIGINT', () => {
  log('Ctrl+C: destroying the socket without BYE');
  socket.destroy();
});

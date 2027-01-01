import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes, randomInt } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { apply, newState, restore, RuleError, HOST_ACTIONS, UNDOABLE } from './lib/game.js';
import { boardView, hostView, playerView } from './lib/views.js';
import { mergeKrillion, normalize, sampleContent } from './lib/content.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const PUBLIC = path.join(ROOT, 'public');
const MEDIA = path.join(DATA, 'media');
const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD = 500 * 1024 * 1024;
fs.mkdirSync(MEDIA, { recursive: true });

// ---------- saved data ----------
const CONTENT_FILE = path.join(DATA, 'game.json');
const KRILLION_FILE = path.join(DATA, 'krillion.json');
const STATE_FILE = path.join(DATA, 'state.json');

function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    console.error(`Could not save ${path.basename(file)}: ${e.message}`);
    return false;
  }
}

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    const bad = `${file}.broken-${Date.now()}`;
    fs.renameSync(file, bad);
    console.error(`${path.basename(file)} could not be read. It was kept as ${path.basename(bad)}.`);
    return null;
  }
}

const savedContent = readJson(CONTENT_FILE);
let content = savedContent ? normalize(savedContent) : sampleContent();
let contentRev = Date.now(); // never repeats, so an editor left open across a restart cannot save old clues over new ones
content.krillion = mergeKrillion(readJson(KRILLION_FILE), savedContent?.krillion);
const saveContent = ({ krillion, ...clues }) => writeJson(KRILLION_FILE, krillion) && writeJson(CONTENT_FILE, clues);
if (!savedContent || savedContent.krillion) saveContent(content);

const saved = readJson(STATE_FILE);
let state = saved?.state ?? newState();
let history = []; // for undo
const pin = process.env.PIN || saved?.pin || String(randomInt(1000, 10000));
// Every start opens on the start menu with a new game. Teams, players and the PIN carry over.
function toStartMenu() {
  history = [];
  state = apply(state, { type: 'newGame' }, {});
}
if (state.phase !== 'lobby') toStartMenu();

const save = () => writeJson(STATE_FILE, { pin, state });
save();

// ---------- web server ----------
const TYPES = {
  html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2', svg: 'image/svg+xml',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};
const PAGES = { '/': 'board.html', '/host': 'host.html', '/play': 'play.html', '/editor': 'editor.html' };

function lanAddress() {
  if (process.env.HOST_IP) return process.env.HOST_IP;
  const rank = (name, ip) => (/vethernet|wsl|virtual|vmware|docker|tailscale|vpn|loopback/i.test(name) ? 10 : 0)
    + (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 5);
  const found = Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list.filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ ip: i.address, r: rank(name, i.address) })))
    .sort((a, b) => a.r - b.r);
  return found[0]?.ip ?? 'localhost';
}
const playUrl = () => `http://${lanAddress()}:${PORT}/play`;

// PIN checks slow down guessing: 8 wrong tries per device per minute.
const misses = new Map();
function pinOk(given, ip) {
  const m = misses.get(ip);
  if (m && m.until > Date.now() && m.count >= 8) return false;
  if (given === pin) { misses.delete(ip); return true; }
  if (given) misses.set(ip, m && m.until > Date.now() ? { ...m, count: m.count + 1 } : { count: 1, until: Date.now() + 60_000 });
  return false;
}

const json = (res, code, data) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

function sendFile(req, res, dir, name) {
  const file = path.join(dir, name);
  const type = TYPES[path.extname(file).slice(1).toLowerCase()];
  if (!file.startsWith(dir + path.sep) || !type || !fs.existsSync(file)) return json(res, 404, { error: 'Not found' });
  const { size } = fs.statSync(file);
  const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  let range;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) { // seeking in audio and video needs partial responses
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    range = { start, end };
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  } else res.writeHead(200, { ...head, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  pipeline(fs.createReadStream(file, range), res).catch(() => {});
}

async function readBody(req, limit) {
  const parts = []; let size = 0;
  for await (const p of req) {
    if ((size += p.length) > limit) throw new Error('Too large');
    parts.push(p);
  }
  return Buffer.concat(parts);
}

async function upload(req, res, url) {
  const ext = path.extname(url.searchParams.get('name') ?? '').slice(1).toLowerCase();
  const type = TYPES[ext]?.split('/')[0];
  if (!['image', 'audio', 'video'].includes(type) || ext === 'svg') {
    return json(res, 415, { error: 'Use jpg, png, gif, webp, mp3, m4a, wav, ogg, mp4, webm or mov.' });
  }
  // Random names, so a file name can never give away the answer.
  const file = `${randomBytes(8).toString('hex')}.${ext}`;
  const full = path.join(MEDIA, file);
  let size = 0;
  const cap = new Transform({ transform(chunk, _, cb) { size += chunk.length; cb(size > MAX_UPLOAD ? new Error('Files can be up to 500 MB.') : null, chunk); } });
  try {
    await pipeline(req, cap, fs.createWriteStream(full));
    json(res, 200, { type, file });
  } catch (e) {
    fs.rmSync(full, { force: true }); // only our own half-written upload
    if (!res.headersSent && !res.destroyed) json(res, 413, { error: e.message });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) {
      if (!pinOk(req.headers['x-pin'], req.socket.remoteAddress)) return json(res, 401, { error: 'Wrong PIN' });
      if (p === '/api/content' && req.method === 'GET') return json(res, 200, { rev: contentRev, content });
      if (p === '/api/content' && req.method === 'PUT') {
        const body = JSON.parse(await readBody(req, 2e6));
        if (body.rev !== contentRev) return json(res, 409, { error: 'The clues were changed in another window. Reload this page.' });
        const next = normalize(body.content);
        if (!saveContent(next)) return json(res, 500, { error: 'Could not save to disk.' });
        content = next; contentRev++;
        json(res, 200, { rev: contentRev });
        return broadcast();
      }
      if (p === '/api/media' && req.method === 'PUT') return await upload(req, res, url);
      return json(res, 404, { error: 'Not found' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Not allowed' });
    if (p === '/qr.svg') {
      const svg = await QRCode.toString(playUrl(), { type: 'svg', margin: 2 });
      res.writeHead(200, { 'Content-Type': TYPES.svg, 'Cache-Control': 'no-store' });
      return res.end(svg);
    }
    if (p.startsWith('/media/')) return sendFile(req, res, MEDIA, p.slice(7));
    return sendFile(req, res, PUBLIC, PAGES[p] ?? p.slice(1));
  } catch (e) {
    if (!res.headersSent) json(res, 400, { error: 'Bad request' });
  }
});

// ---------- live connections ----------
const wss = new WebSocketServer({ server, maxPayload: 16 * 1024 });
const clients = new Set(); // { ws, role, playerId, token, ping, sentAt }
const send = (c, msg) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); };

function viewFor(c, now) {
  if (c.role === 'board') return { ...boardView(state, content, now), playUrl: playUrl() };
  if (c.role === 'player') return playerView(state, content, now, c.playerId);
  const pings = new Map();
  let boards = 0;
  for (const o of clients) {
    if (o.role === 'player' && o.playerId) pings.set(o.playerId, o.ping ?? 0);
    if (o.role === 'board') boards++;
  }
  return hostView(state, content, now, { pings, boards, canUndo: history.length > 0 });
}

function broadcast(only) {
  const now = Date.now();
  for (const c of clients) if (c.role && (!only || c.role === only)) send(c, { t: 'state', now, view: viewFor(c, now) });
}

// Phones that dropped off within the last few seconds still count, so a quick refresh does not cost anyone their seat.
const droppedAt = new Map();
function online(now) {
  const ids = new Set([...clients].filter((c) => c.role === 'player' && c.playerId).map((c) => c.playerId));
  for (const [id, at] of droppedAt) if (now - at < 5000) ids.add(id);
  return ids;
}

// Ends Krillion answering on time. The short extra wait lets the last keystrokes arrive.
let krTimer = null;
function armKrTimer() {
  clearTimeout(krTimer);
  if (state.phase !== 'krAnswer') return;
  const { openId, deadline } = state.kr;
  krTimer = setTimeout(() => {
    if (state.phase === 'krAnswer' && state.kr.openId === openId) act({ type: 'krTime', openId });
  }, Math.max(0, deadline - Date.now()) + 400);
}

function act(action) {
  const now = Date.now();
  if (action.type === 'newGame') { toStartMenu(); broadcast(); save(); return; }
  const next = apply(state, action, { now, rng: Math.random, content, online: online(now) });
  if (action.type === 'krDraft') { state = next; return; } // one per keystroke, and nobody else sees it
  if (action.type === 'krSeats' && JSON.stringify(next) === JSON.stringify(state)) return;
  if (UNDOABLE.includes(action.type)) {
    const { players, ...rest } = state; // players are never rewound
    history.push({ at: now, state: rest });
    history = history.slice(-40);
  }
  if (state.phase === 'krAnswer' && next.phase === 'krJudge') history = []; // submitted answers are final, so Undo stops here
  state = next;
  armKrTimer();
  broadcast(); // phones first, disk second
  save();
}

function undo() {
  const last = history.pop();
  if (!last) throw new RuleError('Nothing to undo.');
  state = restore(state, last.state, last.at, Date.now());
  armKrTimer();
  broadcast();
  save();
}

function onMessage(c, m) {
  if (m.t === 'hello' && !c.role) {
    if (m.role === 'host') {
      if (!pinOk(String(m.pin ?? ''), c.ip)) return send(c, { t: 'denied' });
      c.role = 'host';
    } else if (m.role === 'board') c.role = 'board';
    else if (m.role === 'player') {
      c.role = 'player';
      const known = typeof m.token === 'string' && state.players.find((p) => p.token === m.token);
      c.token = known ? m.token : randomBytes(16).toString('hex');
      c.playerId = known ? known.id : randomBytes(6).toString('hex');
      if (!known) send(c, { t: 'token', token: c.token });
    } else return;
    const now = Date.now();
    send(c, { t: 'state', now, view: viewFor(c, now) });
    if (c.role !== 'host') broadcast('host');
    return;
  }
  if (c.role === 'player' && m.t === 'buzz') {
    // A buzz that lost the race is normal, so it gets no error message.
    try { act({ type: 'buzz', playerId: c.playerId, openId: m.openId }); } catch (e) { if (!(e instanceof RuleError)) throw e; }
  } else if (c.role === 'player' && (m.t === 'krDraft' || m.t === 'krSubmit')) {
    // Too late, or the seat just moved: the phone already shows what happened.
    try { act({ type: m.t, playerId: c.playerId, openId: m.openId, text: m.text }); } catch (e) { if (!(e instanceof RuleError)) throw e; }
  } else if (c.role === 'player' && m.t === 'join') {
    act({ type: 'join', playerId: c.playerId, token: c.token, name: m.name, teamId: m.teamId });
  } else if (c.role === 'host' && m.t === 'undo') undo();
  else if (c.role === 'host' && m.t === 'media' && ['play', 'pause', 'restart'].includes(m.cmd)) {
    for (const b of clients) if (b.role === 'board') send(b, { t: 'media', cmd: m.cmd });
  } else if (c.role === 'host' && m.t === 'act' && HOST_ACTIONS.includes(m.action?.type)) act(m.action);
}

wss.on('connection', (ws, req) => {
  const c = { ws, ip: req.socket.remoteAddress, role: null, playerId: null, ping: null, sentAt: 0, missed: 0 };
  clients.add(c);
  req.socket.setNoDelay(true);
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    try { onMessage(c, m); } catch (e) {
      if (!(e instanceof RuleError)) console.error(e);
      send(c, { t: 'error', message: e instanceof RuleError ? e.message : 'Something went wrong. Check the server window.' });
    }
  });
  ws.on('pong', () => { c.missed = 0; c.ping = Date.now() - c.sentAt; });
  ws.on('error', () => {});
  ws.on('close', () => { clients.delete(c); if (c.playerId && !c.silent) droppedAt.set(c.playerId, Date.now()); broadcast('host'); });
});

setInterval(() => {
  for (const c of clients) {
    if (c.missed >= 3) { c.silent = true; c.ws.terminate(); continue; }
    c.missed++;
    c.sentAt = Date.now();
    if (c.ws.readyState === 1) c.ws.ping();
    send(c, { t: 'beat', now: Date.now() });
  }
  if (['krRead', 'krAnswer'].includes(state.phase)) act({ type: 'krSeats' }); // moves the answer box off phones that left
  broadcast('host'); // refreshes connection delays
}, 2000);

// Opens each address in its own browser window, so the board can be dragged to the TV.
function openWindows(urls) {
  const run = (cmd, args) => spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
    .on('error', () => console.log('  Could not open the browser. Use the addresses above.')).unref();
  if (process.platform !== 'win32') return urls.forEach((u) => run(process.platform === 'darwin' ? 'open' : 'xdg-open', [u]));
  const key = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice';
  execFile('reg', ['query', key, '/v', 'ProgId'], { windowsHide: true }, (_, out = '') => {
    const app = /ChromeHTML/i.test(out) ? 'chrome' : /MSEdge/i.test(out) ? 'msedge' : /Firefox/i.test(out) ? 'firefox' : null;
    // With any other default browser these open as ordinary tabs.
    urls.forEach((u, i) => setTimeout(() => run('cmd', ['/c', 'start', '', ...(app ? [app, app === 'firefox' ? '-new-window' : '--new-window'] : []), u]), i * 800));
  });
}

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is the game already running in another window?` : e.message);
  process.exit(1);
});
server.listen(PORT, () => {
  const base = `http://${lanAddress()}:${PORT}`;
  console.log(`
  EVAN JEOPARDY is running

  TV board:   http://localhost:${PORT}
  Host:       ${base}/host
  Editor:     ${base}/editor
  Players:    ${base}/play

  Host PIN:   ${pin}

  Leave this window open. Ctrl+C ends the game in progress.
`);
  // The PIN goes after the #, which browsers never send over the network.
  if (process.argv.includes('--open')) openWindows([`http://localhost:${PORT}/`, `http://localhost:${PORT}/host#pin=${pin}`]);
});

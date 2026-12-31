// Runs the real server on a spare port with throwaway data, using real connections.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

const PORT = 3977, base = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jeopardy-test-'));
let proc;
const boot = () => new Promise((ok, no) => {
  proc = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, PIN: '4321' } });
  proc.stdout.on('data', (d) => String(d).includes('is running') && ok());
  proc.stderr.on('data', (d) => console.error(String(d)));
  proc.on('exit', () => no(new Error('server exited')));
});
const halt = () => new Promise((ok) => { proc.once('exit', ok); proc.kill(); });
before(boot);
after(async () => { await halt(); fs.rmSync(dir, { recursive: true, force: true }); });

async function client(hello) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  const c = { ws, view: null, token: hello.token, errors: [], denied: false, send: (m) => ws.send(JSON.stringify(m)), act: (type, a = {}) => c.send({ t: 'act', action: { type, ...a } }) };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'state') c.view = m.view;
    if (m.t === 'token') c.token = m.token;
    if (m.t === 'error') c.errors.push(m.message);
    if (m.t === 'denied') c.denied = true;
  });
  c.until = async (fn, what) => {
    for (let i = 0; i < 300; i++) { if ((c.view || c.denied) && fn(c.view)) return c; await new Promise((r) => setTimeout(r, 10)); }
    throw new Error(`timed out: ${what ?? fn} (phase ${c.view?.phase}, errors ${c.errors})`);
  };
  await new Promise((r) => ws.on('open', r));
  c.send({ t: 'hello', ...hello });
  return c.until(() => true, 'hello');
}

test('live game: PIN, join, buzz race, restart, uploads', async () => {
  const bad = await client({ role: 'host', pin: '0000' });
  assert.ok(bad.denied); bad.ws.close();

  const host = await client({ role: 'host', pin: '4321' });
  const phones = [];
  for (const [name, teamId] of [['Ann', 't1'], ['Bob', 't1'], ['Cat', 't2'], ['Dan', 't2']]) {
    const p = await client({ role: 'player' });
    p.send({ t: 'join', name, teamId });
    await p.until((v) => v.me, 'join');
    phones.push(p);
  }
  phones[0].act('setScore', { teamId: 't1', score: 9999 }); // phones cannot use host actions
  host.act('start');
  for (let i = 0; i < 6; i++) host.act('revealCategory');
  await host.until((v) => v.phase === 'board');
  assert.ok(host.view.teams.every((t) => t.score === 0));

  // The top row never holds a Daily Double.
  for (let round = 0; round < 5; round++) {
    host.act('select', { cat: round, row: 0 });
    await phones[0].until((v) => v.phase === 'reading');
    phones[0].send({ t: 'buzz', openId: null });
    host.act('open');
    await Promise.all(phones.map((p) => p.until((v) => v.phase === 'open')));
    phones.forEach((p) => p.send({ t: 'buzz', openId: p.view.clue.openId }));
    await Promise.all(phones.map((p) => p.until((v) => v.phase === 'answering')));
    assert.equal(new Set(phones.map((p) => p.view.clue.answering.playerId)).size, 1);
    assert.ok(phones.every((p) => !p.view.clue.guessed));
    host.act('right', { buzzId: host.view.clue.answering.id });
    await host.until((v) => v.phase === 'revealed');
    host.act('close');
    await host.until((v) => v.phase === 'board');
  }
  assert.equal(host.view.teams.reduce((n, t) => n + t.score, 0), 1000);

  // Kill the server mid-clue.
  host.act('select', { cat: 0, row: 1 });
  await host.until((v) => v.phase !== 'board');
  const token = phones[0].token, id = phones[0].view.me.id;
  await halt();
  await boot();
  const back = await client({ role: 'player', token });
  assert.equal(back.view.me.id, id);
  assert.equal(back.view.phase, 'lobby', 'a restart opens on the start menu');
  const host2 = await client({ role: 'host', pin: '4321' });
  assert.ok(host2.view.teams.every((t) => t.score === 0));
  assert.equal(host2.view.canUndo, false, 'the old game cannot be brought back');
  host2.act('start');
  await back.until((v) => v.phase === 'intro', 'a new game starts');

  // Uploads and private files.
  const h = { 'x-pin': '4321' };
  assert.equal((await fetch(`${base}/api/content`)).status, 401);
  assert.equal((await fetch(`${base}/api/media?name=x.html`, { method: 'PUT', headers: h, body: 'x' })).status, 415);
  const up = await (await fetch(`${base}/api/media?name=paris.mp3`, { method: 'PUT', headers: h, body: '0123456789' })).json();
  assert.ok(!up.file.includes('paris'));
  const part = await fetch(`${base}/media/${up.file}`, { headers: { Range: 'bytes=2-4' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '234');
  for (const p of ['/data/game.json', '/media/..%2fgame.json', '/..%2fserver.js', '/media/..%5cgame.json']) assert.equal((await fetch(base + p)).status, 404, p);
  const { rev, content } = await (await fetch(`${base}/api/content`, { headers: h })).json();
  content.rounds[1].categories[3].clues[2].dd = true;
  const put = () => fetch(`${base}/api/content`, { method: 'PUT', headers: h, body: JSON.stringify({ rev, content }) });
  assert.equal((await put()).status, 200);
  assert.equal((await put()).status, 409);
  assert.equal((await (await fetch(`${base}/api/content`, { headers: h })).json()).content.rounds[1].categories[3].clues[2].dd, true);
  for (const c of [host2, back]) c.ws.close();
});

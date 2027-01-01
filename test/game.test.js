import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, newState, restore, maxWager, penaltyLeft } from '../lib/game.js';
import { boardView, hostView, playerView } from '../lib/views.js';
import { CATS, mergeKrillion, sampleContent, normalize } from '../lib/content.js';

const content = sampleContent();
let seed = 1;
const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Small driver: g.do('open') etc., with g.now as the clock.
function game({ dd = [] } = {}) {
  const g = {
    s: newState(), now: 1000,
    do(type, a = {}) {
      if (['right', 'wrong', 'cancelBuzz'].includes(type)) a = { buzzId: g.s.clue?.answering?.id, ...a };
      g.s = apply(g.s, { type, ...a }, { now: g.now, rng, content });
      return g;
    },
    buzz(playerId, openId = g.s.clue?.openId) { return g.do('buzz', { playerId, openId }); },
    score: (id) => g.s.teams.find((t) => t.id === id).score,
  };
  for (const [p, t] of [['a1', 't1'], ['a2', 't1'], ['b1', 't2'], ['b2', 't2']]) g.do('join', { playerId: p, token: `secret-${p}`, name: p, teamId: t });
  g.do('start');
  for (let i = 0; i < 6; i++) g.do('revealCategory');
  g.s.dd = dd;
  g.s.control = 't1';
  return g;
}
const opened = (row = 0) => game().do('select', { cat: 0, row }).do('open');

test('early buzzes are rejected and cost nothing', () => {
  const g = game().do('select', { cat: 0, row: 0 });
  assert.throws(() => g.buzz('a1', null), /not open/);
  g.do('open').buzz('a1');
  assert.equal(g.s.clue.answering.playerId, 'a1');
});

test('only the first buzz counts and the loser keeps their guess', () => {
  const g = opened();
  const id = g.s.clue.openId;
  g.buzz('a1');
  assert.throws(() => g.buzz('b1', id), /not open/);
  g.do('wrong').buzz('b1');
  assert.equal(g.s.clue.answering.playerId, 'b1');
});

test('a stale buzz from an earlier opening is rejected', () => {
  const g = opened();
  const old = g.s.clue.openId;
  g.buzz('a1').do('wrong');
  assert.throws(() => g.buzz('b1', old), /not open/);
});

test('one guess per person, but a teammate may still buzz and lose points again', () => {
  const g = opened();
  g.buzz('a1').do('wrong');
  assert.throws(() => g.buzz('a1'), /already guessed/);
  g.buzz('a2').do('wrong');
  assert.equal(g.score('t1'), -400);
});

test('right answer scores and takes control', () => {
  const g = opened(4).buzz('b1').do('right');
  assert.equal(g.score('t2'), 1000);
  assert.equal(g.s.control, 't2');
  assert.equal(g.s.phase, 'revealed');
});

test('penalty applies just before 60s and lifts at 60s', () => {
  let g = opened(); g.now += 59_999;
  assert.equal(g.buzz('a1').do('wrong').score('t1'), -200);
  g = opened(); g.now += 60_000;
  assert.equal(g.buzz('a1').do('wrong').score('t1'), 0);
});

test('clock pauses during answers; earlier losses are not refunded', () => {
  const g = opened();
  g.now += 30_000; g.buzz('a1');
  g.now += 50_000; g.do('wrong');
  assert.equal(penaltyLeft(g.s.clue, g.now), 30_000);
  g.now += 30_000; g.buzz('b1').do('wrong');
  assert.equal(g.score('t1'), -200);
  assert.equal(g.score('t2'), 0);
});

test('penalty is decided at the buzz, not the ruling', () => {
  const g = opened(); g.now += 59_000; g.buzz('a1'); g.now += 5_000; g.do('wrong');
  assert.equal(g.score('t1'), -200);
});

test('clue ends when everyone has guessed; control stays put', () => {
  const g = opened();
  for (const p of ['b1', 'b2', 'a1', 'a2']) g.buzz(p).do('wrong');
  assert.equal(g.s.phase, 'revealed');
  assert.equal(g.s.control, 't1');
});

test('cancelled buzz gives the guess back', () => {
  const g = opened().buzz('a1').do('cancelBuzz').buzz('a1');
  assert.equal(g.s.clue.answering.playerId, 'a1');
});

test('a ruling for an older buzz is rejected', () => {
  const g = opened().buzz('a1');
  const old = g.s.clue.answering.id;
  g.do('wrong').buzz('b1');
  assert.throws(() => g.do('wrong', { buzzId: old }), /already over/);
});

test('daily double: wager limits, no buzzing, one answer, loses wager', () => {
  const g = game({ dd: ['0-0-0'] }).do('select', { cat: 0, row: 0 });
  assert.equal(g.s.phase, 'wager');
  assert.equal(maxWager(g.s), 1000);
  for (const amount of [4, 1001, 10.5, NaN, '50']) assert.throws(() => g.do('wager', { amount }), /Wager/);
  g.do('wager', { amount: 900 });
  assert.throws(() => g.buzz('b1'), /not open/);
  g.do('open').do('wrong');
  assert.equal(g.score('t1'), -900);
  assert.equal(g.s.phase, 'revealed');
});

test('daily double: a right answer wins the wager and only the picking team plays', () => {
  const g = game({ dd: ['0-0-0'] }).do('select', { cat: 0, row: 0 }).do('wager', { amount: 5 }).do('open');
  g.now += 90_000;
  assert.throws(() => g.buzz('b1', null), /not open/);
  assert.throws(() => g.do('setControl', { teamId: 't2' }), /belongs/);
  g.do('right');
  assert.equal(g.score('t1'), 5);
  assert.equal(g.s.control, 't1');
});

test('daily doubles chosen in the editor replace the random ones', () => {
  const c = structuredClone(content);
  c.rounds[0].categories[2].clues[0].dd = true;
  const chosen = normalize(c);
  const pickWith = (cat, row) => apply(game({ dd: ['0-1-1'] }).s, { type: 'select', cat, row }, { now: 0, rng, content: chosen }).phase;
  assert.equal(pickWith(2, 0), 'wager');
  assert.equal(pickWith(1, 1), 'reading');
  assert.equal(game({ dd: ['0-1-1'] }).do('select', { cat: 1, row: 1 }).s.phase, 'wager'); // none chosen: random stands
});

test('daily double max is the score when it is higher', () => {
  const g = game().do('setScore', { teamId: 't1', score: 3400 });
  assert.equal(maxWager(g.s), 3400);
});

test('undo restores score, phase and clocks but keeps new players', () => {
  const g = opened(); g.now += 10_000; g.buzz('a1'); g.now += 3_000;
  const snap = g.s; const at = g.now;
  g.do('wrong').do('join', { playerId: 'c1', token: 'x', name: 'Cee', teamId: 't2' });
  g.now += 20_000;
  g.s = restore(g.s, snap, at, g.now);
  assert.equal(g.score('t1'), 0);
  assert.equal(g.s.phase, 'answering');
  assert.equal(g.s.clue.answering.deadline - g.now, 7_000);
  assert.equal(g.s.players.length, 5);
  g.do('right');
  assert.equal(g.score('t1'), 200);
});

test('daily doubles: right count, separate categories, never top row', () => {
  for (let n = 0; n < 200; n++) {
    let s = newState();
    const ctx = { now: 0, rng, content };
    s = apply(s, { type: 'join', playerId: 'p', token: 'x', name: 'P', teamId: 't1' }, ctx);
    s = apply(s, { type: 'start' }, ctx);
    assert.equal(s.dd.length, 1);
    s = apply(apply(s, { type: 'endRound' }, ctx), { type: 'nextRound' }, ctx);
    assert.equal(s.dd.length, 2);
    assert.notEqual(s.dd[0].split('-')[1], s.dd[1].split('-')[1]);
    assert.ok(s.dd.every((k) => !k.endsWith('-0')));
  }
});

test('full game: both rounds finish, last place starts round 2', () => {
  const g = game();
  const playRound = () => {
    for (let cat = 0; cat < CATS[g.s.round]; cat++) for (let row = 0; row < 5; row++) {
      g.do('select', { cat, row });
      if (g.s.phase === 'wager') g.do('wager', { amount: 5 }).do('open').do('right');
      else g.do('open').buzz('b1').do('right');
      g.do('close');
    }
  };
  playRound();
  assert.equal(g.s.phase, 'roundEnd');
  assert.equal(g.score('t2'), 15000);
  g.do('nextRound');
  assert.equal(g.s.control, 't1');
  for (let i = 0; i <= CATS[1]; i++) g.do('revealCategory');
  playRound();
  g.do('nextRound');
  assert.equal(g.s.phase, 'krIntro', 'the Krillion follows round 2');
});

test('blank tiles cannot be picked', () => {
  const c = normalize({ rounds: [{ categories: [{ name: 'X', clues: [{}, { text: 'hi' }] }] }] });
  const g = game();
  assert.throws(() => apply(g.s, { type: 'select', cat: 0, row: 0 }, { now: 0, rng, content: c }), /not available/);
});

test('answers, tokens and daily doubles never leak early', () => {
  const g = game({ dd: ['0-0-1'] });
  const seen = (withAnswer) => {
    const phones = JSON.stringify(playerView(g.s, content, g.now, 'a1'));
    const tv = JSON.stringify(boardView(g.s, content, g.now));
    for (const v of [phones, tv]) { assert.ok(!v.includes('secret-')); assert.ok(!v.includes('"dd"')); assert.ok(!v.includes('0-0-1')); }
    assert.ok(!phones.includes('Answer for'));
    assert.equal(tv.includes('Answer for'), withAnswer);
  };
  seen(false);
  g.do('select', { cat: 0, row: 0 }); seen(false);
  g.do('open'); seen(false);
  g.buzz('a1'); seen(false);
  g.do('right'); seen(true);
  g.do('close').do('select', { cat: 0, row: 1 }); seen(false);
  assert.equal(boardView(g.s, content, g.now).clue.text, null);
});

// ---------- Krillion ----------
const krContent = normalize({ ...content, krillion: [
  { text: 'Name a place Evan has lived', answers: [{ text: 'Rochester', tier: 0, alts: 'ROC, Rochester NY' }, { text: 'Ocean City', tier: 4 }] },
  {}, // blank questions are skipped
  { text: 'Second question', answers: [] },
] });
function krillion() {
  const g = { s: game().s, now: 1000, online: undefined, do(type, a = {}) { g.s = apply(g.s, { type, ...a }, { now: g.now, rng, content: krContent, online: g.online }); return g; },
    send: (type, playerId, text, openId = g.s.kr.openId) => g.do(type, { playerId, text, openId }), score: (id) => g.s.teams.find((t) => t.id === id).score };
  g.s.round = 1; g.s.phase = 'roundEnd';
  return g;
}
const asking = () => krillion().do('krStart').do('krNext').do('krOpen');

test('krillion: follows round 2, blank questions are skipped, and the host can skip it all', () => {
  const g = krillion();
  const skipped = apply(g.s, { type: 'krSkip' }, { now: 0, rng, content });
  assert.equal(skipped.phase, 'final');
  assert.equal(apply(skipped, { type: 'krStart' }, { now: 0, rng, content }).phase, 'krIntro', 'a skip can be taken back');
  g.do('nextRound').do('krNext').do('krNext');
  assert.equal(boardView(g.s, krContent, 0).kr.text, 'Second question');
  assert.equal(g.do('krNext').s.phase, 'final');
});

test('krillion: first to join answers, once, and the last lock-in ends the question', () => {
  const g = asking();
  assert.throws(() => g.send('krSubmit', 'a2', 'x'), /Another phone/);
  assert.throws(() => g.send('krSubmit', 'a1', '  '), /Type an answer/);
  g.send('krSubmit', 'a1', 'rochestr');
  assert.throws(() => g.send('krSubmit', 'a1', 'other'), /locked/);
  assert.equal(g.s.phase, 'krAnswer');
  g.send('krSubmit', 'b1', 'Ocean City');
  assert.equal(g.s.phase, 'krJudge');
});

test('krillion: someone moved onto a team queues behind the people already on it', () => {
  const g = krillion().do('movePlayer', { playerId: 'a1', teamId: 't2' }).do('krStart').do('krNext');
  assert.deepEqual(g.s.kr.captains, { t1: 'a2', t2: 'b1' });
});

test('krillion: seat passes to a connected teammate with the draft, and stays there', () => {
  const g = asking().send('krDraft', 'a1', 'Roch');
  g.online = new Set(['a2', 'b1']);
  g.do('krSeats');
  assert.equal(playerView(g.s, krContent, 0, 'a2').kr.draft, 'Roch');
  g.online = new Set(['a1', 'a2', 'b1']);
  assert.equal(g.do('krSeats').s.kr.captains.t1, 'a2');
  g.do('removePlayer', { playerId: 'a2' });
  assert.equal(g.s.kr.captains.t1, 'a1');
});

test('krillion: time running out counts typed text; blanks score nothing', () => {
  const g = asking().send('krDraft', 'a1', 'Roch').do('krTime');
  assert.equal(g.s.kr.entries.t1.text, 'Roch');
  assert.throws(() => g.do('krReveal'), /Judge every/);
  g.do('krRule', { teamId: 't1', answer: 1 }).do('krRule', { teamId: 't1', tier: null }).do('krRule', { teamId: 't1', answer: 0 });
  g.do('krReveal');
  assert.deepEqual([g.score('t1'), g.score('t2')], [600, 0]);
  assert.deepEqual(g.s.kr.reveal.order, ['t2', 't1']);
});

test('krillion: tied answers both score, and undoing the reveal takes the points back', () => {
  const g = asking().send('krSubmit', 'a1', 'ocean city').send('krSubmit', 'b1', 'Ocean City');
  g.do('krRule', { teamId: 't1', answer: 1 }).do('krRule', { teamId: 't2', tier: 4 });
  const before = g.s;
  g.do('krReveal');
  assert.deepEqual([g.score('t1'), g.score('t2')], [3000, 3000]);
  const back = restore(g.s, before, g.now, g.now + 50);
  assert.equal(back.phase, 'krJudge');
  assert.ok(back.teams.every((t) => t.score === 0));
});

test('krillion: undoing a score edit keeps answers typed since', () => {
  const g = asking(), before = g.s;
  g.do('setScore', { teamId: 't1', score: 5 }).send('krSubmit', 'a1', 'Rochester');
  const back = restore(g.s, before, 1000, 9000);
  assert.equal(back.kr.locked.t1, 'Rochester');
  assert.equal(back.kr.deadline, g.s.kr.deadline);
  assert.equal(back.teams[0].score, 0);
});

test('krillion: suggestions reach only the host, and answers stay private until the reveal', () => {
  const g = asking().send('krSubmit', 'a1', 'Rochestr').send('krSubmit', 'b1', 'the ocean city');
  const host = hostView(g.s, krContent, 0, { pings: new Map(), canUndo: false, boards: 1 }).kr.entries;
  assert.equal(host[0].suggestions[0].text, 'Rochester');
  assert.equal(host[0].suggestions[0].exact, false);
  assert.equal(host[1].suggestions[0].exact, true);
  for (const v of [boardView(g.s, krContent, 0), playerView(g.s, krContent, 0, 'b2')]) assert.ok(!/roche|ocean/i.test(JSON.stringify(v.kr)));
});

test('krillion: opens from the start menu, with a sample if nothing is written', () => {
  const run = (s, type, c) => apply(s, { type }, { now: 0, rng, content: c });
  const lobby = newState();
  let s = run(run(lobby, 'krStart', content), 'krNext', content);
  assert.match(boardView(s, content, 0).kr.text, /^\[Sample\]/);
  assert.equal(restore(s, lobby, 0, 0).phase, 'lobby');
  s = run(run(lobby, 'krStart', krContent), 'krNext', krContent);
  assert.match(boardView(s, krContent, 0).kr.text, /Evan has lived/);
  s = run(run(krillion().s, 'nextRound', content), 'krNext', content);
  assert.match(boardView(s, content, 0).kr.text, /^\[Sample\]/, 'round 2 still leads here with nothing written');
  assert.throws(() => run(opened().s, 'krStart', krContent), /current clue/);
});

test('krillion: long lists are kept whole, and questions saved by an older version move over', () => {
  const answers = Array.from({ length: 1500 }, (_, i) => ({ text: `Answer ${i}`, tier: i % 5 }));
  const file = [{ text: 'Shipped', answers }];
  const out = mergeKrillion(file, [{ text: 'Shipped', answers: [] }, {}, { text: 'Mine', answers: [{ text: 'a', tier: 1 }] }]);
  assert.deepEqual(out.map((q) => q.text), ['Shipped', 'Mine', '']);
  const full = ['a', 'b', 'c'].map((text) => ({ text, answers: [] }));
  assert.deepEqual(mergeKrillion([...full, {}, {}], [{ text: 'draft' }, { text: 'd', answers: [{ text: 'x' }] }]).map((q) => q.text), ['a', 'b', 'c', 'd'], 'extras stay only with answers');
  assert.equal(out[0].answers.length, 1500);
  assert.equal(out[1].answers[0].tier, 1);
});

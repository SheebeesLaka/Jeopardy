// All game rules. No clocks, sockets or files: time and randomness are passed in through ctx.
//   ctx = { now: ms, rng: () => 0..1, content, online: Set of connected player ids (optional) }
import { VALUES, CATS, ROWS, TIERS, isPlayable, krPlayable, krQuestions } from './content.js';

export const PENALTY_MS = 60_000;
export const ANSWER_MS = 10_000;
export const KR_MS = 60_000;
export const MIN_WAGER = 5;
export const MAX_TEAMS = 6;
const DD_COUNT = [1, 2];
const DD_ROW_WEIGHT = [0, 1, 3, 4, 3]; // Daily Doubles favour the lower rows

export class RuleError extends Error {}
const need = (ok, msg) => { if (!ok) throw new RuleError(msg); };
const key = (r, c, i) => `${r}-${c}-${i}`;

export function newState() {
  return {
    seq: 0, // only ever goes up; used for ids of openings, buzzes and events
    teams: [{ id: 't1', name: 'Team 1', score: 0 }, { id: 't2', name: 'Team 2', score: 0 }],
    players: [],
    phase: 'lobby',
    round: 0,
    revealedCats: 0,
    used: {},
    dd: [],
    control: null,
    clue: null,
    kr: null, // the Krillion, once it starts
    event: null,
  };
}

export const team = (s, id) => s.teams.find((t) => t.id === id);
export const player = (s, id) => s.players.find((p) => p.id === id);

export function penaltyLeft(clue, now) {
  const ran = clue.runningSince == null ? 0 : now - clue.runningSince;
  return Math.max(0, clue.penaltyLeft - ran);
}

export const maxWager = (s) => Math.max(team(s, s.control)?.score ?? 0, VALUES[s.round][ROWS - 1]);

const pick = (list, rng) => list[Math.floor(rng() * list.length)];
const event = (s, type, extra = {}) => { s.event = { id: ++s.seq, type, ...extra }; };

// Daily Doubles chosen in the editor are used exactly as chosen. A round with none chosen uses the random ones.
function isDailyDouble(s, content, k) {
  const chosen = [];
  content.rounds[s.round].categories.forEach((cat, c) => cat.clues.forEach((q, i) => {
    if (q.dd && isPlayable(content, s.round, c, i)) chosen.push(key(s.round, c, i));
  }));
  return (chosen.length ? chosen : s.dd).includes(k);
}

function placeDailyDoubles(s, { rng, content }) {
  s.dd = [];
  const cats = new Set();
  while (s.dd.length < DD_COUNT[s.round]) {
    const spots = [];
    for (let c = 0; c < CATS[s.round]; c++) {
      if (cats.has(c)) continue;
      for (let i = 0; i < ROWS; i++) {
        if (isPlayable(content, s.round, c, i)) for (let w = 0; w < DD_ROW_WEIGHT[i]; w++) spots.push([c, i]);
      }
    }
    if (!spots.length) return;
    const [c, i] = pick(spots, rng);
    cats.add(c);
    s.dd.push(key(s.round, c, i));
  }
}

function startRound(s, round, ctx) {
  let any = false;
  for (let c = 0; c < CATS[round]; c++) for (let i = 0; i < ROWS; i++) any ||= isPlayable(ctx.content, round, c, i);
  need(any, `Round ${round + 1} has no clues yet. Add some in the editor.`);
  s.round = round;
  s.phase = 'intro';
  s.revealedCats = 0;
  s.clue = null;
  placeDailyDoubles(s, ctx);
  event(s, 'round');
}

function roundDone(s, content) {
  for (let c = 0; c < CATS[s.round]; c++) for (let i = 0; i < ROWS; i++) {
    if (!s.used[key(s.round, c, i)] && isPlayable(content, s.round, c, i)) return false;
  }
  return true;
}

function openBuzzers(s, now) {
  s.phase = 'open';
  s.clue.openId = ++s.seq;
  s.clue.runningSince = now;
  s.clue.answering = null;
}

function score(s, teamId, delta, type) {
  team(s, teamId).score += delta;
  event(s, type, { teamId, delta });
}

function reveal(s, result) {
  s.phase = 'revealed';
  s.clue.answering = null;
  s.clue.runningSince = null;
  s.clue.result = result;
}

function requireRuling(s, a) {
  need(s.phase === 'answering', 'Nobody is answering right now.');
  need(a.buzzId === s.clue.answering.id, 'That buzz is already over.');
}

// ---------- Krillion ----------
const krTeams = (s) => s.teams.filter((t) => s.players.some((p) => p.teamId === t.id));

function krQuestion(s, n) {
  Object.assign(s.kr, { n, openId: null, deadline: null, captains: {}, drafts: {}, locked: {}, entries: null, reveal: null });
  s.phase = 'krRead';
  event(s, 'krQuestion');
}

// One phone answers for each team: whoever joined it first. If that phone is gone, the next teammate takes over.
function krSeat(s, online) {
  const here = (p) => !online || online.has(p.id);
  const seats = {};
  for (const t of krTeams(s)) {
    const members = s.players.filter((p) => p.teamId === t.id).sort((a, b) => (a.joined ?? 0) - (b.joined ?? 0));
    const now = members.find((p) => p.id === s.kr.captains[t.id]);
    const first = members.find(here);
    seats[t.id] = (now && (here(now) || !first) ? now : first ?? members[0]).id;
  }
  s.kr.captains = seats;
}

// Closes answering. Anything typed but not locked in still counts.
function krClose(s) {
  s.kr.entries = {};
  for (const t of s.teams) {
    const text = s.kr.locked[t.id] ?? cleanName(s.kr.drafts[t.id], 80);
    if (!text && !s.kr.captains[t.id]) continue; // nobody on this team
    s.kr.entries[t.id] = { text, ruling: text ? null : { tier: null, as: null } };
  }
  s.phase = 'krJudge';
  event(s, 'krJudge');
}

function krMine(s, a) {
  const p = player(s, a.playerId);
  need(p && s.phase === 'krAnswer' && a.openId === s.kr.openId, 'Answers are closed.');
  need(s.kr.captains[p.teamId] === p.id, 'Another phone is answering for your team.');
  need(s.kr.locked[p.teamId] === undefined, 'Your answer is already locked in.');
  return p.teamId;
}

export const krPoints = (entry) => (entry.ruling?.tier == null ? 0 : TIERS[entry.ruling.tier].points);

const cleanName = (n, max = 18) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const actions = {
  // --- game flow ---
  start(s, a, ctx) {
    need(s.phase === 'lobby', 'The game has already started.');
    const ready = s.teams.filter((t) => s.players.some((p) => p.teamId === t.id));
    need(ready.length, 'At least one player has to join first.');
    s.control = pick(ready, ctx.rng).id;
    startRound(s, 0, ctx);
  },
  revealCategory(s) {
    need(s.phase === 'intro', 'Categories are already revealed.');
    if (s.revealedCats < CATS[s.round]) { s.revealedCats++; event(s, 'category'); } else s.phase = 'board';
  },
  select(s, a, { content }) {
    need(s.phase === 'board', 'Finish the current clue first.');
    const { cat, row } = a;
    need(Number.isInteger(cat) && Number.isInteger(row) && cat >= 0 && cat < CATS[s.round] && row >= 0 && row < ROWS, 'No such clue.');
    const k = key(s.round, cat, row);
    need(!s.used[k] && isPlayable(content, s.round, cat, row), 'That clue is not available.');
    const isDD = isDailyDouble(s, content, k);
    need(team(s, s.control), 'Choose which team is picking first.');
    s.used[k] = true;
    s.clue = {
      cat, row, value: VALUES[s.round][row], isDD, wager: null, openId: null,
      guessed: [], penaltyLeft: PENALTY_MS, runningSince: null, answering: null, result: null,
    };
    s.phase = isDD ? 'wager' : 'reading';
    event(s, isDD ? 'dailydouble' : 'clue');
  },
  wager(s, a) {
    need(s.phase === 'wager', 'There is no wager to set.');
    const max = maxWager(s);
    need(Number.isInteger(a.amount) && a.amount >= MIN_WAGER && a.amount <= max, `Wager must be a whole number from $${MIN_WAGER} to $${max}.`);
    s.clue.wager = a.amount;
    s.phase = 'reading';
    event(s, 'clue');
  },
  // Opens the buzzers, or starts the answer timer on a Daily Double.
  open(s, a, { now }) {
    need(s.phase === 'reading', 'Buzzers can only open while a clue is being read.');
    if (s.clue.isDD) {
      s.phase = 'answering';
      s.clue.answering = { id: ++s.seq, playerId: null, teamId: s.control, penalty: true, deadline: now + ANSWER_MS };
    } else openBuzzers(s, now);
  },
  right(s, a) {
    requireRuling(s, a);
    const { teamId, playerId } = s.clue.answering;
    score(s, teamId, s.clue.wager ?? s.clue.value, 'right');
    s.control = teamId;
    reveal(s, { correct: true, teamId, playerId });
  },
  wrong(s, a, { now }) {
    requireRuling(s, a);
    const { teamId, playerId, penalty } = s.clue.answering;
    score(s, teamId, penalty ? -(s.clue.wager ?? s.clue.value) : 0, 'wrong');
    if (s.clue.isDD) return reveal(s, { correct: false, teamId, playerId });
    s.clue.guessed.push(playerId);
    if (s.players.every((p) => s.clue.guessed.includes(p.id))) reveal(s, null);
    else openBuzzers(s, now);
  },
  cancelBuzz(s, a, { now }) {
    requireRuling(s, a);
    if (s.clue.isDD) { s.phase = 'reading'; s.clue.answering = null; } else openBuzzers(s, now);
  },
  reveal(s) {
    need(['reading', 'open'].includes(s.phase), s.phase === 'answering' ? 'Rule right or wrong first.' : 'There is no answer to reveal.');
    reveal(s, null);
    event(s, 'reveal');
  },
  close(s, a, { content }) {
    need(['wager', 'reading', 'open', 'revealed'].includes(s.phase), s.phase === 'answering' ? 'Rule right or wrong first.' : 'No clue is open.');
    s.clue = null;
    s.phase = roundDone(s, content) ? 'roundEnd' : 'board';
  },
  endRound(s) {
    need(['intro', 'board'].includes(s.phase), 'Finish the current clue first.');
    s.phase = 'roundEnd';
  },
  nextRound(s, a, ctx) {
    need(s.phase === 'roundEnd', 'The round is not over yet.');
    if (s.round === 1) return actions.krStart(s, a, ctx); // the Krillion takes the place of Final Jeopardy
    const inPlay = s.teams.filter((t) => s.players.some((p) => p.teamId === t.id));
    const pool = inPlay.length ? inPlay : s.teams;
    const low = Math.min(...pool.map((t) => t.score));
    s.control = pick(pool.filter((t) => t.score === low), ctx.rng).id;
    startRound(s, 1, ctx);
  },

  // --- Krillion ---
  krStart(s, a, { content }) {
    need(['lobby', 'intro', 'board', 'roundEnd'].includes(s.phase) || (s.phase === 'final' && !s.kr), 'Finish the current clue first.');
    let order = krPlayable(content);
    if (!order.length) order = [0]; // krQuestions() supplies a sample
    s.kr = { order, n: -1 };
    s.phase = 'krIntro';
    event(s, 'krIntro');
  },
  krSkip(s) { // straight to the final scores
    need(s.phase === 'roundEnd' && s.round === 1, 'Round 2 is not over yet.');
    s.phase = 'final';
    event(s, 'final');
  },
  krNext(s) { // first question, next question, skip this question, or finish
    need(['krIntro', 'krRead', 'krReveal'].includes(s.phase), 'Finish this question first.');
    if (s.kr.n + 1 < s.kr.order.length) krQuestion(s, s.kr.n + 1);
    else { s.phase = 'final'; event(s, 'final'); }
  },
  krOpen(s, a, { now }) {
    need(s.phase === 'krRead', 'The timer can only start while a question is being read.');
    s.phase = 'krAnswer';
    s.kr.openId = ++s.seq;
    s.kr.deadline = now + KR_MS;
    event(s, 'clue');
  },
  krTime(s, a) {
    need(s.phase === 'krAnswer' && (a.openId ?? s.kr.openId) === s.kr.openId, 'Nobody is answering right now.');
    krClose(s);
  },
  // Rules one team's answer: { answer: index of a listed answer }, or { tier: 0-4 }, or { tier: null } to reject it.
  krRule(s, a, { content }) {
    need(s.phase === 'krJudge', 'There is nothing to judge.');
    const entry = Object.hasOwn(s.kr.entries, a.teamId) && s.kr.entries[a.teamId];
    need(entry, 'That team has no answer.');
    if (a.answer !== undefined) {
      const listed = krQuestions(content)[s.kr.order[s.kr.n]].answers[a.answer];
      need(listed, 'That listed answer is gone.');
      entry.ruling = { tier: listed.tier, as: listed.text };
    } else {
      need(a.tier === null || (Number.isInteger(a.tier) && TIERS[a.tier]), 'No such tier.');
      entry.ruling = { tier: a.tier, as: null };
    }
  },
  krReveal(s, a, { now }) {
    need(s.phase === 'krJudge', 'There is nothing to reveal.');
    const ids = s.teams.map((t) => t.id).filter((id) => s.kr.entries[id]);
    need(ids.every((id) => s.kr.entries[id].ruling), 'Judge every answer first.');
    for (const id of ids) team(s, id).score += krPoints(s.kr.entries[id]);
    s.kr.reveal = { at: now, order: ids.sort((x, y) => krPoints(s.kr.entries[x]) - krPoints(s.kr.entries[y])) };
    s.phase = 'krReveal';
    event(s, 'krReveal');
  },
  krSeats() {}, // the seat check in apply() does the work

  setControl(s, a) {
    need(team(s, a.teamId), 'No such team.');
    need(!s.clue?.isDD, 'The Daily Double belongs to the team that picked it.');
    s.control = a.teamId;
  },
  setScore(s, a) {
    need(team(s, a.teamId), 'No such team.');
    need(Number.isInteger(a.score) && Math.abs(a.score) < 1e7, 'Score must be a whole number.');
    team(s, a.teamId).score = a.score;
  },

  // --- teams and players ---
  addTeam(s) {
    need(s.teams.length < MAX_TEAMS, `The limit is ${MAX_TEAMS} teams.`);
    let n = 1;
    while (s.teams.some((t) => t.id === `t${n}` || t.name === `Team ${n}`)) n++;
    s.teams.push({ id: `t${n}`, name: `Team ${n}`, score: 0 });
  },
  renameTeam(s, a) {
    const name = cleanName(a.name);
    need(team(s, a.teamId) && name, 'Enter a team name.');
    team(s, a.teamId).name = name;
  },
  removeTeam(s, a) {
    need(['lobby', 'board', 'intro', 'roundEnd'].includes(s.phase), 'Finish the current clue first.');
    need(team(s, a.teamId), 'No such team.');
    need(s.teams.length > 1, 'You need at least one team.');
    need(!s.players.some((p) => p.teamId === a.teamId), 'Move or remove its players first.');
    s.teams = s.teams.filter((t) => t.id !== a.teamId);
    if (s.control === a.teamId) s.control = s.teams[0].id;
  },
  movePlayer(s, a) {
    need(player(s, a.playerId) && team(s, a.teamId), 'No such player or team.');
    need(s.clue?.answering?.playerId !== a.playerId, 'That player is answering.');
    const p = player(s, a.playerId);
    if (p.teamId !== a.teamId) Object.assign(p, { teamId: a.teamId, joined: ++s.seq });
  },
  removePlayer(s, a) {
    need(s.clue?.answering?.playerId !== a.playerId, 'That player is answering.');
    s.players = s.players.filter((p) => p.id !== a.playerId);
  },
  newGame(s) {
    const fresh = newState();
    Object.assign(s, fresh, {
      seq: s.seq + 1,
      players: s.players,
      teams: s.teams.map((t) => ({ ...t, score: 0 })),
    });
  },

  // --- from phones ---
  join(s, a) {
    const name = cleanName(a.name, 14);
    need(name, 'Enter your name.');
    need(team(s, a.teamId), 'Pick a team.');
    need(!s.players.some((p) => p.id !== a.playerId && p.name.toLowerCase() === name.toLowerCase()), 'Someone already has that name.');
    const me = player(s, a.playerId);
    if (me) {
      need(s.phase === 'lobby', 'Ask the host to move you.');
      if (me.teamId !== a.teamId) me.joined = ++s.seq;
      Object.assign(me, { name, teamId: a.teamId });
    } else {
      need(s.players.length < 40, 'The game is full.');
      s.players.push({ id: a.playerId, token: a.token, name, teamId: a.teamId, joined: ++s.seq });
    }
  },
  // Buzzes are handled strictly in arrival order, so the first valid one always wins.
  buzz(s, a, { now }) {
    const p = player(s, a.playerId);
    need(p, 'Join first.');
    need(s.phase === 'open' && a.openId === s.clue.openId, 'Buzzers are not open.');
    need(!s.clue.guessed.includes(p.id), 'You already guessed.');
    const left = penaltyLeft(s.clue, now);
    s.clue.penaltyLeft = left; // the clock pauses while someone answers
    s.clue.runningSince = null;
    s.phase = 'answering';
    s.clue.answering = { id: ++s.seq, playerId: p.id, teamId: p.teamId, penalty: left > 0, deadline: now + ANSWER_MS };
    event(s, 'buzz', { teamId: p.teamId });
  },
  krDraft(s, a) {
    s.kr.drafts[krMine(s, a)] = String(a.text ?? '').slice(0, 80);
  },
  krSubmit(s, a) {
    const teamId = krMine(s, a), text = cleanName(a.text, 80);
    need(text, 'Type an answer first.');
    s.kr.locked[teamId] = text;
    event(s, 'krLock', { teamId });
  },
};

export const PLAYER_ACTIONS = ['join', 'buzz', 'krDraft', 'krSubmit'];
export const HOST_ACTIONS = Object.keys(actions).filter((a) => !PLAYER_ACTIONS.includes(a));
export const UNDOABLE = ['start', 'revealCategory', 'select', 'wager', 'open', 'right', 'wrong', 'cancelBuzz', 'reveal', 'close', 'endRound', 'nextRound', 'setControl', 'setScore', 'krStart', 'krSkip', 'krNext', 'krOpen', 'krRule', 'krReveal'];

// Returns a new state; the old one is untouched. Throws RuleError if the move is not allowed.
export function apply(state, action, ctx) {
  need(Object.hasOwn(actions, action.type), 'Unknown action.');
  const s = structuredClone(state);
  actions[action.type](s, action, ctx);
  if (action.type !== 'krDraft' && ['krRead', 'krAnswer'].includes(s.phase)) {
    krSeat(s, ctx.online);
    const playing = krTeams(s);
    if (s.phase === 'krAnswer' && playing.length && playing.every((t) => s.kr.locked[t.id] !== undefined)) krClose(s);
  }
  return s;
}

// Moves running clocks forward by ms, for time that should not count (undo).
export function shiftClocks(s, ms) {
  if (s.clue?.runningSince != null) s.clue.runningSince += ms;
  if (s.clue?.answering) s.clue.answering.deadline += ms;
  if (s.phase === 'krAnswer') s.kr.deadline += ms;
}

// Undo rewinds the game but keeps current names, teams and players.
export function restore(current, snapshot, at, now) {
  const s = structuredClone(snapshot);
  shiftClocks(s, now - at);
  const oldScore = Object.fromEntries(s.teams.map((t) => [t.id, t.score]));
  s.teams = current.teams.map((t) => ({ ...t, score: oldScore[t.id] ?? t.score }));
  s.players = structuredClone(current.players);
  s.seq = current.seq + 1;
  if (s.control && !team(s, s.control)) s.control = s.teams[0].id;
  // Undoing something else while teams are typing must not throw away their answers or give them more time.
  if (s.phase === 'krAnswer' && current.phase === 'krAnswer') s.kr = structuredClone(current.kr);
  if (s.phase === 'open') s.clue.openId = ++s.seq;
  if (s.clue?.answering) {
    s.clue.answering.id = ++s.seq;
    const { playerId, teamId } = s.clue.answering;
    if ((playerId && !player(s, playerId)) || !team(s, teamId)) {
      s.clue.answering = null;
      if (s.clue.isDD) s.phase = 'reading'; else openBuzzers(s, now);
    }
  }
  s.event = { id: ++s.seq, type: 'undo' };
  return s;
}

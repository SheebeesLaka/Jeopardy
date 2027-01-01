// What each screen is allowed to see. Answers, tokens and Daily Double spots must never leak from here.
import { VALUES, CATS, ROWS, TIERS, clueAt, isPlayable, krPlayable, krQuestions } from './content.js';
import { suggest } from './match.js';
import { team, player, penaltyLeft, maxWager, krPoints, MIN_WAGER } from './game.js';

function answering(s) {
  const a = s.clue?.answering;
  if (!a) return null;
  return {
    id: a.id, deadline: a.deadline, penalty: a.penalty, teamId: a.teamId, playerId: a.playerId,
    player: a.playerId ? player(s, a.playerId)?.name ?? '' : null,
    team: team(s, a.teamId)?.name ?? '',
  };
}

function clocks(s, now) {
  if (!s.clue || s.clue.isDD) return null;
  return { left: penaltyLeft(s.clue, now), running: s.clue.runningSince != null, at: now };
}

const publicTeams = (s) => s.teams.map(({ id, name, score }) => ({
  id, name, score, players: s.players.filter((p) => p.teamId === id).map((p) => p.name),
}));

const grid = (s, content) => Array.from({ length: CATS[s.round] }, (_, c) => Array.from({ length: ROWS }, (_, i) =>
  !s.used[`${s.round}-${c}-${i}`] && isPlayable(content, s.round, c, i)));

// Submarines go down one after another. Every screen uses these times, so phones never spoil the TV.
const DIVE = { lead: 600, step: 3400, dive: 2400 };

function krBase(s, content) {
  if (!s.phase.startsWith('kr')) return null;
  const { n, order, deadline } = s.kr;
  return { n: n + 1, total: order.length, tiers: TIERS, text: n < 0 ? null : krQuestions(content)[order[n]].text, deadline: s.phase === 'krAnswer' ? deadline : null };
}

const krResult = (s, teamId) => {
  const e = s.kr.entries[teamId], i = s.kr.reveal.order.indexOf(teamId);
  return { teamId, text: e.text, as: e.ruling.as, tier: e.ruling.tier, points: krPoints(e), diveAt: s.kr.reveal.at + DIVE.lead + i * DIVE.step, landAt: s.kr.reveal.at + DIVE.lead + i * DIVE.step + DIVE.dive };
};

function krBoard(s, content) {
  const v = krBase(s, content);
  if (!v) return null;
  v.locked = s.phase === 'krAnswer' ? Object.keys(s.kr.locked) : [];
  v.results = s.phase === 'krReveal' ? s.kr.reveal.order.filter((id) => team(s, id)).map((id) => krResult(s, id)) : null;
  return v;
}

function krPlayer(s, content, me) {
  const v = krBase(s, content);
  if (!v || !me) return v;
  const captain = player(s, s.kr.captains?.[me.teamId]);
  Object.assign(v, {
    openId: s.kr.openId ?? null, captain: captain?.name ?? null, mine: captain?.id === me.id,
    locked: s.phase === 'krAnswer' ? s.kr.locked[me.teamId] ?? null : null,
    draft: s.phase === 'krAnswer' && captain?.id === me.id ? s.kr.drafts[me.teamId] ?? '' : null,
    result: s.phase === 'krReveal' && s.kr.entries[me.teamId] ? krResult(s, me.teamId) : null,
  });
  return v;
}

function krHost(s, content) {
  const v = krBoard(s, content);
  if (!v || v.n < 1) return v;
  const { answers } = krQuestions(content)[s.kr.order[s.kr.n]];
  v.answers = answers.filter((a) => a.text.trim()).map(({ text, tier }) => ({ text, tier }));
  v.captains = Object.fromEntries(Object.entries(s.kr.captains).map(([t, p]) => [t, player(s, p)?.name ?? '']));
  if (s.phase === 'krJudge') {
    v.entries = s.teams.filter((t) => s.kr.entries[t.id]).map((t) => {
      const e = s.kr.entries[t.id];
      return { teamId: t.id, team: t.name, text: e.text, ruling: e.ruling, suggestions: e.text ? suggest(e.text, answers) : [] };
    });
  }
  return v;
}

export function boardView(s, content, now) {
  const v = {
    phase: s.phase, round: s.round, values: VALUES[s.round], teams: publicTeams(s), control: s.control, event: s.event,
    categories: content.rounds[s.round].categories.map((c, i) =>
      (s.phase !== 'lobby' && (s.phase !== 'intro' || i < s.revealedCats) ? c.name : null)),
    grid: grid(s, content), clue: null, kr: krBoard(s, content),
  };
  if (s.clue) {
    const q = clueAt(content, s.round, s.clue.cat, s.clue.row);
    const { cat, row, value, isDD, wager, result } = s.clue;
    const shown = s.phase !== 'wager';
    v.clue = {
      cat, row, value, isDD, wager, result,
      text: shown ? q.text : null,
      media: shown ? q.media : null,
      answer: s.phase === 'revealed' ? q.answer : null,
      answering: answering(s), clock: clocks(s, now),
    };
  }
  return v;
}

export function playerView(s, content, now, playerId) {
  const me = playerId && player(s, playerId);
  const v = { phase: s.phase, round: s.round, teams: publicTeams(s), control: s.control, me: null, clue: null, kr: krPlayer(s, content, me) };
  if (me) v.me = { id: me.id, name: me.name, teamId: me.teamId };
  if (s.clue) {
    v.clue = {
      category: content.rounds[s.round].categories[s.clue.cat].name,
      value: s.clue.wager ?? s.clue.value, isDD: s.clue.isDD, openId: s.phase === 'open' ? s.clue.openId : null,
      guessed: !!me && s.clue.guessed.includes(me.id),
      answering: answering(s), clock: clocks(s, now), result: s.clue.result,
    };
  }
  return v;
}

export function hostView(s, content, now, { pings, canUndo, boards }) {
  const v = boardView(s, content, now);
  v.categories = content.rounds[s.round].categories.map((c) => c.name);
  v.revealedCats = s.revealedCats;
  v.kr = krHost(s, content);
  v.krCount = krPlayable(content).length;
  v.krPlayed = !!s.kr;
  v.canUndo = canUndo;
  v.boards = boards;
  v.players = s.players.map(({ id, name, teamId }) => ({
    id, name, teamId, ping: pings.get(id) ?? null, guessed: !!s.clue?.guessed.includes(id),
  }));
  if (s.clue) {
    const q = clueAt(content, s.round, s.clue.cat, s.clue.row);
    Object.assign(v.clue, { text: q.text, answer: q.answer, media: q.media });
    if (s.phase === 'wager') v.wagerLimits = { min: MIN_WAGER, max: maxWager(s) };
  }
  return v;
}

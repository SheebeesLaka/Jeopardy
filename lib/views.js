// What each screen is allowed to see. Answers, tokens and Daily Double spots must never leak from here.
import { VALUES, CATS, ROWS, clueAt, isPlayable } from './content.js';
import { team, player, penaltyLeft, maxWager, MIN_WAGER } from './game.js';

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

const grid = (s, content) => Array.from({ length: CATS }, (_, c) => Array.from({ length: ROWS }, (_, i) =>
  !s.used[`${s.round}-${c}-${i}`] && isPlayable(content, s.round, c, i)));

export function boardView(s, content, now) {
  const v = {
    phase: s.phase, round: s.round, values: VALUES[s.round], teams: publicTeams(s), control: s.control, event: s.event,
    categories: content.rounds[s.round].categories.map((c, i) =>
      (s.phase !== 'lobby' && (s.phase !== 'intro' || i < s.revealedCats) ? c.name : null)),
    grid: grid(s, content), clue: null,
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
  const v = { phase: s.phase, round: s.round, teams: publicTeams(s), control: s.control, me: null, clue: null };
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

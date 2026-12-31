// The Krillion on the TV: intro, question, weighing, and submarines diving to the depth their answer earned.
import { $, el, money } from './shared.js';
import { sounds } from './sounds.js';

const SUB = '<svg viewBox="0 0 150 80" aria-hidden="true"><path d="M64 8h26v5H78v13h-9V13h-5z" fill="#fff"/><path d="M52 24h40l6 16H46z" fill="#b87a1f"/><ellipse cx="72" cy="50" rx="58" ry="24" fill="#e5a84b"/><path d="M126 50l20-19v38z" fill="#b87a1f"/><g fill="#060c5e" stroke="#fff" stroke-width="4"><circle cx="42" cy="49" r="8"/><circle cx="70" cy="49" r="8"/><circle cx="98" cy="49" r="8"/></g></svg>';
const LANE = 130, SURFACE = 206; // px on the 1080p stage: lane height, and where the first tier starts
let key = null, lastTick = null, played = new Set();

const sub = () => { const n = el('div', { class: 'sub' }); n.innerHTML = SUB; return n; };
const nameOf = (view, id) => view.teams.find((t) => t.id === id)?.name ?? '';

function tierRail(tiers) {
  return tiers.map((t, i) => el('div', { class: 'lane', style: `top:${SURFACE + i * LANE}px;--i:${i}` }, el('b', {}, t.name), el('span', {}, money(t.points))));
}

function dives(view) {
  return view.teams.filter((t) => view.kr.results.some((r) => r.teamId === t.id)).map((t, col, all) => {
    const r = view.kr.results.find((x) => x.teamId === t.id);
    const width = Math.min(460, 1400 / all.length);
    const n = el('div', { class: `dive ${all.length > 4 ? 'slim' : ''}`, style: `width:${width}px;left:${470 + (1400 - width * all.length) / 2 + col * width}px` },
      sub(), el('div', { class: 'tag' }, el('i', {}, t.name)));
    n.dataset.team = t.id;
    n.style.top = '80px';
    n.dataset.depth = r.tier == null ? 80 : SURFACE + r.tier * LANE + 4;
    return n;
  });
}

export function renderKrillion(view, fit, force) {
  const box = $('#krillion'), { kr, phase } = view;
  box.hidden = !kr;
  if (!kr) { key = null; return; }
  const next = JSON.stringify([phase, kr.n, kr.text, kr.results]);
  if (next === key && !force) return;
  key = next; lastTick = null; played = new Set();
  box.className = phase;
  const head = el('div', { class: 'krHead' }, el('span', {}, 'The Evan Krillion'), el('b', {}, `Question ${kr.n} of ${kr.total}`));
  if (phase === 'krIntro') {
    box.replaceChildren(el('div', { class: 'krTitle' }, el('small', {}, 'The Evan'), 'Krillion', el('p', {}, `${kr.total} question${kr.total === 1 ? '' : 's'}. 60 seconds each. One answer per team. The rarer it is, the deeper you go.`)),
      el('div', { class: 'krTiers' }, kr.tiers.map((t) => el('div', {}, el('span', {}, t.name), el('b', {}, money(t.points))))));
  } else if (phase === 'krReveal') {
    const q = el('div', { class: 'krQ small' }, el('span', {}, kr.text));
    box.replaceChildren(q, ...tierRail(kr.tiers), ...dives(view));
    fit(q, 40, 20);
  } else {
    const q = el('div', { class: 'krQ' }, el('span', {}, kr.text));
    box.replaceChildren(head, q, el('div', { class: 'krFoot' },
      phase === 'krAnswer' ? el('div', { id: 'krClock' }) : phase === 'krJudge' ? el('div', { class: 'weigh' }, sub(), 'Weighing the answers') : 'Get your phones ready'));
    fit(q, 92, 24);
  }
}

// Points still under water are held back from the score strip until that submarine lands.
export const pending = (view, teamId, now) => {
  const r = view.kr?.results?.find((x) => x.teamId === teamId);
  return r && now < r.landAt ? r.points : 0;
};

// Runs every 100 ms. Returns the teams whose submarine has just landed.
export function tickKrillion(view, now, calm) {
  const { kr, phase } = view, landed = [];
  if (phase === 'krAnswer') {
    const s = Math.max(0, Math.ceil((kr.deadline - now) / 1000));
    $('#krClock').textContent = s;
    $('#krClock').classList.toggle('low', s <= 10);
    if (s !== lastTick) { if (lastTick !== null && s <= 5 && s > 0) sounds.tick(); lastTick = s; }
  }
  if (phase !== 'krReveal') return landed;
  for (const r of kr.results) {
    const n = [...document.querySelectorAll('.dive')].find((d) => d.dataset.team === r.teamId);
    if (!n) continue;
    if (now >= r.diveAt && !n.dataset.dove) {
      n.dataset.dove = 1;
      const left = r.landAt - now;
      n.style.transition = calm || left <= 0 ? 'none' : `top ${left}ms cubic-bezier(.45,.05,.3,1)`;
      n.style.top = `${n.dataset.depth}px`;
      $('.tag', n).append(el('b', {}, r.text || '(no answer)'));
      if (left > 0) sounds.dive(left / 1000);
    }
    if (now >= r.landAt && !played.has(r.teamId)) {
      played.add(r.teamId);
      n.classList.add(r.tier == null ? 'echoless' : 'landed');
      $('.tag', n).append(el('em', {}, r.tier == null ? 'No echo, $0' : `+${money(r.points)}`));
      const fresh = now - r.landAt < 1000;
      if (fresh) r.tier == null ? sounds.noecho() : sounds.sonar(r.tier);
      landed.push({ ...r, fresh });
    }
  }
  return landed;
}

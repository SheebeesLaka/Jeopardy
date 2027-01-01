import { $, el, money, connect, clockLeft } from './shared.js';
import { sounds, unlock } from './sounds.js';
import { renderKrillion, tickKrillion, pending } from './krillion.js';

let view = null, shownEvent = null, clueKey = null, gridKey = null, timers = [], timeUpFor = null, wasFree = null, stageKey = '';
const shownScores = new Map();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- stage ----------
function fitStage() {
  const k = Math.min(innerWidth / 1920, innerHeight / 1080);
  $('#stage').style.transform = `scale(${k}) translate(-50%, -50%)`;
}
addEventListener('resize', fitStage);
fitStage();
$('#start').onclick = () => {
  unlock();
  document.documentElement.requestFullscreen?.().catch(() => {});
  navigator.wakeLock?.request('screen').catch(() => {});
  $('#start').hidden = true;
  document.body.className = '';
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); });

// Shrinks text until it fits its box.
function fit(box, max, min) {
  const inner = box.firstElementChild ?? box;
  let size = max;
  const css = getComputedStyle(box);
  const w = box.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const h = box.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
  const over = () => inner.scrollHeight > h || inner.scrollWidth > w;
  box.style.fontSize = `${size}px`;
  while (size > min && over()) box.style.fontSize = `${size -= 2}px`;
}

const net = connect(() => ({ role: 'board' }), {
  onStatus: (ok) => { $('#offline').hidden = ok; },
  onMessage: (m) => { if (m.t === 'media') control(m.cmd); },
  onState: (v) => {
    const first = !view, prev = view;
    view = v;
    const fresh = !first && v.event && v.event.id !== shownEvent;
    shownEvent = v.event?.id ?? null;
    render(fresh ? v.event : null, prev);
  },
});

// ---------- rendering ----------
function render(ev, prev) {
  const { phase } = view;
  $('#lobby').hidden = phase !== 'lobby';
  $('#standings').hidden = !['roundEnd', 'final'].includes(phase);
  for (const img of document.querySelectorAll('.qr')) {
    if (img.dataset.url !== view.playUrl) { img.dataset.url = view.playUrl; img.src = `/qr.svg?${encodeURIComponent(view.playUrl)}`; }
  }
  $('#lobby small').textContent = view.playUrl.replace('http://', '');
  if (!$('#standings').hidden) renderStandings();
  renderGrid(ev, prev);
  renderClue(ev, prev);
  renderKrillion(view, fit, prev === view);
  renderStrip(ev);
  if (ev) (ev.type === 'round' ? sounds.fill : ev.type === 'reveal' || ev.type === 'undo' ? null : sounds[ev.type])?.();
  tick();
}

function renderStandings() {
  const rows = [...view.teams].sort((a, b) => b.score - a.score);
  $('#standings').replaceChildren(el('h1', {}, view.phase === 'final' ? 'Final scores' : `End of round ${view.round + 1}`),
    ...rows.map((t) => el('div', {}, el('span', {}, t.name), el('span', {}, money(t.score)))),
    ...(view.phase === 'roundEnd' && view.round === 1 ? [el('h2', {}, 'Next: The Evan Krillion')] : []));
}

function renderGrid(ev, prev) {
  const key = `${view.round}|${view.phase === 'lobby'}`;
  const box = $('#grid');
  if (key !== gridKey || ev?.type === 'round') {
    gridKey = key;
    timers.forEach(clearTimeout); timers = [];
    box.style.setProperty('--cats', view.categories.length);
    box.replaceChildren(...view.categories.map(() => el('div', { class: 'cat' }, el('span'))));
    for (let i = 0; i < 5; i++) for (let c = 0; c < view.categories.length; c++) box.append(el('div', { class: 'tile' }, el('span')));
    if (ev?.type === 'round' && !calm) { // values pop on in random order
      const tiles = [...box.querySelectorAll('.tile')];
      tiles.forEach((t) => t.classList.add('hide'));
      tiles.map((t) => [Math.random(), t]).sort((a, b) => a[0] - b[0]).forEach(([, t], n) => timers.push(setTimeout(() => t.classList.remove('hide'), n * 60)));
    }
  }
  view.categories.forEach((name, c) => {
    const cat = box.children[c], text = name ?? 'Evan Jeopardy!';
    if (cat.dataset.text === text) return;
    cat.dataset.text = text;
    cat.classList.toggle('logo', name === null);
    cat.firstChild.textContent = text;
    fit(cat, 48, 18);
    if (ev?.type === 'category' && prev?.categories[c] === null && name !== null) { cat.classList.remove('flip'); void cat.offsetWidth; cat.classList.add('flip'); }
  });
  const cols = view.categories.length;
  for (let c = 0; c < cols; c++) for (let i = 0; i < 5; i++) {
    box.children[cols + i * cols + c].firstChild.textContent = view.grid[c][i] ? `$${view.values[i]}` : '';
  }
}

function expandFrom(node, c) {
  if (calm) return;
  const t = $('#grid').children[view.categories.length * (1 + c.row) + c.cat];
  const x = t.offsetLeft + 12, y = t.offsetTop + 12;
  node.animate([
    { transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${t.offsetWidth / 1920}, ${t.offsetHeight / 868})` },
    { transformOrigin: '0 0', transform: 'none' },
  ], { duration: 520, easing: 'cubic-bezier(.3,.1,.2,1)' });
}

function renderClue(ev) {
  const c = view.clue, box = $('#clue'), dd = $('#dd');
  const wagering = view.phase === 'wager';
  dd.hidden = !wagering;
  box.hidden = !c || wagering;
  if (wagering) {
    $('#dd p').textContent = `${view.teams.find((t) => t.id === view.control)?.name ?? ''}, make your wager`;
    if (ev?.type === 'dailydouble' && !calm) {
      dd.animate([{ transform: 'scale(.05) rotate(-720deg)' }, { transform: 'none' }], { duration: 1150, easing: 'cubic-bezier(.2,.7,.2,1)' });
    }
  }
  if (box.hidden) { clueKey = null; stageKey = ''; showMedia(null); wasFree = null; return; }

  const id = JSON.stringify([view.round, c.cat, c.row, c.text, c.media]);
  const changed = id !== clueKey;
  if (changed) {
    clueKey = id; wasFree = null;
    $('#text').firstElementChild.textContent = c.text;
    $('#text').hidden = !c.text;
    showMedia(c.media);
    if (ev?.type === 'clue') expandFrom(box, c);
  }
  $('#clueCat').textContent = view.categories[c.cat];
  $('#clueVal').textContent = c.wager ? `Daily Double ${money(c.wager)}` : money(c.value);
  $('#answer').hidden = !c.answer;
  $('#answer').textContent = c.answer ?? '';
  $('#foot').hidden = view.phase === 'revealed';
  $('#lights').hidden = view.phase !== 'open';
  const layout = `${id}|${c.answer}`;
  if (layout !== stageKey) {
    stageKey = layout;
    if (c.answer) { // give the answer up to about two lines, then the clue gets the rest
      let size = 76;
      do $('#answer').style.fontSize = `${size -= 2}px`; while (size > 28 && $('#answer').offsetHeight > 190);
    }
    if (c.text) fit($('#text'), c.media ? 54 : 84, 20);
  }

  const a = c.answering;
  $('#ring').hidden = !a;
  if (a) {
    $('#who').textContent = a.player ? `${a.player} - ${a.team}` : a.team;
    if (!$('#lamps').children.length) $('#lamps').append(...Array.from({ length: 9 }, () => el('i')));
    if (view.phase === 'answering') control('pause'); // so the clip does not play over the answer
  }
  if (view.phase === 'revealed') control('pause');
}

function renderStrip(ev) {
  const now = net.now();
  const live = view.clue?.answering?.teamId;
  $('#strip').replaceChildren(...view.teams.map((team) => {
    const t = { ...team, score: team.score - pending(view, team.id, now) };
    const locked = view.kr?.locked.includes(t.id);
    const s = el('div', { class: 's' });
    const changed = ev?.teamId === t.id && ev.delta;
    const pod = el('div', { class: `pod ${t.id === view.control && !view.kr && !['lobby', 'final', 'roundEnd'].includes(view.phase) ? 'pick' : ''} ${t.id === live || locked ? 'in' : ''} ${changed ? (ev.delta > 0 ? 'good' : 'badly') : ''}` },
      s, el('div', { class: 'n' }, el('b', {}, t.name), el('small', {}, locked ? 'Answer locked in' : t.players.join(', ') || (view.phase === 'lobby' ? 'Waiting for players' : ''))));
    const put = (n) => { s.textContent = money(n); s.classList.toggle('neg', n < 0); };
    const from = shownScores.get(t.id) ?? t.score;
    shownScores.set(t.id, t.score);
    if (from === t.score || calm) put(t.score);
    else {
      const began = performance.now();
      const step = (now) => {
        if (!s.isConnected) return;
        const k = Math.min(1, Math.max(0, now - began) / 700);
        put(Math.round(from + (t.score - from) * k));
        if (k < 1) requestAnimationFrame(step);
      };
      put(from);
      requestAnimationFrame(step);
      setTimeout(() => put(t.score), 900); // in case the tab was in the background
    }
    return pod;
  }));
}

// ---------- media ----------
let player = null;
function showMedia(m) {
  player = null;
  const box = $('#media');
  box.hidden = !m;
  if (!m) return box.replaceChildren();
  const src = `/media/${m.file}`;
  if (m.type === 'image') return box.replaceChildren(el('img', { src, alt: '' }));
  player = el(m.type, { src, preload: 'auto', playsInline: true });
  if (m.type === 'video') return box.replaceChildren(player);
  const wave = el('div', { id: 'wave' }, Array.from({ length: 28 }, () => el('i')));
  box.replaceChildren(wave, player);
}
function control(cmd) {
  if (!player) return;
  if (cmd === 'pause') return player.pause();
  if (cmd === 'restart') player.currentTime = 0;
  player.play().catch((e) => console.warn('Could not play clip:', e.message));
}
function drawWave() {
  requestAnimationFrame(drawWave); // first, so an error below can never stop the loop
  if (player?.tagName === 'AUDIO') {
    const t = player.currentTime;
    [...$('#wave').children].forEach((b, i) => {
      const h = player.paused ? 0.08 : 0.2 + 0.75 * Math.abs(Math.sin(t * 5 + i * 0.9) * Math.sin(t * 2.3 + i * 0.37));
      b.style.transform = `scaleY(${h})`;
    });
  }
}
drawWave();

// ---------- clocks ----------
function tick() {
  if (view?.kr) for (const r of tickKrillion(view, net.now(), calm)) renderStrip(r.fresh ? { teamId: r.teamId, delta: r.points } : null);
  const c = view?.clue;
  if (!c || view.phase === 'wager') return;
  const now = net.now();
  if (c.answering) {
    const left = c.answering.deadline - now;
    const pairs = Math.ceil(Math.max(0, left) / 2000); // nine lamps go out from the ends inward, one pair every 2s
    [...$('#lamps').children].forEach((l, i) => l.classList.toggle('on', Math.abs(i - 4) < pairs));
    if (left <= 0 && left > -1500 && timeUpFor !== c.answering.id) { timeUpFor = c.answering.id; sounds.time(); }
  }
  const pen = $('#penalty');
  pen.hidden = view.phase !== 'open';
  if (!pen.hidden) {
    const s = Math.ceil(clockLeft(c.clock, now) / 1000);
    pen.className = s ? '' : 'free';
    pen.textContent = s ? `Penalty lifts in ${s}` : 'No penalty';
    if (!s && wasFree === false) sounds.free();
    wasFree = !s;
  }
}
setInterval(tick, 100);

// Text is measured again once the real fonts are in.
document.fonts.ready.then(() => Promise.all(['48px Anton', '700 48px Clue', '48px Hand'].map((f) => document.fonts.load(f)))).then(() => {
  gridKey = null; stageKey = '';
  if (view) render(null, view);
});

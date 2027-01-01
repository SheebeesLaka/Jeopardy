// Finds which listed Krillion answers a typed answer is closest to. Only the host ever sees these suggestions.
const clean = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(the|a|an) (?=.)/, '');

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

function likeness(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const spelled = 1 - distance(a, b) / Math.max(a.length, b.length);
  const x = new Set(a.split(' ')), y = new Set(b.split(' '));
  const shared = [...x].filter((w) => w.length > 2 && !['the', 'and'].includes(w) && y.has(w)).length / Math.min(x.size, y.size);
  return Math.min(0.99, Math.max(spelled, shared * 0.85));
}

export function suggest(typed, answers, max = 3) {
  const t = clean(typed);
  return answers.map((a, index) => {
    const like = Math.max(...[a.text, ...a.alts.split(',')].map((n) => likeness(t, clean(n))));
    return { index, text: a.text, tier: a.tier, exact: like === 1, like };
  }).filter((m) => m.like >= 0.5).sort((a, b) => b.like - a.like).slice(0, max)
    .map(({ like, ...m }) => m);
}

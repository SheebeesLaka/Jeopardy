// The clue content: 5 categories in round 1 and 4 in round 2, with 5 clues each.
export const VALUES = [[200, 400, 600, 800, 1000], [400, 800, 1200, 1600, 2000]];
export const CATS = [5, 4]; // per round
export const ROWS = 5;

// The Krillion: 3 questions, each with listed answers in 5 tiers worth triple the first-round values.
export const KR_QUESTIONS = 3;
const KR_ANSWERS = 2000; // per question
export const TIERS = ['Plankton', 'Schooler', 'Rare', 'Deep Cut', 'One in a Krillion'].map((name, i) => ({ name, points: VALUES[0][i] * 3 }));

const SAMPLE_CATS = [
  ['Early Evan', 'Food & Drink', 'Name That Place', 'School Days', 'Soundtrack'],
  ['Hot Takes', 'Family Matters', 'Travel Log', 'On Screen'],
];

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export function sampleContent() {
  return normalize({
    rounds: SAMPLE_CATS.map((cats, r) => ({
      categories: cats.map((name) => ({
        name,
        clues: VALUES[r].map((v) => ({
          text: `[Sample] This is where the $${v} clue for ${name} goes`,
          answer: `[Sample] Answer for ${name} $${v}`,
        })),
      })),
    })),
  });
}

// Three questions. Any past that are kept only if they have answers listed.
const krAnswered = (q) => Array.isArray(q?.answers) && q.answers.some((a) => str(a?.text, 80).trim());
function krSlots(list) {
  const all = Array.isArray(list) ? list : [];
  return [...Array.from({ length: KR_QUESTIONS }, (_, i) => all[i]), ...all.slice(KR_QUESTIONS, 20).filter(krAnswered)];
}

// Forces any input into the exact shape the game expects.
export function normalize(raw) {
  return {
    rounds: [0, 1].map((r) => ({
      categories: Array.from({ length: CATS[r] }, (_, c) => {
        const cat = raw?.rounds?.[r]?.categories?.[c];
        return {
          name: str(cat?.name, 80),
          clues: Array.from({ length: ROWS }, (_, i) => {
            const q = cat?.clues?.[i];
            const m = q?.media;
            const ok = m && ['image', 'audio', 'video'].includes(m.type) && /^[a-z0-9]+\.[a-z0-9]+$/.test(m.file);
            return {
              text: str(q?.text, 600),
              answer: str(q?.answer, 300),
              media: ok ? { type: m.type, file: m.file } : null,
              dd: q?.dd === true, // chosen as a Daily Double in the editor
            };
          }),
        };
      }),
    })),
    krillion: krSlots(raw?.krillion).map((q) => {
      return {
        text: str(q?.text, 300),
        answers: (Array.isArray(q?.answers) ? q.answers : []).slice(0, KR_ANSWERS).map((a) => ({
          text: str(a?.text, 80),
          tier: Number.isInteger(a?.tier) && TIERS[a.tier] ? a.tier : 0,
          alts: str(a?.alts, 300), // other accepted spellings, separated by commas
        })),
      };
    }),
  };
}

// Stands in when the Krillion starts before any questions are written.
const KR_SAMPLE = [{
  text: '[Sample] Name a state on the East Coast',
  answers: [['Florida', 0], ['New York', 0], ['Maryland', 1], ['Georgia', 2], ['New Hampshire', 3], ['Delaware', 4]].map(([text, tier]) => ({ text, tier, alts: '' })),
}];
// The Krillion has its own file. Questions with answers that an older version saved in game.json move into it.
export function mergeKrillion(saved, old) {
  const out = normalize({ krillion: saved }).krillion;
  for (const q of normalize({ krillion: old }).krillion) {
    if (!q.text.trim() || !krAnswered(q) || out.some((o) => o.text === q.text)) continue;
    const blank = out.findIndex((o) => !o.text.trim() && !o.answers.length);
    if (blank >= 0) out[blank] = q; else out.push(q);
  }
  return out;
}
const krWritten = (content) => content.krillion.some((q) => q.text.trim());
export const krQuestions = (content) => (krWritten(content) ? content.krillion : KR_SAMPLE);
export const krPlayable = (content) => content.krillion.flatMap((q, i) => (q.text.trim() ? [i] : []));

export const clueAt = (content, r, c, i) => content.rounds[r].categories[c].clues[i];

// A tile with neither text nor media is blank and cannot be picked.
export function isPlayable(content, r, c, i) {
  const q = clueAt(content, r, c, i);
  return !!(q.text.trim() || q.media);
}

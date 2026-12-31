// The clue content: 2 rounds x 5 categories x 5 clues.
export const VALUES = [[200, 400, 600, 800, 1000], [400, 800, 1200, 1600, 2000]];
export const CATS = 5;
export const ROWS = 5;

const SAMPLE_CATS = [
  ['Early Evan', 'Food & Drink', 'Name That Place', 'School Days', 'Soundtrack'],
  ['Hot Takes', 'Family Matters', 'Travel Log', 'On Screen', 'Famous Quotes'],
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

// Forces any input into the exact shape the game expects.
export function normalize(raw) {
  return {
    rounds: [0, 1].map((r) => ({
      categories: Array.from({ length: CATS }, (_, c) => {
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
  };
}

export const clueAt = (content, r, c, i) => content.rounds[r].categories[c].clues[i];

// A tile with neither text nor media is blank and cannot be picked.
export function isPlayable(content, r, c, i) {
  const q = clueAt(content, r, c, i);
  return !!(q.text.trim() || q.media);
}

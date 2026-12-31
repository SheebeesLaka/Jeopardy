// Original sound effects, synthesised in the browser.
let ctx;
export const unlock = () => { ctx ??= new AudioContext(); return ctx.resume(); };

function tone(freq, at, len, { type = 'triangle', vol = 0.25, to } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + len + 0.05);
}

export const sounds = {
  fill: () => { for (let i = 0; i < 30; i++) tone(300 + ((i * 7) % 12) * 60, i * 0.06, 0.09, { type: 'square', vol: 0.06 }); },
  category: () => { tone(392, 0, 0.18); tone(587, 0.1, 0.35); },
  clue: () => tone(220, 0, 0.22, { to: 520, vol: 0.18 }),
  buzz: () => { tone(740, 0, 0.12, { type: 'square', vol: 0.14 }); tone(988, 0.1, 0.25, { type: 'square', vol: 0.14 }); },
  right: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.35)),
  wrong: () => { tone(196, 0, 0.3, { type: 'sawtooth', vol: 0.16 }); tone(147, 0.22, 0.5, { type: 'sawtooth', vol: 0.16 }); },
  time: () => [0, 0.22, 0.44].forEach((t) => tone(330, t, 0.17, { type: 'square', vol: 0.16 })),
  free: () => { tone(880, 0, 0.15); tone(1175, 0.12, 0.3); },
  dailydouble: () => { for (let i = 0; i < 16; i++) tone(440 * 2 ** ((i % 8) / 6), i * 0.075, 0.14, { vol: 0.18 }); [523, 659, 784].forEach((f) => tone(f, 1.25, 0.9, { vol: 0.16 })); },
  tick: () => tone(660, 0, 0.08, { type: 'square', vol: 0.1 }),
  krIntro: () => { tone(110, 0, 1.6, { to: 55, vol: 0.25 }); [0.5, 1.3, 2.1].forEach((t) => tone(1100, t, 0.7, { type: 'sine', vol: 0.16 })); },
  krQuestion: () => tone(220, 0, 0.22, { to: 520, vol: 0.18 }),
  krLock: () => { tone(620, 0, 0.1); tone(930, 0.08, 0.2); },
  krJudge: () => { [0, 0.22, 0.44].forEach((t) => tone(330, t, 0.17, { type: 'square', vol: 0.14 })); tone(1100, 0.9, 0.8, { type: 'sine', vol: 0.16 }); },
  dive: (len) => tone(420, 0, len, { type: 'sine', to: 90, vol: 0.14 }),
  sonar: (tier) => { for (let i = 0; i <= tier; i++) tone(700 + tier * 130, i * 0.16, 0.6, { type: 'sine', vol: 0.2 }); },
  noecho: () => tone(150, 0, 0.5, { to: 70, vol: 0.2 }),
  final: () => [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.16, 0.45)),
};

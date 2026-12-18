// Makes the game sounds that are drawn in code, so there is no licence to track:
//   try-again.wav  two soft wooden notes going down, after a wrong answer
//   round-start.wav / round-end.wav  a part or a round begins / is over
//   tick.wav       one letter passed while dragging over a word
//   drumroll.wav   a roll that grows until the winner is shown on the podium
//   tree-shake.wav a branch creaks and the leaves rustle, when the team tree is shaken
// Run: node scripts/make-game-sounds.js
const fs = require('fs');
const path = require('path');

const RATE = 22050;
const outDir = path.join(__dirname, '..', 'public', 'assets', 'sound');

function writeWav(name, seconds, sampleAt) {
  const count = Math.round(seconds * RATE);
  const samples = Array.from({ length: count }, (_, i) => sampleAt(i / RATE));
  const peak = Math.max(...samples.map(Math.abs));
  const data = Buffer.alloc(44 + count * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + count * 2, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(RATE, 24); data.writeUInt32LE(RATE * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(count * 2, 40);
  samples.forEach((s, i) => data.writeInt16LE(Math.round((s / peak) * 0.8 * 32767), 44 + i * 2));
  fs.writeFileSync(path.join(outDir, name), data);
}

// A marimba-like note: the tone plus a quiet high partial that dies away first.
function note(t, start, frequency) {
  const age = t - start;
  if (age < 0) return 0;
  const attack = Math.min(1, age / 0.006);
  return attack * (Math.sin(2 * Math.PI * frequency * age) * Math.exp(-age * 9) +
    0.25 * Math.sin(2 * Math.PI * frequency * 4 * age) * Math.exp(-age * 30));
}
const fadeOut = (t, end) => Math.min(1, (end - t) / 0.03);
const melody = (notes, end) => t => notes.reduce((sum, [start, frequency]) => sum + note(t, start, frequency), 0) * fadeOut(t, end);

writeWav('try-again.wav', 0.6, melody([[0, 392], [0.15, 311.13]], 0.6));
writeWav('round-start.wav', 0.75, melody([[0, 523.25], [0.12, 659.26], [0.24, 783.99]], 0.75));
writeWav('round-end.wav', 0.8, melody([[0, 523.25], [0.16, 392], [0.32, 261.63]], 0.8));
writeWav('tick.wav', 0.06, t => Math.sin(2 * Math.PI * 1200 * t) * Math.exp(-t * 70) * fadeOut(t, 0.06));

// A repeatable noise source, so running the script again gives the same file.
let seed = 7;
const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
const ROLL = 2.4;
let low = 0;
writeWav('drumroll.wav', ROLL, t => {
  const hit = (t * 22) % 1;
  const stroke = Math.exp(-hit * 5);
  low += 0.35 * (noise() - low);
  const drum = Math.sin(2 * Math.PI * 150 * t) * 0.35;
  return (low + drum) * stroke * (0.35 + 0.65 * (t / ROLL)) * fadeOut(t, ROLL);
});
// Each swing of the branch is one swish: hissing leaves that swell and fade, over a low creak.
const SHAKE = 1.1;
let body = 0;
writeWav('tree-shake.wav', SHAKE, t => {
  const raw = noise();
  body += 0.25 * (raw - body);
  const swish = 0.15 + 0.85 * Math.abs(Math.sin(Math.PI * t / 0.23)) ** 1.5;
  const crackle = noise() > 0.985 ? noise() * 1.2 : 0;
  const creak = Math.sin(2 * Math.PI * (95 + 22 * Math.sin(t * 9)) * t) * Math.exp(-t * 7) * 0.5;
  return ((raw - body) * 0.55 * swish + crackle * swish + creak) * Math.min(1, t / 0.03) * Math.exp(-t * 2.2) * fadeOut(t, SHAKE);
});
console.log('Game sounds written to ' + outDir);

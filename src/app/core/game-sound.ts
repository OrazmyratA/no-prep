// Every short game sound goes through here, so one volume control reaches all the games, they are
// all about equally loud, and a run of right answers climbs up the scale instead of repeating itself.
// (Recorded item audio - the words themselves - is not a game sound and keeps its own volume.)

const STORAGE_KEY = 'gameSound';

/** The clips were recorded at very different loudness; these even them out (measured, RMS about 0.1). */
const LEVELS: Record<string, number> = {
  '10sec.mp3': 0.4,
  'achieve.mp3': 0.6,
  'cash.mp3': 0.6,
  'dice.mp3': 0.7,
  'down.mp3': 0.6,
  'drumroll.wav': 0.5,
  'explode.mp3': 0.35,
  'flip.mp3': 0.8,
  'pop.mp3': 0.4,
  'power-up.mp3': 0.35,
  'reward-reveal.mp3': 0.55,
  'squid-game.mp3': 0.2, // background music
  'round-end.wav': 0.4,
  'round-start.wav': 0.4,
  'startgo.mp3': 0.45,
  'tick.wav': 0.25,
  'tree-shake.wav': 0.6,
  'try-again.wav': 0.4
};

const CORRECT = 'collect.mp3';
const WRONG = 'try-again.wav';
const WIN = 'reward-reveal.mp3';

/** Each right answer in a row plays a step higher (do re mi fa sol), then it starts again. */
const STREAK_SEMITONES = [0, 2, 4, 5, 7];

export interface GameSoundSettings {
  /** 0 to 1. */
  volume: number;
  muted: boolean;
}

let settings = readSettings();
let streak = 0;
let winHeld = false;
const sounds = new Set<WeakRef<HTMLAudioElement>>();

export function gameSoundSettings(): GameSoundSettings {
  return { ...settings };
}

/** Takes effect at once, also for sounds that are already playing. */
export function setGameSound(change: Partial<GameSoundSettings>): void {
  settings = normalise({ ...settings, ...change });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Not remembered next time, but it still works now.
  }
  forEachSound(applyVolume);
}

/** For sounds made with Web Audio instead of a clip. */
export function gameSoundGain(): number {
  return settings.muted ? 0 : settings.volume;
}

/** A clip from assets/sound, ready to play. The volume comes from here, so games must not set it. */
export function gameSound(src: string): HTMLAudioElement {
  const audio = new Audio(src);
  audio.preload = 'auto';
  applyVolume(audio);
  sounds.add(new WeakRef(audio));

  const name = fileName(src);
  const play = audio.play.bind(audio);
  audio.play = () => {
    if (name === WIN && winHeld) return Promise.resolve();
    if (name === CORRECT) setPitch(audio, nextStreakStep());
    if (name === WRONG || name === WIN) streak = 0;
    return play();
  };
  return audio;
}

/** Plays it from the beginning, also when it is still sounding from last time. */
export function playGameSound(audio: HTMLAudioElement): void {
  audio.currentTime = 0;
  audio.play()?.catch(e => console.debug('Sound error:', e));
}

/**
 * While the podium builds up, the game's own win sound waits: the podium plays it when the winner
 * appears. Stops one that has already started.
 */
export function holdWinSound(hold: boolean): void {
  winHeld = hold;
  if (!hold) return;
  forEachSound(audio => {
    if (fileName(audio.src) === WIN && !audio.paused) audio.pause();
  });
}

function nextStreakStep(): number {
  const semitones = STREAK_SEMITONES[streak % STREAK_SEMITONES.length];
  streak++;
  return semitones;
}

function setPitch(audio: HTMLAudioElement, semitones: number): void {
  audio.preservesPitch = false;
  audio.playbackRate = 2 ** (semitones / 12);
}

function applyVolume(audio: HTMLAudioElement): void {
  audio.volume = settings.volume * (LEVELS[fileName(audio.src)] ?? 1);
  audio.muted = settings.muted;
}

function forEachSound(action: (audio: HTMLAudioElement) => void): void {
  for (const ref of sounds) {
    const audio = ref.deref();
    if (audio) action(audio);
    else sounds.delete(ref);
  }
}

function fileName(src: string): string {
  return src.slice(src.lastIndexOf('/') + 1);
}

function normalise(value: Partial<GameSoundSettings> | null): GameSoundSettings {
  const volume = Number(value?.volume ?? 1);
  return {
    volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1,
    muted: value?.muted === true
  };
}

function readSettings(): GameSoundSettings {
  try {
    return normalise(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return normalise(null);
  }
}

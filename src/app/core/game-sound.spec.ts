import { vi } from 'vitest';
import { gameSound, gameSoundGain, holdWinSound, setGameSound } from './game-sound';

describe('game sounds', () => {
  let play: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    setGameSound({ volume: 1, muted: false });
  });

  afterEach(() => {
    holdWinSound(false);
    setGameSound({ volume: 1, muted: false });
    vi.restoreAllMocks();
  });

  it('changes the volume of sounds that already exist, keeping them evenly loud', () => {
    const correct = gameSound('assets/sound/collect.mp3');
    const pop = gameSound('assets/sound/pop.mp3');
    setGameSound({ volume: 0.5 });

    expect(correct.volume).toBe(0.5);
    expect(pop.volume).toBeCloseTo(0.2);
  });

  it('mutes everything at once', () => {
    const sound = gameSound('assets/sound/flip.mp3');
    setGameSound({ muted: true });

    expect(sound.muted).toBe(true);
    expect(gameSound('assets/sound/flip.mp3').muted).toBe(true);
    expect(gameSoundGain()).toBe(0);
  });

  it('remembers the choice', () => {
    setGameSound({ volume: 0.3, muted: true });
    expect(JSON.parse(localStorage.getItem('gameSound')!)).toEqual({ volume: 0.3, muted: true });
  });

  it('climbs with every right answer and starts low again after a wrong one', () => {
    const correct = gameSound('assets/sound/collect.mp3');
    const wrong = gameSound('assets/sound/try-again.wav');
    wrong.play();
    correct.play();
    const first = correct.playbackRate;
    correct.play();

    expect(first).toBe(1);
    expect(correct.playbackRate).toBeGreaterThan(1);

    wrong.play();
    correct.play();
    expect(correct.playbackRate).toBe(1);
  });

  it('keeps the win sound quiet while the podium builds up', () => {
    const win = gameSound('assets/sound/reward-reveal.mp3');
    holdWinSound(true);
    play.mockClear();
    win.play();
    expect(play).not.toHaveBeenCalled();

    holdWinSound(false);
    win.play();
    expect(play).toHaveBeenCalledTimes(1);
  });
});

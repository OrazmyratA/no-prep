import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaderboardWheelComponent } from './leaderboard-wheel';
import { RandomPickerComponent } from './random-picker';

const cdr = { detectChanges: vi.fn() };

describe('LeaderboardWheelComponent shuffle', () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('mixes the wedges, blocks SPIN meanwhile, and settles on the given order', () => {
    const wheel = new LeaderboardWheelComponent(cdr as any);
    wheel.entries = [1, 2, 3, 4].map(itemId => ({ itemId, text: `S${itemId}`, points: 0 }));
    const start = performance.now();
    wheel.playShuffle();
    expect(wheel.shuffling).toBe(true);

    wheel.spin();
    expect(wheel.spinning).toBe(false);

    frames.shift()!(start + 100);
    expect((wheel as any).animatedEntries).toHaveLength(4);
    frames.shift()!(start + 5000);
    expect((wheel as any).animatedEntries).toBeNull();
    expect(wheel.shuffling).toBe(false);
    expect(frames).toHaveLength(0);
  });
});

describe('RandomPickerComponent wheel rounds', () => {
  let picker: any;
  let wheel: { spinning: boolean; shuffling: boolean; playShuffle: ReturnType<typeof vi.fn> };
  const confirm = vi.fn();
  const order = () => picker.wheelEntries.map((e: { itemId: number }) => e.itemId);

  beforeEach(() => {
    confirm.mockResolvedValue(true);
    picker = new RandomPickerComponent(
      { resetLeaderboardScores: vi.fn().mockResolvedValue(undefined) } as any,
      cdr as any, {} as any, {} as any,
      { confirm } as any, { translate: (k: string) => k } as any, {} as any, {} as any
    );
    picker.roster = [1, 2, 3].map(id => ({ id, text: `S${id}` }));
    picker.selectedTopicId = 1;
    picker.reshuffleWheelOrder();
    wheel = { spinning: false, shuffling: false, playShuffle: vi.fn() };
    picker.wheelRef = wheel;
  });

  it('the wheel reset brings everyone back in a different order every time', () => {
    for (let i = 0; i < 30; i++) {
      const before = picker.wheelOrder.join();
      picker.markWheelUsed(1);
      picker.resetWheelPool();
      expect(order()).toHaveLength(3);
      expect(order().join()).not.toBe(before);
    }
    expect(wheel.playShuffle).toHaveBeenCalledTimes(30);
  });

  it('ignores the wheel reset while the wheel is turning', () => {
    const before = order().join();
    wheel.spinning = true;
    picker.resetWheelPool();
    expect(order().join()).toBe(before);
    expect(wheel.playShuffle).not.toHaveBeenCalled();
  });

  it('resetting the scores also refills and shuffles the wheel, but not when declined', async () => {
    const before = picker.wheelOrder.join();
    picker.markWheelUsed(1);
    confirm.mockResolvedValueOnce(false);
    await picker.resetScores();
    expect(order()).toHaveLength(2);

    await picker.resetScores();
    expect(order()).toHaveLength(3);
    expect(order().join()).not.toBe(before);
  });

  it('starts a new shuffled round once every present student has gone', () => {
    const before = picker.wheelOrder.join();
    picker.absentItemIds.add(3);
    picker.markWheelUsed(1);
    expect(order()).toEqual([2]);
    picker.markWheelUsed(2);
    expect(order().sort()).toEqual([1, 2]);
    expect(picker.usedWheelItemIds.size).toBe(0);
    expect(picker.wheelOrder.join()).not.toBe(before);
  });
});

import { Component } from '@angular/core';
import { By } from '@angular/platform-browser';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import confetti from 'canvas-confetti';

import { GameFinishConfettiService, GameFinishOverlayComponent, GameFinishRanking } from './game-finish-overlay';

// Like a game: the teams are there from the moment the overlay opens.
@Component({
  imports: [GameFinishOverlayComponent],
  template: `<app-game-finish-overlay title="Team 2 wins!" [rankings]="rankings"></app-game-finish-overlay>`
})
class PodiumHostComponent {
  static teams: GameFinishRanking[] = [];
  rankings = PodiumHostComponent.teams;
}

describe('GameFinishOverlayComponent', () => {
  let fixture: ComponentFixture<GameFinishOverlayComponent>;
  let component: GameFinishOverlayComponent;
  let confettiLauncher: ReturnType<typeof vi.fn> & { reset: ReturnType<typeof vi.fn> };
  let confettiService: { create: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.useFakeTimers();
    confettiLauncher = vi.fn() as ReturnType<typeof vi.fn> & { reset: ReturnType<typeof vi.fn> };
    confettiLauncher.reset = vi.fn();
    confettiService = { create: vi.fn(() => Promise.resolve(confettiLauncher)) };
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: false }) as MediaQueryList)
    });

    await TestBed.configureTestingModule({
      imports: [GameFinishOverlayComponent],
      providers: [{ provide: GameFinishConfettiService, useValue: confettiService }]
    }).compileComponents();

    fixture = TestBed.createComponent(GameFinishOverlayComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('title', 'You did it!');
    fixture.detectChanges();
    await fixture.whenStable();
    await Promise.resolve();
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders a victory card without clipping confetti to an overlay canvas', () => {
    const host: HTMLElement = fixture.nativeElement;

    expect(host.querySelector('.game-finish-confetti-canvas')).toBeFalsy();
    expect(host.querySelector('.game-finish-card')).toBeTruthy();
    expect(host.querySelector('.game-finish-crown')).toBeTruthy();
    expect(host.querySelector('.game-finish-title')?.textContent?.trim()).toBe('You did it!');
  });

  it('starts with a celebration burst and stops repeating before confetti piles up', () => {
    expect(confettiService.create).toHaveBeenCalled();
    expect(confettiLauncher).toHaveBeenCalledTimes(3);
    const firstBurst = confettiLauncher.mock.calls[0][0] as any;
    expect(firstBurst.particleCount).toBe(420);
    expect(firstBurst.spread).toBe(118);
    expect(firstBurst.origin).toEqual({ x: 0.5, y: 0.58 });
    expect(firstBurst.zIndex).toBe(2147483647);

    vi.advanceTimersByTime(1000);

    expect(confettiLauncher).toHaveBeenCalledTimes(3);

    vi.advanceTimersByTime(2000);

    expect(confettiLauncher).toHaveBeenCalledTimes(4);

    vi.advanceTimersByTime(6000);

    expect(confettiLauncher).toHaveBeenCalledTimes(6);

    vi.advanceTimersByTime(30000);

    expect(confettiLauncher).toHaveBeenCalledTimes(6);
  });

  it('keeps the full opening celebration even when reduced motion is enabled', async () => {
    fixture.destroy();
    confettiService.create.mockClear();
    confettiLauncher.mockClear();
    confettiLauncher.reset.mockClear();
    (window.matchMedia as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ matches: true } as MediaQueryList);

    fixture = TestBed.createComponent(GameFinishOverlayComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('title', 'You did it!');
    fixture.detectChanges();
    await fixture.whenStable();
    await Promise.resolve();

    expect(confettiService.create).toHaveBeenCalled();
    expect(confettiLauncher).toHaveBeenCalledTimes(3);

    vi.advanceTimersByTime(3000);

    expect(confettiLauncher).toHaveBeenCalledTimes(4);
  });

  it('dresses each burst in gold and ice plus snowflakes, firs and stars during the New Year season', async () => {
    fixture.destroy();
    confettiLauncher.mockClear();
    const shape = { type: 'bitmap' } as unknown as confetti.Shape;
    const shapeSpy = vi.spyOn(confetti, 'shapeFromText').mockReturnValue(shape);
    document.documentElement.dataset['season'] = 'new-year';

    try {
      fixture = TestBed.createComponent(GameFinishOverlayComponent);
      fixture.detectChanges();
      await fixture.whenStable();
      await Promise.resolve();

      expect(confettiLauncher).toHaveBeenCalledTimes(6);
      const [colored, emoji] = confettiLauncher.mock.calls.slice(0, 2).map(call => call[0] as any);
      expect(colored.colors).toContain('#ffd978');
      expect(emoji.flat).toBe(true);
      expect(shapeSpy.mock.calls.map(call => (call[0] as { text: string }).text)).toEqual(['❄️', '🎄', '⭐']);
    } finally {
      delete document.documentElement.dataset['season'];
      shapeSpy.mockRestore();
    }
  });

  it('dresses each burst in Halloween colours plus bats, pumpkins and ghosts during the Halloween season', async () => {
    fixture.destroy();
    confettiLauncher.mockClear();
    const shape = { type: 'bitmap' } as unknown as confetti.Shape;
    const shapeSpy = vi.spyOn(confetti, 'shapeFromText').mockReturnValue(shape);
    document.documentElement.dataset['season'] = 'halloween';

    try {
      fixture = TestBed.createComponent(GameFinishOverlayComponent);
      fixture.detectChanges();
      await fixture.whenStable();
      await Promise.resolve();

      // The 3 opening bursts each become a coloured burst + an emoji burst.
      expect(confettiLauncher).toHaveBeenCalledTimes(6);
      const [colored, emoji] = confettiLauncher.mock.calls.slice(0, 2).map(call => call[0] as any);
      expect(colored.colors).toContain('#f97316');
      expect(colored.particleCount).toBe(315);
      expect(emoji.shapes).toEqual([shape, shape, shape]);
      expect(emoji.flat).toBe(true);
      expect(shapeSpy.mock.calls.map(call => (call[0] as { text: string }).text)).toEqual(['🦇', '🎃', '👻']);
    } finally {
      delete document.documentElement.dataset['season'];
    }
  });

  it('resets confetti when the window loses focus', () => {
    component.onWindowBlur();

    expect(confettiLauncher.reset).toHaveBeenCalled();

    vi.advanceTimersByTime(30000);

    expect(confettiLauncher).toHaveBeenCalledTimes(3);
  });

  it('resets confetti before emitting play again', () => {
    const playAgainSpy = jasmine.createSpy('playAgain');
    component.playAgain.subscribe(playAgainSpy);

    component.onPlayAgain();

    expect(confettiLauncher.reset).toHaveBeenCalled();
    expect(playAgainSpy).toHaveBeenCalled();
  });

  describe('podium', () => {
    let host: ComponentFixture<PodiumHostComponent>;
    const text = (selector: string) =>
      [...host.nativeElement.querySelectorAll(selector)].map((el: any) => el.textContent.trim());

    const openPodium = (rankings: GameFinishRanking[]) => {
      fixture.destroy();
      confettiLauncher.mockClear();
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
      vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
      PodiumHostComponent.teams = rankings;
      host = TestBed.createComponent(PodiumHostComponent);
      host.detectChanges();
      component = host.debugElement.query(By.directive(GameFinishOverlayComponent)).componentInstance;
    };

    afterEach(() => host.destroy());

    it('shows third, then second, then the winner with the title and confetti', async () => {
      openPodium([{ name: 'Team 2', position: 1 }, { name: 'Team 1', position: 2 }, { name: 'Team 3', position: 3 }]);
      const shown = () => text('.game-podium-shown .game-podium-name');

      expect(text('.game-podium-name')).toEqual(['Team 1', 'Team 2', 'Team 3']);
      expect(shown()).toEqual([]);
      expect(text('.game-finish-title')[0]).not.toContain('Team 2');

      vi.advanceTimersByTime(700);
      expect(shown()).toEqual(['Team 3']);
      vi.advanceTimersByTime(900);
      expect(shown()).toEqual(['Team 1', 'Team 3']);
      expect(confettiLauncher).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      await Promise.resolve();
      expect(shown()).toEqual(['Team 1', 'Team 2', 'Team 3']);
      expect(text('.game-finish-title')[0]).toBe('Team 2 wins!');
      await Promise.resolve();
      expect(confettiLauncher).toHaveBeenCalled();
    });

    it('a key press during the build-up shows the winner instead of starting again', () => {
      openPodium([{ name: 'Team 2', position: 1 }, { name: 'Team 1', position: 2 }]);
      const playAgain = vi.fn();
      component.playAgain.subscribe(playAgain);

      component.onWindowKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(component.resultShown).toBe(true);
      expect(playAgain).not.toHaveBeenCalled();

      component.onWindowKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(playAgain).toHaveBeenCalledTimes(1);
    });

    it('lists everyone after third place under the podium', () => {
      openPodium([1, 2, 3, 4, 5].map(position => ({ name: `Team ${position}`, position })));
      expect(text('.game-podium-name').length).toBe(3);
      expect(text('.game-finish-name')).toEqual(['Team 4', 'Team 5']);
    });

    it('puts a draw on the top step together', () => {
      openPodium([{ name: 'Red', position: 1 }, { name: 'Blue', position: 1 }]);
      expect(host.nativeElement.querySelectorAll('[data-place="1"]').length).toBe(2);
      vi.advanceTimersByTime(2000);
      expect(text('.game-podium-shown')).toEqual([]);
    });
  });
});

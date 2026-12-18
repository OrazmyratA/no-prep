import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostListener,
  Injectable,
  Input,
  NgZone,
  OnDestroy,
  OnInit,
  Output
} from '@angular/core';
import confetti from 'canvas-confetti';
import { CommonModule } from '@angular/common';
import { gameSound, holdWinSound, playGameSound } from '../core/game-sound';
import { TranslatePipe } from './translate-pipe';

export interface GameFinishRanking {
  /** 1 for the winner. Teams that share a place have the same number. */
  position?: number;
  name: string;
  score?: string | number;
  color?: string;
}

interface ConfettiOrigin {
  x?: number;
  y?: number;
}

export interface ConfettiOptions {
  angle?: number;
  colors?: string[];
  decay?: number;
  disableForReducedMotion?: boolean;
  drift?: number;
  flat?: boolean;
  gravity?: number;
  origin?: ConfettiOrigin;
  particleCount?: number;
  scalar?: number;
  shapes?: Array<'circle' | 'square' | 'star' | confetti.Shape>;
  spread?: number;
  startVelocity?: number;
  ticks?: number;
  zIndex?: number;
}

export type ConfettiInstance = ((options?: ConfettiOptions) => Promise<unknown> | null) & {
  reset: () => void;
};

// canvas-confetti is bundled directly (not dynamically imported) so it loads
// as part of this already-lazy chunk rather than through a second, separate
// runtime import() — in Electron's packaged (file://) build, that extra
// dynamic-import hop was unreliable and silently failed, leaving the finish
// screen working but with no confetti.
//
// The library's default export also lazily creates a Web Worker from a blob:
// URL the first time it's called (useWorker defaults to true internally).
// Electron's CSP (script-src 'self', no worker-src) silently blocks that
// blob-URL worker — the confetti canvas is already handed off to it, so
// nothing ever draws, with no error surfacing to our try/catch. Using
// confetti.create() with useWorker explicitly false forces main-thread
// rendering instead, avoiding the worker path entirely.
let mainThreadConfetti: ConfettiInstance | null = null;
function getMainThreadConfetti(): ConfettiInstance {
  if (!mainThreadConfetti) {
    mainThreadConfetti = confetti.create(undefined, { useWorker: false, resize: true }) as unknown as ConfettiInstance;
  }
  return mainThreadConfetti;
}

// Season packs (html[data-season]) dress the confetti in their colours with their emoji mixed in.
// Emoji shapes are rasterised once by canvas-confetti, then drawn like any other piece.
const SEASON_CONFETTI: Record<string, { colors: string[]; emoji: string[] }> = {
  halloween: { colors: ['#f97316', '#fb923c', '#fdba74', '#a855f7', '#7c3aed', '#84cc16', '#ffffff'], emoji: ['🦇', '🎃', '👻'] },
  'new-year': { colors: ['#ffd978', '#ffc53d', '#fff3c4', '#ffffff', '#9be8ff', '#38bdf8', '#e8345a'], emoji: ['❄️', '🎄', '⭐'] },
  'new-year-day': { colors: ['#e8345a', '#c81e45', '#ffc53d', '#ffd978', '#38bdf8', '#1d6fd0', '#0f8f72'], emoji: ['❄️', '⛄', '🎁'] }
};
const SEASON_EMOJI_SCALAR = 2.4;
const seasonShapes = new Map<string, confetti.Shape[]>();
function getSeasonShapes(season: string, emoji: string[]): confetti.Shape[] {
  if (!seasonShapes.has(season)) {
    seasonShapes.set(season, emoji.map(text => confetti.shapeFromText({ text, scalar: SEASON_EMOJI_SCALAR })));
  }
  return seasonShapes.get(season)!;
}

function activeSeason(): string | undefined {
  return typeof document === 'undefined' ? undefined : document.documentElement.dataset['season'];
}

const PODIUM_PLACES = 3;
const PODIUM_FIRST_REVEAL_MS = 600;
/** When the winner appears, with the end of drumroll.wav. */
const PODIUM_WINNER_MS = 2300;
const MEDALS = ['🥇', '🥈', '🥉'];

@Injectable({ providedIn: 'root' })
export class GameFinishConfettiService {
  async create(): Promise<ConfettiInstance> {
    return getMainThreadConfetti();
  }
}

@Component({
  selector: 'app-game-finish-overlay',
  imports: [CommonModule, TranslatePipe],
  templateUrl: './game-finish-overlay.html',
  styleUrls: ['./game-finish-overlay.css']
})
export class GameFinishOverlayComponent implements OnInit, AfterViewInit, OnDestroy {
  @Input() title = '';
  @Input() message = '';
  @Input() icon = '';
  @Input() rankings: GameFinishRanking[] = [];
  @Input() showActivities = true;
  @Input() playAgainLabel = 'playAgain';
  @Input() activitiesLabel = 'activitiesLabel';
  @Input() primaryFirst = true;

  @Output() playAgain = new EventEmitter<void>();
  @Output() activities = new EventEmitter<void>();

  /** Places from this one down are on the podium already; 1 = everyone, so the result is complete. */
  shownFromPlace = 1;
  private podiumTimers: ReturnType<typeof setTimeout>[] = [];
  private drumroll: HTMLAudioElement | null = null;
  private winSound: HTMLAudioElement | null = null;

  private confettiInstance: ConfettiInstance | null = null;
  private confettiTimer: ReturnType<typeof setInterval> | null = null;
  private readonly confettiColors = ['#facc15', '#38bdf8', '#fb7185', '#34d399', '#a78bfa', '#f97316', '#ffffff'];
  private readonly maxRepeatingConfettiBursts = 3;
  private repeatingConfettiBursts = 0;
  private isDestroyed = false;

  constructor(
    private ngZone: NgZone,
    private confettiService: GameFinishConfettiService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit() {
    if (this.hasPodium) this.startPodium();
  }

  get hasPodium(): boolean {
    return this.rankings.length > 1;
  }

  /** False while the podium still keeps the winner secret. */
  get resultShown(): boolean {
    return this.shownFromPlace <= 1;
  }

  /** Second on the left, the winner in the middle, third on the right. */
  get podium(): GameFinishRanking[] {
    const [first, second, third] = this.rankings;
    return [second, first, third].filter(ranking => !!ranking);
  }

  get belowPodium(): GameFinishRanking[] {
    return this.rankings.slice(PODIUM_PLACES);
  }

  placeOf(ranking: GameFinishRanking): number {
    return ranking.position ?? this.rankings.indexOf(ranking) + 1;
  }

  medalOf(ranking: GameFinishRanking): string {
    return MEDALS[this.placeOf(ranking) - 1] ?? `${this.placeOf(ranking)}.`;
  }

  isShown(ranking: GameFinishRanking): boolean {
    return this.placeOf(ranking) >= this.shownFromPlace;
  }

  /** A press anywhere during the build-up goes straight to the winner. */
  skipPodium() {
    if (!this.resultShown) this.showWinner();
  }

  private startPodium() {
    const places = [...new Set(this.podium.map(ranking => this.placeOf(ranking)))].sort((a, b) => b - a);
    const others = places.filter(place => place > 1);
    this.shownFromPlace = Math.max(...places) + 1;
    holdWinSound(true);
    this.drumroll = gameSound('assets/sound/drumroll.wav');
    playGameSound(this.drumroll);

    const step = (PODIUM_WINNER_MS - PODIUM_FIRST_REVEAL_MS) / Math.max(1, others.length);
    others.forEach((place, index) => this.podiumTimers.push(setTimeout(() => {
      this.shownFromPlace = place;
      this.cdr.detectChanges();
    }, PODIUM_FIRST_REVEAL_MS + index * step)));
    this.podiumTimers.push(setTimeout(() => this.showWinner(), PODIUM_WINNER_MS));
  }

  private showWinner() {
    this.stopPodium();
    this.shownFromPlace = 1;
    this.winSound = gameSound('assets/sound/reward-reveal.mp3');
    playGameSound(this.winSound);
    this.cdr.detectChanges();
    this.ngZone.runOutsideAngular(() => void this.startConfetti());
  }

  private stopPodium() {
    this.podiumTimers.forEach(timer => clearTimeout(timer));
    this.podiumTimers = [];
    this.drumroll?.pause();
    this.drumroll = null;
    holdWinSound(false);
  }

  ngAfterViewInit() {
    if (this.hasPodium) return; // The confetti waits for the winner.
    this.ngZone.runOutsideAngular(() => {
      const start = () => this.startConfetti();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(start);
      } else {
        setTimeout(start, 0);
      }
    });
  }

  ngOnDestroy() {
    this.isDestroyed = true;
    this.stopPodium();
    this.winSound?.pause();
    this.stopConfetti();
  }

  @HostListener('window:keydown', ['$event'])
  onWindowKeydown(event: KeyboardEvent) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.isKeyboardEventFromInteractiveElement(event)) return;

    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (!this.resultShown) this.skipPodium();
      else this.onPlayAgain();
      return;
    }

    if (this.showActivities && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      this.onActivities();
    }
  }

  @HostListener('window:blur')
  onWindowBlur() {
    this.stopConfetti();
  }

  @HostListener('document:visibilitychange')
  onDocumentVisibilityChange() {
    if (typeof document !== 'undefined' && document.hidden) {
      this.stopConfetti();
    }
  }

  onPlayAgain() {
    this.stopConfetti();
    this.playAgain.emit();
  }

  onActivities() {
    this.stopConfetti();
    this.activities.emit();
  }

  trackByRanking(_: number, ranking: GameFinishRanking): string {
    return ranking.name;
  }

  private async startConfetti() {
    if (typeof window === 'undefined') return;
    if (this.isDocumentHidden()) return;

    try {
      const confettiInstance = await this.createConfetti();
      if (this.isDestroyed) {
        confettiInstance.reset();
        return;
      }

      this.confettiInstance = confettiInstance;
      this.fireOpeningConfetti();
      this.scheduleConfetti();
    } catch (error) {
      console.warn('Victory confetti could not start.', error);
      this.stopConfetti();
    }
  }

  private fireOpeningConfetti() {
    const burstDefaults: ConfettiOptions = {
      ticks: 260,
      scalar: 1.05,
      gravity: 0.86,
      decay: 0.91
    };

    this.fireConfetti({
      ...burstDefaults,
      particleCount: 420,
      spread: 118,
      startVelocity: 52,
      origin: { x: 0.5, y: 0.58 }
    });
    this.fireConfetti({
      ...burstDefaults,
      particleCount: 170,
      angle: 64,
      spread: 78,
      startVelocity: 48,
      origin: { x: 0.22, y: 0.76 }
    });
    this.fireConfetti({
      ...burstDefaults,
      particleCount: 170,
      angle: 116,
      spread: 78,
      startVelocity: 48,
      origin: { x: 0.78, y: 0.76 }
    });
  }

  private scheduleConfetti() {
    this.clearConfettiTimer();
    this.repeatingConfettiBursts = 0;
    this.confettiTimer = setInterval(() => {
      if (this.isDocumentHidden()) {
        this.stopConfetti();
        return;
      }
      if (this.repeatingConfettiBursts >= this.maxRepeatingConfettiBursts) {
        this.clearConfettiTimer();
        return;
      }
      this.repeatingConfettiBursts++;
      this.fireRandomConfetti();
    }, 3000);
  }

  private fireRandomConfetti() {
    this.fireConfetti({
      particleCount: Math.round(this.randomBetween(170, 240)),
      angle: this.randomBetween(50, 130),
      spread: this.randomBetween(82, 112),
      startVelocity: this.randomBetween(40, 54),
      ticks: Math.round(this.randomBetween(210, 280)),
      scalar: this.randomBetween(0.92, 1.16),
      gravity: this.randomBetween(0.82, 0.96),
      origin: {
        x: this.randomBetween(0.16, 0.84),
        y: this.randomBetween(0.22, 0.76)
      }
    });
  }

  private fireConfetti(options: ConfettiOptions) {
    if (!this.confettiInstance) return;
    const base: ConfettiOptions = {
      colors: this.confettiColors,
      disableForReducedMotion: false,
      zIndex: 2147483647,
      ...options
    };

    const season = activeSeason();
    const dress = season ? SEASON_CONFETTI[season] : undefined;
    if (!season || !dress) {
      this.confettiInstance(base);
      return;
    }

    // Same burst, re-dressed: most pieces in the season's colours plus a sprinkle of big emoji (more than
    // ~10% buries the title).
    const count = base.particleCount ?? 50;
    this.confettiInstance({ ...base, colors: dress.colors, particleCount: Math.round(count * 0.75) });
    this.confettiInstance({
      ...base,
      shapes: getSeasonShapes(season, dress.emoji),
      scalar: SEASON_EMOJI_SCALAR,
      flat: true,
      particleCount: Math.max(6, Math.round(count * 0.09))
    });
  }

  private createConfetti(): Promise<ConfettiInstance> {
    return this.confettiService.create();
  }

  private stopConfetti() {
    this.clearConfettiTimer();
    this.repeatingConfettiBursts = 0;
    this.confettiInstance?.reset();
    this.confettiInstance = null;
  }

  private clearConfettiTimer() {
    if (!this.confettiTimer) return;
    clearInterval(this.confettiTimer);
    this.confettiTimer = null;
  }

  private randomBetween(min: number, max: number): number {
    return min + Math.random() * (max - min);
  }

  private isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && document.hidden;
  }

  private isKeyboardEventFromInteractiveElement(event: KeyboardEvent): boolean {
    const target = event.target as HTMLElement | null;
    return !!target?.closest('input, textarea, select, button, [contenteditable="true"], [contenteditable=""], [role="textbox"]');
  }
}

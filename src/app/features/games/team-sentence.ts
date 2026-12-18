import { Component, OnInit, OnDestroy, ChangeDetectorRef, ElementRef, HostListener, NgZone, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { db, Item } from '../../core/db.model';
import { showAppNotification } from '../../core/notification';
import { LanguageService } from '../../core/language';
import { ResizeService } from '../../core/resize';
import { GameKeyboardShortcut, GameKeyboardHelpComponent } from '../../shared/game-keyboard-help';
import { TrackedAudio, isTypingTarget, TimerBag, GameCountdown } from './game-utils';
import { CommonModule } from '@angular/common';
import { GameCountdownComponent } from '../../shared/game-countdown';
import { GameFinishOverlayComponent, GameFinishRanking } from '../../shared/game-finish-overlay';
import { SandwichMenuComponent } from '../../shared/sandwich-menu';
import { TranslatePipe } from '../../shared/translate-pipe';
import { gameSound } from '../../core/game-sound';
import { scoreRankings, TEAM_COLORS, winnerTitle } from './team-results';

interface WordTile {
  id: number;
  word: string;
  top: number;
  left: number;
  vx: number;
  vy: number;
  image?: Blob;
  itemId?: number;
  returningUntil?: number;  // timestamp when returning phase ends
}

interface Mine {
  id: number;
  top: number;
  left: number;
  vx: number;
  vy: number;
}

interface Team {
  name: string;
  score: number;
  sentenceWords: string[];
  floatingWords: WordTile[];
  mines: Mine[];
  containerEl: HTMLElement | null;
  frozenUntil: number | null;   // timestamp (ms) when freeze ends
  // Size of the floating area, read every frame by updatePositions (for offsetIn).
  width?: number;
  height?: number;
}

@Component({
  selector: 'app-team-sentence',
  imports: [CommonModule, GameCountdownComponent, GameFinishOverlayComponent, GameKeyboardHelpComponent, SandwichMenuComponent, TranslatePipe],
  templateUrl: './team-sentence.html',
  styleUrls: ['./team-sentence.css']
})
export class TeamSentenceComponent implements OnInit, OnDestroy {
  topicId!: number;
  sentences: string[] = [];
  allWords: string[] = [];
  teams: { left: Team; right: Team } = {
    left: { name: 'Left Team', score: 0, sentenceWords: [], floatingWords: [], mines: [], containerEl: null, frozenUntil: null },
    right: { name: 'Right Team', score: 0, sentenceWords: [], floatingWords: [], mines: [], containerEl: null, frozenUntil: null }
  };
  gameActive = false;
  gameFinished = false;
  winner: 'left' | 'right' | 'draw' | null = null;
  loading = true;
  private destroyed = false;
  private timers = new TimerBag(() => this.destroyed);
  private animationFrame: any;
  /** Drifting tiles move by `translate` (see team-sentence.css) where the browser supports it. */
  readonly moveByTranslate = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    && CSS.supports('translate', '1px 1px');
  countdown = new GameCountdown(() => this.cdr.detectChanges());
  private speed = 4;
  reverseMode = false;
  teamCount = 2;
  displayOneByOne = false;
  cardFlipped = false;
  cardItem: Item | null = null;
  currentSoundItem: Item | null = null;
  currentSoundSentence = '';
  currentSoundWords: string[] = [];
  correctTeam: 'left' | 'right' | null = null;
  shakingTileIds = new Set<string>();
  keyboardHintsVisible = false;
  keyboardShortcuts: GameKeyboardShortcut[] = [
    { key: 'Space', action: 'Play current card audio' },
    { key: 'F', action: 'Flip card' },
    { key: 'A / L', action: 'Add next word for left or right team' },
    { key: 'B / N', action: 'Previous or next in one-by-one mode' },
    { key: 'Shift + R', action: 'Start over' }
  ];

  private correctSound: HTMLAudioElement | null = null;
  private buzzSound: HTMLAudioElement | null = null;
  private winSound: HTMLAudioElement | null = null;
  private explodeSound: HTMLAudioElement | null = null;
  private captureSound: HTMLAudioElement | null = null;
  private trackedAudio = new TrackedAudio();

  explodingTeam: 'left' | 'right' | null = null;
  private eligibleItems: Item[] = [];
  private completedSoundItemIds = new Set<number>();
  private wordImages = new Map<string, { image: Blob; itemId: number }>();

  private objectUrls: string[] = [];
  private imageUrls = new Map<number, string>();
  private layoutSubscription?: Subscription;
  currentItemIndex = 0;

  @ViewChild('leftContainer') leftContainer?: ElementRef<HTMLElement>;
  @ViewChild('rightContainer') rightContainer?: ElementRef<HTMLElement>;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef,
    private zone: NgZone,
    private langService: LanguageService,
    private resizeService: ResizeService
  ) {}

  async ngOnInit() {
    const idParam = this.route.snapshot.paramMap.get('id') ?? this.route.parent?.snapshot.paramMap.get('id');
    this.topicId = Number(idParam);

    this.route.queryParams.subscribe(params => {
      if (params['speed']) this.speed = this.clampSpeed(Number(params['speed']));
      this.reverseMode = String(params['reverseMode']).toLowerCase() === 'true';
      const rawTeamCount = Number(params['teamCount'] ?? 2);
      this.teamCount = rawTeamCount === 1 ? 1 : 2;
      this.displayOneByOne = String(params['displayOneByOne']).toLowerCase() === 'true';
    });

    try {
      const items = await db.items.where('topicId').equals(this.topicId).sortBy('order');
      this.buildWordImageMap(items);
      this.eligibleItems = this.filterEligibleItems(items);

      if (this.eligibleItems.length === 0) {
        const msg = this.langService.translate('teamSentenceNoItems');
        showAppNotification(msg, 'error');
        this.router.navigate(['/topics', this.topicId, 'activities']);
        return;
      }
      this.sentences = this.eligibleItems.map(i => i.text?.trim()).filter(t => t && t.length > 0) as string[];
      if (this.sentences.length === 0) {
        const msg = this.langService.translate('teamSentenceNoValidSentences');
        showAppNotification(msg, 'error');
        this.router.navigate(['/topics', this.topicId, 'activities']);
        return;
      }
      this.allWords = this.reverseMode
        ? [...this.sentences]
        : this.sentences.flatMap(sentence => sentence.split(/\s+/).filter(Boolean));

      this.correctSound = gameSound('assets/sound/collect.mp3');
      this.correctSound.load();
      this.buzzSound = gameSound('assets/sound/try-again.wav');
      this.buzzSound.load();
      this.winSound = gameSound('assets/sound/reward-reveal.mp3');
      this.winSound.load();
      this.explodeSound = gameSound('assets/sound/explode.mp3');
      this.explodeSound.load();
      this.captureSound = gameSound('assets/sound/capture.mp3');
      this.captureSound.load();

      this.startGame();
    } catch (error) {
      console.error(error);
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
      this.setGameTimeout(() => {
        this.attachContainersAndStart();
      }, 100);
    }

    this.layoutSubscription = this.resizeService.layoutChanged$.subscribe(() => this.recalculateLayout());
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.gameActive = false;
    this.countdown.cancel();
    this.clearPendingTimers();
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    this.layoutSubscription?.unsubscribe();
    this.stopActiveAudio();
    this.objectUrls.forEach(url => URL.revokeObjectURL(url));
    this.imageUrls.clear();
    [this.correctSound, this.buzzSound, this.winSound, this.explodeSound, this.captureSound].forEach(s => s?.pause());
  }

  private setGameTimeout(callback: () => void, delay: number): ReturnType<typeof setTimeout> {
    return this.timers.set(callback, delay);
  }

  private clearPendingTimers() {
    this.timers.clear();
  }

  private buildWordImageMap(items: Item[]) {
    this.wordImages.clear();
    for (const item of items) {
      const text = item.text?.trim();
      if (!text || !item.image || item.id === undefined) continue;
      this.wordImages.set(this.normalizeWord(text), { image: item.image, itemId: item.id });
    }
  }

  private filterEligibleItems(items: Item[]): Item[] {
    return items.filter(item => {
      const text = item.text?.trim();
      if (!text || item.id === undefined) return false;
      return this.reverseMode ? !!item.image : true;
    });
  }

  private recalculateLayout() {
    for (let team of this.activeTeams()) {
      if (!team.containerEl) continue;
      const width = team.containerEl.clientWidth;
      const height = team.containerEl.clientHeight;
      if (width === 0 || height === 0) continue;
      for (let tile of team.floatingWords) {
        let x = (tile.left / 100) * width;
        let y = (tile.top / 100) * height;
        let avgTileWidth = 80;
        const sampleTile = team.containerEl.querySelector('.floating-word');
        if (sampleTile) avgTileWidth = sampleTile.clientWidth;
        const margin = avgTileWidth * 0.6;
        x = Math.min(Math.max(x, margin), width - margin);
        y = Math.min(Math.max(y, margin), height - margin);
        tile.left = (x / width) * 100;
        tile.top = (y / height) * 100;
      }
    }
    this.cdr.detectChanges();
  }

  private startGame() {
    const initMines = (): Mine[] => {
      return [1, 2].map((i) => ({
        id: i,
        top: 20 + Math.random() * 60,
        left: 10 + Math.random() * 80,
        vx: this.randomVelocity(),
        vy: this.randomVelocity()
      }));
    };
    this.teams.left.floatingWords = this.displayOneByOne ? [] : this.createAllFloatingTiles();
    this.teams.right.floatingWords = this.singleTeamMode ? [] : (this.displayOneByOne ? [] : this.createAllFloatingTiles());
    this.teams.left.mines = initMines();
    this.teams.right.mines = this.singleTeamMode ? [] : initMines();
    this.teams.left.sentenceWords = [];
    this.teams.right.sentenceWords = [];
    this.teams.left.score = 0;
    this.teams.right.score = 0;
    this.teams.left.frozenUntil = null;
    this.teams.right.frozenUntil = null;
    this.currentSoundItem = null;
    this.currentSoundSentence = '';
    this.currentSoundWords = [];
    this.completedSoundItemIds.clear();
    this.shakingTileIds.clear();
    this.stopActiveAudio();
    this.gameActive = true;
    this.gameFinished = false;
    this.winner = null;
    this.explodingTeam = null;
    this.cardFlipped = false;
    this.cardItem = null;
    this.currentItemIndex = 0;
    this.cdr.detectChanges();
    // Nothing to start at GO: tiles are already drifting, but the overlay keeps everyone's
    // hands off them until then.
    this.countdown.run(() => undefined);
    this.pickNextCardItem();
  }

  get singleTeamMode(): boolean {
    return this.teamCount === 1;
  }

  private activeTeamKeys(): Array<'left' | 'right'> {
    return this.singleTeamMode ? ['left'] : ['left', 'right'];
  }

  private activeTeams(): Team[] {
    return this.activeTeamKeys().map(key => this.teams[key]);
  }

  private createAllFloatingTiles(): WordTile[] {
    if (this.reverseMode) {
      return this.eligibleItems.map((item, idx) => this.createFloatingImageTile(item, idx));
    }
    return this.allWords.map((word, idx) => this.createFloatingTile(word, idx));
  }

  private createFloatingTilesForItem(item: Item): WordTile[] {
    if (this.reverseMode) {
      return [this.createFloatingImageTile(item, 0)];
    }
    return (item.text?.trim().split(/\s+/).filter(Boolean) ?? [])
      .map((word, idx) => this.createFloatingTile(word, idx));
  }

  private refreshOneByOneFloatingTiles() {
    if (!this.displayOneByOne || !this.cardItem) return;
    for (const key of this.activeTeamKeys()) {
      this.teams[key].sentenceWords = [];
      this.teams[key].floatingWords = this.createFloatingTilesForItem(this.cardItem);
    }
    if (this.singleTeamMode) {
      this.teams.right.sentenceWords = [];
      this.teams.right.floatingWords = [];
    }
  }

  private attachContainersAndStart() {
    if (!this.leftContainer?.nativeElement || (!this.singleTeamMode && !this.rightContainer?.nativeElement)) {
      console.warn('Containers not ready');
      return;
    }

    this.teams.left.containerEl = this.leftContainer.nativeElement;
    this.teams.right.containerEl = this.singleTeamMode ? null : this.rightContainer?.nativeElement ?? null;
    this.startAnimation();
    this.resizeService.requestLayoutRefresh();
  }

  private clampSpeed(value: number): number {
    return Number.isFinite(value) ? Math.min(10, Math.max(1, value)) : 4;
  }

  private get movementScale(): number {
    const normalized = this.clampSpeed(this.speed) / 10;
    return 0.45 + Math.pow(normalized, 1.35) * 5.55;
  }

  private randomVelocity(baseSpeed: number = 2.2): number {
    const direction = Math.random() < 0.5 ? -1 : 1;
    const strength = 0.35 + Math.random() * 0.65;
    return direction * strength * baseSpeed * this.movementScale;
  }

  private createFloatingTile(word: string, id: number = Date.now() + Math.random()): WordTile {
    const imageMatch = this.wordImages.get(this.normalizeWord(word));
    return {
      id,
      word,
      image: imageMatch?.image,
      itemId: imageMatch?.itemId,
      top: 20 + Math.random() * 60,
      left: 10 + Math.random() * 80,
      vx: this.randomVelocity(),
      vy: this.randomVelocity()
    };
  }

  private createFloatingImageTile(item: Item, id: number = Date.now() + Math.random()): WordTile {
    return {
      id,
      word: item.text!.trim(),
      image: item.image,
      itemId: item.id,
      top: 20 + Math.random() * 60,
      left: 10 + Math.random() * 80,
      vx: this.randomVelocity(),
      vy: this.randomVelocity()
    };
  }

  private startAnimation() {
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
    const animate = () => {
      if (!this.gameActive) {
        this.animationFrame = null;
        return;
      }
      this.updatePositions();
      this.animationFrame = requestAnimationFrame(animate);
    };
    // Every frame already ends in an explicit detectChanges(), so the loop runs outside the
    // zone; otherwise each frame would also trigger a whole-app change-detection pass.
    this.zone.runOutsideAngular(() => {
      this.animationFrame = requestAnimationFrame(animate);
    });
  }

  /** A tile's or mine's position (in % of its floating area) as a `translate` in px. */
  offsetIn(team: Team, item: { left: number; top: number }): string {
    const width = team.width || team.containerEl?.clientWidth || 0;
    const height = team.height || team.containerEl?.clientHeight || 0;
    return `${(item.left * width) / 100}px ${(item.top * height) / 100}px`;
  }

  private updatePositions() {
    const updateTeam = (team: Team) => {
      if (!team.containerEl) return;
      const container = team.containerEl;
      const width = container.clientWidth;
      const height = container.clientHeight;
      team.width = width;
      team.height = height;
      // Skip if frozen (pause movement)
      if (this.isFrozen(team)) return;
      if (width === 0 || height === 0) return;
      const movementScale = this.movementScale;

      let avgTileWidth = 80;
      const sampleTile = container.querySelector('.floating-word');
      if (sampleTile) avgTileWidth = sampleTile.clientWidth;

      const centerX = width / 2;
      const centerY = height / 2;

      for (let tile of team.floatingWords) {
        let x = (tile.left / 100) * width;
        let y = (tile.top / 100) * height;
        
        // If word is in returning phase, apply attractive force to center
        if (tile.returningUntil && Date.now() < tile.returningUntil) {
          const returnProgress = 1 - ((tile.returningUntil - Date.now()) / 3000);
          const attractionStrength = 0.15 * (1 + returnProgress);
          const dx = centerX - x;
          const dy = centerY - y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          if (distance > 1) {
            const nx = dx / distance;
            const ny = dy / distance;
            tile.vx += nx * attractionStrength * movementScale;
            tile.vy += ny * attractionStrength * movementScale;
          }
        } else if (tile.returningUntil) {
          tile.returningUntil = undefined; // end returning phase
        }
        
        x += tile.vx;
        y += tile.vy;

        const margin = avgTileWidth * 0.6;
        if (x < margin) { x = margin; tile.vx = Math.abs(tile.vx); }
        if (x + margin > width) { x = width - margin; tile.vx = -Math.abs(tile.vx); }
        if (y < margin) { y = margin; tile.vy = Math.abs(tile.vy); }
        if (y + margin > height) { y = height - margin; tile.vy = -Math.abs(tile.vy); }

        tile.left = (x / width) * 100;
        tile.top = (y / height) * 100;

        // Reduce random variation during returning phase
        if (!tile.returningUntil) {
          tile.vx += (Math.random() - 0.5) * 0.18 * movementScale;
          tile.vy += (Math.random() - 0.5) * 0.18 * movementScale;
          const maxSpeed = 3 * movementScale;
          tile.vx = Math.min(maxSpeed, Math.max(-maxSpeed, tile.vx));
          tile.vy = Math.min(maxSpeed, Math.max(-maxSpeed, tile.vy));
        }
      }

      // Update mines similarly
      for (let mine of team.mines) {
        let x = (mine.left / 100) * width;
        let y = (mine.top / 100) * height;
        x += mine.vx;
        y += mine.vy;

        const margin = 40;
        if (x < margin) { x = margin; mine.vx = Math.abs(mine.vx); }
        if (x + margin > width) { x = width - margin; mine.vx = -Math.abs(mine.vx); }
        if (y < margin) { y = margin; mine.vy = Math.abs(mine.vy); }
        if (y + margin > height) { y = height - margin; mine.vy = -Math.abs(mine.vy); }

        mine.left = (x / width) * 100;
        mine.top = (y / height) * 100;

        mine.vx += (Math.random() - 0.5) * 0.18 * movementScale;
        mine.vy += (Math.random() - 0.5) * 0.18 * movementScale;
        const maxSpeed = 3 * movementScale;
        mine.vx = Math.min(maxSpeed, Math.max(-maxSpeed, mine.vx));
        mine.vy = Math.min(maxSpeed, Math.max(-maxSpeed, mine.vy));
      }
    };
    for (const team of this.activeTeams()) {
      updateTeam(team);
    }
    this.cdr.detectChanges();
  }

  private isFrozen(team: Team): boolean {
    if (!team.frozenUntil) return false;
    if (Date.now() >= team.frozenUntil) {
      team.frozenUntil = null;
      return false;
    }
    return true;
  }

  private freezeTeam(team: Team, durationMs: number = 3000) {
    team.frozenUntil = Date.now() + durationMs;
    // Unfreeze after duration to allow UI updates
    this.setGameTimeout(() => {
      if (team.frozenUntil && Date.now() >= team.frozenUntil) {
        team.frozenUntil = null;
        this.cdr.detectChanges();
      }
    }, durationMs);
    this.cdr.detectChanges();
  }

  onWordPress(event: Event, team: 'left' | 'right', wordTile: WordTile) {
    event.preventDefault();
    event.stopPropagation();
    this.onWordClick(team, wordTile);
  }

  onWordClick(team: 'left' | 'right', wordTile: WordTile) {
    if (!this.gameActive) return;
    const targetTeam = this.teams[team];
    if (this.isFrozen(targetTeam) || this.correctTeam !== null) return;
    if (!this.currentSoundSentence) return;

    const expectedWord = this.currentSoundWords[targetTeam.sentenceWords.length];
    if (wordTile.word !== expectedWord) {
      this.playSound(this.buzzSound);
      this.shakeTile(team, wordTile.id);
      return;
    }

    const index = targetTeam.floatingWords.findIndex(w => w.id === wordTile.id);
    if (index !== -1) {
      targetTeam.floatingWords.splice(index, 1);
      targetTeam.sentenceWords.push(wordTile.word);
      this.cdr.detectChanges();
      this.checkSentenceIfComplete(team);
    }
  }

  onSentenceWordPress(event: Event, team: 'left' | 'right', idx: number) {
    event.preventDefault();
    event.stopPropagation();
    this.onSentenceWordClick(team, idx);
  }

  onSentenceWordClick(team: 'left' | 'right', idx: number) {
    if (!this.gameActive) return;
    const targetTeam = this.teams[team];
    if (this.isFrozen(targetTeam) || this.correctTeam === team) return;
    const word = targetTeam.sentenceWords[idx];
    targetTeam.sentenceWords.splice(idx, 1);
    targetTeam.floatingWords.push(this.createFloatingTile(word));
    this.cdr.detectChanges();
    this.checkSentenceIfComplete(team);
  }

  private checkSentenceIfComplete(team: 'left' | 'right') {
    if (!this.gameActive) return;
    const targetTeam = this.teams[team];
    if (this.isFrozen(targetTeam)) return;
    const builtSentence = targetTeam.sentenceWords.join(' ').trim();
    if (!builtSentence || !this.currentSoundSentence) return;
    if (builtSentence === this.currentSoundSentence) {
      this.checkSentence(team);
    }
  }

  checkSentence(team: 'left' | 'right') {
    if (!this.gameActive || this.correctTeam !== null) return;
    const targetTeam = this.teams[team];
    if (this.isFrozen(targetTeam)) return;
    const builtSentence = targetTeam.sentenceWords.join(' ').trim();
    const isValid = Boolean(this.currentSoundSentence && builtSentence === this.currentSoundSentence);
    if (isValid) {
      this.playSound(this.correctSound);
      this.correctTeam = team;
      const completedItemId = this.cardItem?.id;
      this.setGameTimeout(() => {
        this.correctTeam = null;
        targetTeam.score++;
        targetTeam.sentenceWords = [];
        if (completedItemId !== undefined) {
          this.completedSoundItemIds.add(completedItemId);
        }
        this.currentSoundItem = null;
        this.currentSoundSentence = '';
        this.currentSoundWords = [];
        this.stopActiveAudio();
        if (!this.displayOneByOne && !this.singleTeamMode) {
          const otherTeam = team === 'left' ? this.teams.right : this.teams.left;
          const wordsToReturn = [...otherTeam.sentenceWords];
          otherTeam.sentenceWords = [];
          for (const word of wordsToReturn) {
            otherTeam.floatingWords.push(this.createFloatingTile(word));
          }
        }
        this.cdr.detectChanges();
        if (this.remainingItems().length === 0) {
          this.gameActive = false;
          this.gameFinished = true;
          this.winner = this.resolveWinner();
          this.playSound(this.winSound);
        } else {
          this.pickNextCardItem();
        }
        this.cdr.detectChanges();
      }, 2000);
    } else {
      this.playSound(this.buzzSound);
      this.freezeTeam(targetTeam, 3000);
      const wordsToReturn = [...targetTeam.sentenceWords];
      targetTeam.sentenceWords = [];
      for (const word of wordsToReturn) {
        targetTeam.floatingWords.push(this.createFloatingTile(word));
      }
      this.cdr.detectChanges();
    }
  }

  private playSound(sound: HTMLAudioElement | null) {
    if (sound) {
      sound.currentTime = 0;
      sound.play().catch(e => console.debug('Sound error:', e));
    }
  }

  private resolveWinner(): 'left' | 'right' | 'draw' {
    if (this.singleTeamMode) return 'left';
    if (this.teams.left.score > this.teams.right.score) return 'left';
    if (this.teams.right.score > this.teams.left.score) return 'right';
    return 'draw';
  }

  get finishTitle(): string {
    return this.singleTeamMode
      ? this.langService.translate('unjumbleAllSentencesSolved')
      : winnerTitle(this.langService, this.finishRankings);
  }

  get finishRankings(): GameFinishRanking[] {
    if (this.singleTeamMode) return [];
    return scoreRankings([this.teams.left, this.teams.right].map((team, index) => ({
      name: this.langService.translate('gameTeamNumber', { number: index + 1 }),
      color: TEAM_COLORS[index],
      value: team.score
    })));
  }

  onCardClick() {
    if (!this.cardItem || !this.gameActive) return;
    this.playSound(this.captureSound);
    this.cardFlipped = !this.cardFlipped;
    this.unlockCurrentCardSentence();
  }

  onCardSpeakerClick(event: Event) {
    event.stopPropagation();
    this.playCurrentCardAudio();
    this.unlockCurrentCardSentence();
  }
  get cardHasAudio(): boolean {
    return !!this.cardItem?.audio;
  }

  get stackLayers(): number[] {
    const depth = Math.min(Math.max(this.remainingItems().length - 1, 0), 4);
    return Array.from({ length: depth }, (_, i) => i);
  }

  trackByIndex(index: number): number {
    return index;
  }

  trackByWordTile(_: number, tile: WordTile): number {
    return tile.id;
  }

  trackByMine(_: number, mine: Mine): number {
    return mine.id;
  }

  get cardItemImageUrl(): string | null {
    if (!this.cardItem?.image || this.cardItem.id === undefined) return null;
    return this.imageUrl(this.cardItem.image, this.cardItem.id);
  }

  private remainingItems(): Item[] {
    return this.eligibleItems.filter(item =>
      item.id !== undefined && !this.completedSoundItemIds.has(item.id)
    );
  }

  private pickNextCardItem() {
    const remaining = this.remainingItems();
    if (remaining.length === 0) {
      this.cardItem = null;
      return;
    }
    if (this.displayOneByOne) {
      const nextIndex = this.findNextUncompletedIndex(this.currentItemIndex - 1, 1)
        ?? this.findNextUncompletedIndex(this.currentItemIndex, -1)
        ?? 0;
      this.loadOneByOneItem(nextIndex);
      return;
    }
    let next = remaining[0];
    if (remaining.length > 1) {
      let tries = 0;
      do {
        next = remaining[Math.floor(Math.random() * remaining.length)];
        tries++;
      } while (next.id === this.cardItem?.id && tries < 5);
    }
    this.cardItem = next;
    this.cardFlipped = false;
    this.currentSoundItem = next;
    this.currentSoundSentence = '';
    this.currentSoundWords = [];
    this.cdr.detectChanges();
  }

  private loadOneByOneItem(index: number) {
    if (index < 0 || index >= this.eligibleItems.length) return;
    const item = this.eligibleItems[index];
    if (item.id !== undefined && this.completedSoundItemIds.has(item.id)) return;
    this.stopActiveAudio();
    this.currentItemIndex = index;
    this.cardItem = item;
    this.cardFlipped = false;
    this.currentSoundItem = item;
    this.currentSoundSentence = '';
    this.currentSoundWords = [];
    this.correctTeam = null;
    this.shakingTileIds.clear();
    this.refreshOneByOneFloatingTiles();
    this.cdr.detectChanges();
  }

  private findNextUncompletedIndex(fromIndex: number, direction: 1 | -1): number | null {
    for (let i = fromIndex + direction; i >= 0 && i < this.eligibleItems.length; i += direction) {
      const itemId = this.eligibleItems[i].id;
      if (itemId === undefined || !this.completedSoundItemIds.has(itemId)) {
        return i;
      }
    }
    return null;
  }

  get hasPreviousOneByOneItem(): boolean {
    return this.findNextUncompletedIndex(this.currentItemIndex, -1) !== null;
  }

  get hasNextOneByOneItem(): boolean {
    return this.findNextUncompletedIndex(this.currentItemIndex, 1) !== null;
  }

  previousOneByOneItem() {
    if (this.correctTeam !== null) return;
    const previousIndex = this.findNextUncompletedIndex(this.currentItemIndex, -1);
    if (previousIndex !== null) this.loadOneByOneItem(previousIndex);
  }

  nextOneByOneItem() {
    if (this.correctTeam !== null) return;
    const nextIndex = this.findNextUncompletedIndex(this.currentItemIndex, 1);
    if (nextIndex !== null) this.loadOneByOneItem(nextIndex);
  }

  @HostListener('window:keydown', ['$event'])
  onWindowKeyDown(event: KeyboardEvent) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.loading || isTypingTarget(event)) return;

    const key = event.key.toLowerCase();
    if (this.gameFinished) {
      if (key === 'r' || event.key === 'Enter') {
        event.preventDefault();
        this.resetGame();
      }
      return;
    }

    switch (event.key) {
      case ' ':
        event.preventDefault();
        this.playCurrentCardAudio();
        this.unlockCurrentCardSentence();
        break;
      default:
        if (key === 'f') {
          event.preventDefault();
          this.onCardClick();
        } else if (key === 'a') {
          event.preventDefault();
          this.chooseNextExpectedWord('left');
        } else if (key === 'l') {
          event.preventDefault();
          this.chooseNextExpectedWord('right');
        } else if (key === 'b') {
          event.preventDefault();
          this.previousOneByOneItem();
        } else if (key === 'n') {
          event.preventDefault();
          this.nextOneByOneItem();
        } else if (key === 'r' && event.shiftKey) {
          event.preventDefault();
          this.resetGame();
        }
        break;
    }
  }

  private playTrackedAudio(blob: Blob | undefined) {
    this.trackedAudio.play(blob);
  }

  private stopActiveAudio() {
    this.trackedAudio.stop();
  }

  private shakeTile(team: 'left' | 'right', tileId: number) {
    const key = `${team}-${tileId}`;
    this.shakingTileIds.add(key);
    this.cdr.detectChanges();
    this.setGameTimeout(() => {
      this.shakingTileIds.delete(key);
      this.cdr.detectChanges();
    }, 450);
  }

  isTileShaking(team: 'left' | 'right', tileId: number): boolean {
    return this.shakingTileIds.has(`${team}-${tileId}`);
  }

  private normalizeWord(word: string): string {
    return word.trim().toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  }

  private unlockCurrentCardSentence(): void {
    if (!this.cardItem || this.currentSoundSentence) return;
    this.currentSoundSentence = this.cardItem.text?.trim() ?? '';
    this.currentSoundWords = this.reverseMode
      ? [this.currentSoundSentence]
      : this.currentSoundSentence.split(/\s+/).filter(Boolean);
    this.cdr.detectChanges();
  }

  private playCurrentCardAudio() {
    if (this.cardItem?.audio) {
      this.playTrackedAudio(this.cardItem.audio);
    }
  }

  private chooseNextExpectedWord(team: 'left' | 'right') {
    if (team === 'right' && this.singleTeamMode) return;
    if (!this.gameActive || this.correctTeam !== null) return;
    this.unlockCurrentCardSentence();
    const targetTeam = this.teams[team];
    if (this.isFrozen(targetTeam)) return;
    const expectedWord = this.currentSoundWords[targetTeam.sentenceWords.length];
    if (!expectedWord) return;
    const tile = targetTeam.floatingWords.find(wordTile => wordTile.word === expectedWord);
    if (tile) {
      this.onWordClick(team, tile);
    } else {
      this.playSound(this.buzzSound);
    }
  }

  resetGame() {
    this.stopActiveAudio();
    this.startGame();
    // The game board (and its floating areas) is removed when a round ends and rebuilt here,
    // so the teams must point at the new elements - otherwise the animation sees 0-size
    // containers and the tiles stay frozen.
    this.teams.left.containerEl = this.leftContainer?.nativeElement ?? null;
    this.teams.right.containerEl = this.singleTeamMode ? null : this.rightContainer?.nativeElement ?? null;
    if (this.teams.left.containerEl && (this.singleTeamMode || this.teams.right.containerEl)) {
      this.startAnimation();
      this.resizeService.requestLayoutRefresh();
    }
  }

  goToActivities() {
    this.stopActiveAudio();
    this.router.navigate(['/topics', this.topicId, 'activities']);
  }

  onMenuAction(action: string) {
    this.stopActiveAudio();
    if (action === 'activity') this.goToActivities();
    else if (action === 'startover') this.resetGame();
  }

  onMinePress(event: Event, team: 'left' | 'right', mine: Mine) {
    event.preventDefault();
    event.stopPropagation();
    this.onMineClick(team, mine);
  }

  onMineClick(team: 'left' | 'right', mine: Mine) {
    if (!this.gameActive) return;
    const targetTeam = this.teams[team];
    if (this.explodingTeam) return; // prevent multiple explosions
    
    // Remove the mine
    const mineIndex = targetTeam.mines.findIndex(m => m.id === mine.id);
    if (mineIndex !== -1) {
      targetTeam.mines.splice(mineIndex, 1);
    }

    // Spawn a new mine to replace it
    const newMine: Mine = {
      id: Date.now() + Math.random(),
      top: 20 + Math.random() * 60,
      left: 10 + Math.random() * 80,
      vx: this.randomVelocity(),
      vy: this.randomVelocity()
    };
    targetTeam.mines.push(newMine);

    // Play explosion sound
    this.playSound(this.explodeSound);
    this.explodingTeam = team;

    // Make all words fly away and mark as returning
    const returningUntil = Date.now() + 3000;
    for (let tile of targetTeam.floatingWords) {
      const angle = Math.random() * Math.PI * 2;
      const distance = 15 + Math.random() * 5;
      tile.vx = Math.cos(angle) * distance;
      tile.vy = Math.sin(angle) * distance;
      tile.returningUntil = returningUntil;
    }
    this.cdr.detectChanges();

    // After 3 seconds, stop the returning phase
    this.setGameTimeout(() => {
      this.explodingTeam = null;
      this.cdr.detectChanges();
    }, 3000);
  }

  imageUrl(blob: Blob, itemId: number): string {
    if (!this.imageUrls.has(itemId)) {
      const url = URL.createObjectURL(blob);
      this.imageUrls.set(itemId, url);
      this.objectUrls.push(url);
    }
    return this.imageUrls.get(itemId)!;
  }

  imageForWord(word: string): { image: Blob; itemId: number } | null {
    return this.wordImages.get(this.normalizeWord(word)) ?? null;
  }

  isLeftFrozen(): boolean { return this.isFrozen(this.teams.left); }
  isRightFrozen(): boolean { return this.isFrozen(this.teams.right); }
}

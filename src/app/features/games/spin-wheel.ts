import { Component, OnInit, ViewChild, ElementRef, OnDestroy, ChangeDetectorRef, HostListener } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { db, Item } from '../../core/db.model';
import { LanguageService } from '../../core/language';
import { ResizeService } from '../../core/resize';
import { GameKeyboardShortcut, GameKeyboardHelpComponent } from '../../shared/game-keyboard-help';
import { AIT_DEFAULT_ORDER, AitType } from '../../shared/ait-selector';
import { aitContentKey, itemHasAitContent, parseAitOrder } from '../../shared/ait-content';
import { TrackedAudio, isTypingTarget, TimerBag, seasonPalette } from './game-utils';
import { CommonModule } from '@angular/common';
import { GameFinishOverlayComponent } from '../../shared/game-finish-overlay';
import { SandwichMenuComponent } from '../../shared/sandwich-menu';
import { TranslatePipe } from '../../shared/translate-pipe';
import { gameSound } from '../../core/game-sound';

@Component({
  selector: 'app-spin-wheel',
  imports: [CommonModule, GameFinishOverlayComponent, GameKeyboardHelpComponent, SandwichMenuComponent, TranslatePipe],
  templateUrl: './spin-wheel.html',
  styleUrls: ['./spin-wheel.css']
})
export class SpinWheelComponent implements OnInit, OnDestroy {
  @ViewChild('wheelCanvas') canvasRef!: ElementRef<HTMLCanvasElement>;
  topicId!: number;
  items: Item[] = [];
  currentItems: Item[] = [];
  spinning = false;
  loading = true;
  keyboardHintsVisible = false;
  keyboardShortcuts: GameKeyboardShortcut[] = [
    { key: 'Enter', action: 'Spin wheel or choose highlighted answer' },
    { key: '1 / 2 / 3', action: 'Choose quiz answer' },
    { key: '← / →', action: 'Move quiz answer highlight' },
    { key: 'O', action: 'OK in confirm mode' },
    { key: 'X / Esc', action: 'Oops in confirm mode' },
    { key: 'E', action: 'Eliminate current segment' },
    { key: 'Shift + R', action: 'Start over' }
  ];
  private rotation = 0;
  private ctx: CanvasRenderingContext2D | null = null;
  private objectUrls: string[] = [];
  private images: Map<number, HTMLImageElement> = new Map();
  private imageLoadQueue: Set<number> = new Set();
  private retryCount = 0;
  private spinSound: HTMLAudioElement | null = null;
  private collectSound: HTMLAudioElement | null = null;
  private buzzSound: HTMLAudioElement | null = null;
  private rewardSound: HTMLAudioElement | null = null;
  private victoryTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private confirmTimerId: ReturnType<typeof setTimeout> | null = null;
  private timers = new TimerBag(() => this.destroyed);
  private spinFrameId: number | null = null;
  private destroyed = false;
  private imageUrls = new Map<number, string>();
  quizOverlayVisible = false;
  aitOrder: AitType[] = [...AIT_DEFAULT_ORDER];
  isFlipped = false;
  private trackedAudio = new TrackedAudio();
  private audioIconImg: HTMLImageElement | null = null;
  // New: quiz state
  showQuiz = false;
  selectedItem: Item | null = null;
  quizOptions: Item[] = [];
  quizAnswerLocked = false;
  fadeOutOptionIds = new Set<number>();
  zoomOut = false;       
  public canvasSize = 560;  // current canvas width/height in px
  private readonly minCanvasSize = 240;
  private readonly maxCanvasSize = 900;
  private layoutSubscription?: Subscription;
  eliminationAnimation = false;
  eliminationLong = false;
  simpleConfirmMode = false;
  forceSimpleMode = true;
  gameFinished = false;
  keyboardSelectedOptionIndex = 0;
  private victoryPending = false;
  private awaitingQuiz = false;

  // Constants for wheel geometry
  private centerX = 280;
  private centerY = 280;
  private wheelRadius = 250;
  private imageSize = 110;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef,
    private resizeService: ResizeService,
    private langService?: LanguageService   

  ) {}

  // 1st pick: what shows on the wheel and the quiz card front. Last pick (when 2-3 are
  // chosen): what the answer options show. With exactly 3 picked, the middle one shows on
  // the flip side of the quiz card.
  get aitQuestionType(): AitType {
    return this.aitOrder[0] ?? 'image';
  }

  get aitBackType(): AitType | null {
    return this.aitOrder.length === 3 ? this.aitOrder[1] : null;
  }

  // Last pick is the options type, even with just 1 picked - unchecking OK/Oops with a
  // single type still builds a quiz, its options are just the same content type as the
  // question (e.g. find the matching image among decoy images).
  get aitOptionsType(): AitType {
    return this.aitOrder[this.aitOrder.length - 1] ?? this.aitQuestionType;
  }

  get hasFlipBack(): boolean {
    return this.aitBackType !== null;
  }

  // The wheel only holds items that can actually produce a card of the picked type, so the
  // landed item always has its content. With a quiz (not OK/Oops) and a different options
  // type, it also needs options content - otherwise a landed item without it fell back to
  // OK/Oops. If too few items qualify, the wheel keeps the wider pool rather than going empty.
  private playableItems(): Item[] {
    const withQuestion = this.items.filter(item => itemHasAitContent(item, this.aitQuestionType));
    const base = withQuestion.length ? withQuestion : [...this.items];
    if (this.forceSimpleMode || this.aitOptionsType === this.aitQuestionType) return base;
    const withOptions = base.filter(item => itemHasAitContent(item, this.aitOptionsType));
    return withOptions.length >= 2 ? withOptions : base;
  }

async ngOnInit() {
  const idParam =
    this.route.snapshot.paramMap.get('id') ??
    this.route.parent?.snapshot.paramMap.get('id');
  this.topicId = Number(idParam);

  // Read the checkbox setting from query parameters (synchronous)
  const queryParams = this.route.snapshot.queryParams;
  this.aitOrder = parseAitOrder(queryParams['ait']);
  this.forceSimpleMode = queryParams['simpleMode'] !== 'false';

  try {
    this.items = await db.items.where('topicId').equals(this.topicId).sortBy('order');
    this.currentItems = this.playableItems();
    this.items.forEach(item => {
      if (item.image && item.id) {
        this.loadImageForItem(item);
      }
    });
    this.loadAudioIcon();
    // Preload sounds
    this.spinSound = gameSound('assets/sound/wheel.mp3');
    this.spinSound.load();
    this.collectSound = gameSound('assets/sound/collect.mp3');
    this.collectSound.load();
    this.buzzSound = gameSound('assets/sound/try-again.wav');
    this.buzzSound.load();
    this.rewardSound = gameSound('assets/sound/reward-reveal.mp3');
    this.rewardSound.load();
  } catch (error) {
    console.error('Failed to load items', error);
  } finally {
    this.loading = false;
    this.cdr.detectChanges();
    this.attemptDrawWheel();
  }
   this.resizeCanvas();
}

  ngAfterViewInit() {
    this.attemptDrawWheel();
    this.layoutSubscription = this.resizeService.layoutChanged$.subscribe(() => this.recalculateLayout());
    this.resizeService.requestLayoutRefresh();
  }

  // New method: adapt canvas size to screen
private resizeCanvas() {
  const screenWidth = window.innerWidth;
  const screenHeight = window.innerHeight;
  const isLandscape = screenWidth > screenHeight;
  const reservedChrome = isLandscape ? 86 : 150;
  const heightBound = Math.max(220, screenHeight - reservedChrome);
  const widthBound = isLandscape ? screenWidth * 0.62 : screenWidth * 0.85;
  let size = Math.min(widthBound, heightBound);
  size = Math.min(size, this.maxCanvasSize);
  size = Math.max(size, this.minCanvasSize);
  this.canvasSize = size;
  // Update canvas element dimensions
  const canvas = this.canvasRef?.nativeElement;
  if (canvas) {
    // Re‑center geometry
    this.centerX = this.canvasSize / 2;
    this.centerY = this.canvasSize / 2;
    this.wheelRadius = this.canvasSize * 0.45;  // 45% of canvas
    this.imageSize = this.wheelRadius * 0.4;    // proportional image size
    this.drawWheel();
  }
}

  private attemptDrawWheel() {
    const tryDraw = () => {
      if (this.destroyed) return;
      if (this.drawWheel()) {
        this.retryCount = 0;
      } else if (this.retryCount < 10) {
        this.retryCount++;
        this.setGameTimeout(tryDraw, 100);
      }
    };
    tryDraw();
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.layoutSubscription?.unsubscribe();
    this.clearPendingTimers();
    if (this.spinFrameId !== null) {
      cancelAnimationFrame(this.spinFrameId);
      this.spinFrameId = null;
    }
    this.clearVictoryTimeout();
    if (this.confirmTimerId !== null) { clearTimeout(this.confirmTimerId); this.confirmTimerId = null; }
    this.stopActiveAudio();
    this.objectUrls.forEach(url => URL.revokeObjectURL(url));
    this.images.clear();
    this.imageLoadQueue.clear();
    if (this.spinSound) this.spinSound.pause();
    if (this.collectSound) this.collectSound.pause();
    if (this.buzzSound) this.buzzSound.pause();
    if (this.rewardSound) this.rewardSound.pause();
  }

private recalculateLayout() {
  this.resizeCanvas();
}

drawWheel(): boolean {
  const canvas = this.canvasRef?.nativeElement;
  if (!canvas) return false;
  if (!this.ctx) {
    this.ctx = canvas.getContext('2d');
    if (!this.ctx) return false;
  }

  // Draw in CSS-pixel units on a canvas that has one backing pixel per device pixel.
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const backing = Math.round(this.canvasSize * dpr);
  if (canvas.width !== backing || canvas.height !== backing) {
    canvas.width = backing;
    canvas.height = backing;
  }
  const ctx = this.ctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const count = this.currentItems.length;
  ctx.clearRect(0, 0, this.canvasSize, this.canvasSize);

  if (count === 0) {
    ctx.beginPath();
    ctx.arc(this.centerX, this.centerY, this.wheelRadius, 0, 2 * Math.PI);
    ctx.fillStyle = '#ddd';
    ctx.fill();
    ctx.strokeStyle = '#aaa';
    ctx.lineWidth = 2;
    ctx.stroke();
    return true;
  }

  const angle = (2 * Math.PI) / count;
  // How much room one segment has where its picture/text sits - with many segments it is
  // narrow, so pictures and text shrink to stay inside their own wedge.
  const arcLen = this.wheelRadius * 0.72 * angle;
  const glyph = Math.max(14, Math.min(this.imageSize, arcLen * 0.85));
  const bottomAngle = 3 * Math.PI / 2;
  const palette = seasonPalette('--np-wheel-palette');

  for (let i = 0; i < count; i++) {
    const startAngle = i * angle + this.rotation;
    const endAngle = startAngle + angle;

    let angleDiff = (bottomAngle - startAngle + 2 * Math.PI) % (2 * Math.PI);
    const isBottom = angleDiff < angle;

    ctx.beginPath();
    ctx.moveTo(this.centerX, this.centerY);
    ctx.arc(this.centerX, this.centerY, this.wheelRadius, startAngle, endAngle);
    ctx.closePath();

    if (palette) {
      // Season pack colours, lit from the hub like the default rainbow. The last wedge skips the
      // first colour so it never matches its neighbour across the seam.
      let colorIndex = i % palette.length;
      if (i === count - 1 && count > 1 && colorIndex === 0) colorIndex = 1 % palette.length;
      ctx.fillStyle = palette[colorIndex];
      ctx.fill();
      const shine = ctx.createRadialGradient(this.centerX, this.centerY, 0, this.centerX, this.centerY, this.wheelRadius);
      shine.addColorStop(0, 'rgba(255, 255, 255, 0.3)');
      shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = shine;
      ctx.fill();
    } else {
      const gradient = ctx.createRadialGradient(this.centerX, this.centerY, 0, this.centerX, this.centerY, this.wheelRadius);
      gradient.addColorStop(0, `hsl(${(i * 360) / count}, 80%, 70%)`);
      gradient.addColorStop(1, `hsl(${(i * 360) / count}, 80%, 50%)`);
      ctx.fillStyle = gradient;
      ctx.fill();
    }

    ctx.strokeStyle = 'white';
    ctx.lineWidth = 2;
    ctx.stroke();

    const item = this.currentItems[i];
    const midAngle = startAngle + angle / 2;
    const radiusPos = this.wheelRadius * 0.72;
    const x = this.centerX + Math.cos(midAngle) * radiusPos;
    const y = this.centerY + Math.sin(midAngle) * radiusPos;
    const tangentAngle = midAngle + Math.PI / 2;

    // Clip the image to its segment wedge so it cannot overflow into neighbors.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(this.centerX, this.centerY);
    ctx.arc(this.centerX, this.centerY, this.wheelRadius, startAngle, endAngle);
    ctx.closePath();
    ctx.clip();

    ctx.translate(x, y);
    ctx.rotate(tangentAngle);

    if (this.aitQuestionType === 'text') {
      let displayText = item.text || '?';

      // Define maximum characters per line
      const maxChars = 10;
      let line1 = displayText;
      let line2 = '';

      if (displayText.length > maxChars) {
        const spaceIndex = displayText.indexOf(' ', maxChars / 2);
        if (spaceIndex > 0 && spaceIndex < displayText.length) {
          line1 = displayText.substring(0, spaceIndex);
          line2 = displayText.substring(spaceIndex + 1);
        }
        // A long single word stays in one piece - the font shrinks to fit it instead.
      }

      const longestLine = Math.max(line1.length, line2.length, 3);
      const fontPx = Math.max(8, Math.min(this.wheelRadius * 0.072, arcLen / (longestLine * 0.78)));
      ctx.font = `bold ${Math.round(fontPx)}px Arial`;
      ctx.fillStyle = 'white';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (line2) {
        ctx.fillText(line1, 0, -fontPx * 0.65);
        ctx.fillText(line2, 0, fontPx * 0.65);
      } else {
        ctx.fillText(displayText, 0, 0);
      }
    } else if (this.aitQuestionType === 'audio') {
      // Every segment shows the same speaker glyph (sound has no per-segment visual) -
      // the actual item is only revealed once the wheel lands and the quiz card plays it.
      if (this.audioIconImg) {
        ctx.drawImage(this.audioIconImg, -glyph / 2, -glyph / 2, glyph, glyph);
      } else {
        ctx.font = `${Math.round(glyph * 0.7)}px Arial`;
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🔊', 0, 0);
      }
    } else {
      if (item.image && item.id && this.images.has(item.id)) {
        const img = this.images.get(item.id)!;
        ctx.drawImage(img, -glyph / 2, -glyph / 2, glyph, glyph);
      } else {
        ctx.font = 'bold 24px Arial';
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', 0, 0);
      }
    }

    ctx.restore();
  }

  // Draw center circle
  ctx.beginPath();
  ctx.arc(this.centerX, this.centerY, 50, 0, 2 * Math.PI);
  ctx.fillStyle = '#333';
  ctx.fill();

  // Red arrow at the top
  ctx.beginPath();
  ctx.moveTo(this.centerX - 20, this.centerY - this.wheelRadius - 30);
  ctx.lineTo(this.centerX, this.centerY - this.wheelRadius - 10);
  ctx.lineTo(this.centerX + 20, this.centerY - this.wheelRadius - 30);
  ctx.closePath();
  ctx.fillStyle = 'red';
  ctx.fill();

  return true;
}

  private loadImageForItem(item: Item) {
    if (!item.id || !item.image) return;
    this.imageLoadQueue.add(item.id);
    const img = new Image();
    const url = URL.createObjectURL(item.image);
    this.objectUrls.push(url);
    img.onload = () => {
      if (this.destroyed) return;
      this.images.set(item.id!, img);
      this.imageLoadQueue.delete(item.id!);
      this.drawWheel();
      this.cdr.detectChanges();
    };
    img.src = url;
  }

  private loadAudioIcon() {
    const img = new Image();
    img.onload = () => {
      if (this.destroyed) return;
      this.audioIconImg = img;
      this.drawWheel();
    };
    img.src = 'assets/images/book/audio.png';
  }

  // Stops on click to avoid also toggling the flip-card behind it.
  onAudioFaceClick(event: Event, item: Item | null | undefined) {
    event.stopPropagation();
    if (item?.audio) this.playTrackedAudio(item.audio);
  }

  private playTrackedAudio(blob: Blob) {
    this.trackedAudio.play(blob);
  }

  private stopActiveAudio() {
    this.trackedAudio.stop();
  }

  toggleCardFlip() {
    if (!this.hasFlipBack) return;
    this.isFlipped = !this.isFlipped;
    this.cdr.detectChanges();
  }

  private playSound(sound: HTMLAudioElement | null) {
    if (sound) {
      sound.currentTime = 0;
      sound.play().catch(e => console.debug('Sound error:', e));
    }
  }

  private setGameTimeout(callback: () => void, delay: number): ReturnType<typeof setTimeout> {
    return this.timers.set(callback, delay);
  }

  private clearPendingTimers() {
    this.timers.clear();
  }

spin() {
  if (this.spinning || this.awaitingQuiz || this.currentItems.length === 0 || this.gameFinished || this.victoryPending) return;
  this.playSound(this.spinSound);
  this.spinning = true;
  this.cdr.detectChanges();

  const count = this.currentItems.length;
  const segmentAngle = (2 * Math.PI) / count;

  // --- Pick a random segment (by index) as the target ---
  const targetIndex = Math.floor(Math.random() * count);
  const landedItem = this.currentItems[targetIndex];
  this.selectedItem = landedItem;

  // --- Calculate the target rotation so that the center of that segment aligns with the arrow (top, angle -PI/2) ---
  // The world angle of the segment's center = segmentCenterWorld = targetIndex * segmentAngle + segmentAngle/2 + rotation
  // We want that to equal arrowAngle (-PI/2) modulo 2π
  // => rotation_target = arrowAngle - (targetIndex * segmentAngle + segmentAngle/2) (mod 2π)
  let targetRotation = -Math.PI / 2 - (targetIndex * segmentAngle + segmentAngle / 2);
  targetRotation = ((targetRotation % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

  // --- Ensure we spin forward at least several full turns ---
  const currentRotation = this.rotation;
  // Unwrap currentRotation to a reference (we'll add full turns)
  let delta = targetRotation - currentRotation;
  // Add enough full rotations to make the total spin at least 10π (5 full turns) but not more than 20π
  const minExtraRotations = 5; // 5 full turns
  let turns = Math.ceil((minExtraRotations * 2 * Math.PI - delta) / (2 * Math.PI));
  if (turns < 0) turns = 0;
  const totalDelta = delta + turns * 2 * Math.PI;

  const start = performance.now();
  const duration = 4000;
  const startRotation = this.rotation;

  const animate = (time: number) => {
    if (this.destroyed) return;
    const elapsed = time - start;
    const progress = Math.min(elapsed / duration, 1);
    // Use a smooth ease-out
    const easeOut = 1 - Math.pow(1 - progress, 3);
    this.rotation = startRotation + totalDelta * easeOut;
    this.drawWheel();

    if (progress < 1) {
      this.spinFrameId = requestAnimationFrame(animate);
    } else {
      this.spinFrameId = null;
      this.spinning = false;
      // Show quiz (answer options) or the simple OK/Oops confirm, depending on the setting.
      const canShowQuiz = !this.forceSimpleMode && this.buildQuizOptions();
      // For the next second the wheel is still, but the quiz isn't up yet: block a new
      // spin or an elimination so they can't run against the item that just landed.
      this.awaitingQuiz = true;
      this.setGameTimeout(() => {
        this.awaitingQuiz = false;
        this.simpleConfirmMode = !canShowQuiz;
        this.isFlipped = false;
        this.keyboardSelectedOptionIndex = 0;
        this.showQuiz = true;
        this.quizOverlayVisible = true;
        this.cdr.detectChanges();
      }, 1000);
    }
  };
  this.spinFrameId = requestAnimationFrame(animate);
}
private eliminateSilently(item: Item) {
  const idx = this.currentItems.findIndex(i => i.id === item.id);
  if (idx !== -1) {
    this.currentItems.splice(idx, 1);
    this.playSound(this.collectSound);  // or a different short sound
    this.drawWheel();
    this.cdr.detectChanges();
  }
}

private buildQuizOptions(): boolean {
  if (!this.selectedItem) return false;
  const optionsType = this.aitOptionsType;
  if (!itemHasAitContent(this.selectedItem, optionsType)) return false;

  // --- Filter candidates that actually have the content type the options need
  const candidates = this.items.filter(item =>
    item.id !== this.selectedItem!.id && itemHasAitContent(item, optionsType)
  );

  // --- Deduplicate candidates by that content (and never let one repeat the correct answer's content)
  const selectedKey = aitContentKey(this.selectedItem, optionsType);
  const uniqueCandidates: Item[] = [];
  const seen = new Set<string>([selectedKey]);
  for (const cand of candidates) {
    const key = aitContentKey(cand, optionsType);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueCandidates.push(cand);
  }

  // --- Shuffle unique candidates
  for (let i = uniqueCandidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [uniqueCandidates[i], uniqueCandidates[j]] = [uniqueCandidates[j], uniqueCandidates[i]];
  }

  const distractors = uniqueCandidates.slice(0, Math.min(2, uniqueCandidates.length));
  if (!distractors.length) return false; // no valid distractors

  // --- Build and shuffle options
  let options = [this.selectedItem, ...distractors];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  this.quizOptions = options;
  this.keyboardSelectedOptionIndex = 0;
  return true;
}
  // new flag for the 3‑second effect

onQuizAnswer(selected: Item) {
  if (!this.showQuiz || !this.selectedItem || this.quizAnswerLocked || this.gameFinished) return;
  if (selected.id === this.selectedItem.id) {
    this.quizAnswerLocked = true;
    this.fadeOutOptionIds.clear();
    for (const opt of this.quizOptions) {
      if (opt.id !== selected.id && opt.id !== undefined) {
        this.fadeOutOptionIds.add(opt.id);
      }
    }
    this.cdr.detectChanges();

    const el = document.querySelector(`[data-opt-id="${selected.id}"]`);
    el?.classList.add('correct-flash');
    this.playSound(this.collectSound);
    
    // Start 2.5‑second dissolve effect
    this.eliminationLong = true;
    this.cdr.detectChanges();

    // Wait for the effect to finish (2.5 seconds) then eliminate the segment
    this.setGameTimeout(() => {
      const idx = this.currentItems.findIndex(i => i.id === this.selectedItem?.id);
      if (idx !== -1) this.currentItems.splice(idx, 1);
      this.showQuiz = false;
      this.quizOverlayVisible = false;
      this.isFlipped = false;
      this.stopActiveAudio();
      this.selectedItem = null;
      this.fadeOutOptionIds.clear();
      this.quizAnswerLocked = false;
      this.drawWheel();
      this.queueVictoryIfDone();

      // Remove the dissolve effect slightly after redraw
      this.setGameTimeout(() => {
        this.eliminationLong = false;
        this.cdr.detectChanges();
      }, 50);
    }, 1500);
  } else {
    // wrong answer handling – unchanged
    this.playSound(this.buzzSound);
    const el = document.querySelector(`[data-opt-id="${selected.id}"]`);
    el?.classList.add('shake');
    this.setGameTimeout(() => el?.classList.remove('shake'), 500);
  }
}

  isKeyboardOptionSelected(index: number): boolean {
    return !this.simpleConfirmMode && this.showQuiz && this.keyboardSelectedOptionIndex === index && !this.quizAnswerLocked;
  }

  @HostListener('window:keydown', ['$event'])
  onWindowKeyDown(event: KeyboardEvent) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.loading || isTypingTarget(event)) return;

    if (this.showQuiz) {
      this.handleQuizKey(event);
      return;
    }

    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        if (this.gameFinished) {
          this.resetGame();
        } else {
          this.spin();
        }
        break;
      default:
        this.handleWheelShortcut(event);
        break;
    }
  }

  private handleWheelShortcut(event: KeyboardEvent) {
    switch (event.key.toLowerCase()) {
      case 'e':
        event.preventDefault();
        this.eliminate();
        break;
      case 'r':
        if (!event.shiftKey) break;
        event.preventDefault();
        this.resetGame();
        break;
    }
  }

  private handleQuizKey(event: KeyboardEvent) {
    if (this.simpleConfirmMode) {
      this.handleSimpleConfirmKey(event);
      return;
    }

    const digit = this.getKeyboardDigit(event);
    if (digit !== null) {
      const optionIndex = Number(digit) - 1;
      if (optionIndex >= 0 && optionIndex < this.quizOptions.length) {
        event.preventDefault();
        this.keyboardSelectedOptionIndex = optionIndex;
        this.onQuizAnswer(this.quizOptions[optionIndex]);
      }
      return;
    }

    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        this.moveKeyboardOption(-1);
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        this.moveKeyboardOption(1);
        break;
      case 'Enter':
        event.preventDefault();
        this.onQuizAnswer(this.quizOptions[this.keyboardSelectedOptionIndex]);
        break;
    }
  }

  private handleSimpleConfirmKey(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    if (event.key === 'Enter' || key === 'o' || key === '1') {
      event.preventDefault();
      this.onConfirmOk();
      return;
    }

    if (event.key === 'Escape' || key === 'x' || key === '2') {
      event.preventDefault();
      this.onConfirmOops();
    }
  }

  private moveKeyboardOption(direction: number) {
    if (this.quizOptions.length === 0) return;
    const count = this.quizOptions.length;
    this.keyboardSelectedOptionIndex = (this.keyboardSelectedOptionIndex + direction + count) % count;
    this.cdr.detectChanges();
  }

  private getKeyboardDigit(event: KeyboardEvent): string | null {
    return /^[1-9]$/.test(event.key) ? event.key : null;
  }

  onConfirmOk() {
    if (!this.selectedItem || this.gameFinished || this.eliminationLong) return;
    this.playSound(this.collectSound);
    this.eliminationLong = true;
    this.cdr.detectChanges();
    this.confirmTimerId = this.setGameTimeout(() => {
      this.confirmTimerId = null;
      const idx = this.currentItems.findIndex(i => i.id === this.selectedItem?.id);
      if (idx !== -1) this.currentItems.splice(idx, 1);
      this.showQuiz = false;
      this.quizOverlayVisible = false;
      this.simpleConfirmMode = false;
      this.isFlipped = false;
      this.stopActiveAudio();
      this.selectedItem = null;
      this.drawWheel();
      this.queueVictoryIfDone();
      this.setGameTimeout(() => { this.eliminationLong = false; this.cdr.detectChanges(); }, 50);
    }, 1500);
  }

  onConfirmOops() {
    if (!this.simpleConfirmMode) return;
    this.playSound(this.buzzSound);
    this.showQuiz = false;
    this.quizOverlayVisible = false;
    this.simpleConfirmMode = false;
    this.isFlipped = false;
    this.stopActiveAudio();
    this.selectedItem = null;
    this.cdr.detectChanges();
  }

  // Direct elimination (same as old eliminate button)
  eliminate() {
    if (this.showQuiz || this.gameFinished || this.victoryPending || this.spinning || this.awaitingQuiz) return; // do not eliminate during quiz or an in-flight spin
    const count = this.currentItems.length;
    if (count === 0) return;
    this.playSound(this.collectSound);
    const angle = (2 * Math.PI) / count;
    let rawAngle = this.rotation % (2 * Math.PI);
    if (rawAngle < 0) rawAngle += 2 * Math.PI;
    const index = Math.floor((3 * Math.PI / 2 - rawAngle + 2 * Math.PI) % (2 * Math.PI) / angle);
    if (index >= 0 && index < this.currentItems.length) {
      this.currentItems.splice(index, 1);
      this.drawWheel();
      this.queueVictoryIfDone();
      this.cdr.detectChanges();
    }
  }

  resetGame() {
    if (this.showQuiz) return;
    // Drop a quiz that was about to open for the item that had just landed.
    this.awaitingQuiz = false;
    this.clearPendingTimers();
    if (this.spinFrameId !== null) {
      cancelAnimationFrame(this.spinFrameId);
      this.spinFrameId = null;
    }
    this.spinning = false;
    this.clearVictoryTimeout();
    this.gameFinished = false;
    this.currentItems = this.playableItems();
    this.rotation = 0;
    this.selectedItem = null;
    this.simpleConfirmMode = false;
    this.quizOverlayVisible = false;
    this.fadeOutOptionIds.clear();
    this.quizAnswerLocked = false;
    this.eliminationLong = false;
    this.isFlipped = false;
    this.stopActiveAudio();
    this.drawWheel();
    this.cdr.detectChanges();
  }

  private queueVictoryIfDone() {
    if (this.currentItems.length !== 0 || this.gameFinished || this.victoryPending || this.items.length === 0) {
      return;
    }

    this.victoryPending = true;
    this.victoryTimeoutId = this.setGameTimeout(() => {
      this.playSound(this.rewardSound);
      this.gameFinished = true;
      this.victoryPending = false;
      this.victoryTimeoutId = null;
      this.cdr.detectChanges();
    }, 450);
  }

  private clearVictoryTimeout() {
    if (this.victoryTimeoutId) {
      clearTimeout(this.victoryTimeoutId);
      this.victoryTimeoutId = null;
    }
    this.victoryPending = false;
  }

  onMenuAction(action: string) {
    if (action === 'activity') this.router.navigate(['/topics', this.topicId, 'activities']);
    else if (action === 'startover') this.resetGame();
    this.cdr.detectChanges();
  }

  imageUrl(blob: Blob, itemId: number): string {
  if (!this.imageUrls.has(itemId)) {
    const url = URL.createObjectURL(blob);
    this.imageUrls.set(itemId, url);
    this.objectUrls.push(url);
  }
  return this.imageUrls.get(itemId)!;
}

trackByOptionId(index: number, item: Item): number | string {
  return item.id ?? item.text ?? index;
}
}

import { Component, OnInit, OnDestroy, ChangeDetectorRef, HostListener } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { db, Item } from '../../core/db.model';
import { showAppNotification } from '../../core/notification';
import { LanguageService } from '../../core/language';
import { StarPillComponent } from '../../shared/star-pill';
import { GameKeyboardShortcut, GameKeyboardHelpComponent } from '../../shared/game-keyboard-help';
import { AitType } from '../../shared/ait-selector';
import { aitContentKey, itemHasAitContent, parseAitOrder } from '../../shared/ait-content';
import { TrackedAudio, isTypingTarget, TimerBag } from './game-utils';
import { CommonModule } from '@angular/common';
import { GameFinishOverlayComponent } from '../../shared/game-finish-overlay';
import { SandwichMenuComponent } from '../../shared/sandwich-menu';
import { TranslatePipe } from '../../shared/translate-pipe';
import { gameSound } from '../../core/game-sound';

interface Question {
  correctItem: Item;
  options: Item[];
}

@Component({
  selector: 'app-test-abc',
  imports: [CommonModule, StarPillComponent, GameFinishOverlayComponent, GameKeyboardHelpComponent, SandwichMenuComponent, TranslatePipe],
  templateUrl: './test-abc.html',
  styleUrls: ['./test-abc.css']
})
export class TestAbcComponent implements OnInit, OnDestroy {
  isFlipped = false;
  topicId!: number;
  items: Item[] = [];
  questions: Question[] = [];
  currentIndex = 0;
  score = 0;
  answered = false;
  gameFinished = false;
  loading = true;
  // Default preserves the old reverseMode=false behavior: question=text, options=image.
  aitOrder: AitType[] = ['text', 'image'];
  selectedOptionId: number | null = null;
  selectedCorrect = false;
  keyboardSelectedOptionIndex = 0;
  answeredQuestions = new Map<number, number>();
  private missedQuestions = new Set<number>();
  fadeOutOptionIds = new Set<number>();
  keyboardHintsVisible = false;
  keyboardShortcuts: GameKeyboardShortcut[] = [
    { key: 'Space', action: 'Play question audio' },
    { key: 'F', action: 'Flip question card' },
    { key: '1 / 2 / 3', action: 'Choose an answer' },
    { key: '← ↑ ↓ →', action: 'Move answer highlight' },
    { key: 'Enter', action: 'Choose highlighted answer' },
    { key: 'B / N', action: 'Previous or next question' },
    { key: 'Shift + R', action: 'Start over' }
  ];

  private correctSound: HTMLAudioElement | null = null;
  private buzzSound: HTMLAudioElement | null = null;
  private winSound: HTMLAudioElement | null = null;
  private captureSound: HTMLAudioElement | null = null;
  private trackedAudio = new TrackedAudio();
  private timers = new TimerBag(() => this.destroyed);
  private destroyed = false;

  private objectUrls: string[] = [];
  private imageUrls = new Map<number, string>();

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private cdr: ChangeDetectorRef,
    private langService: LanguageService
  ) {}

  // 1st pick: the question face (and the flip-card front, when a back is also picked).
  // Last pick (when 2-3 are chosen): what the answer options show. With exactly 3 picked,
  // the middle one shows on the flip side of the question card.
  get aitQuestionType(): AitType {
    return this.aitOrder[0] ?? 'text';
  }

  get aitBackType(): AitType | null {
    return this.aitOrder.length === 3 ? this.aitOrder[1] : null;
  }

  get aitOptionsType(): AitType {
    return this.aitOrder[this.aitOrder.length - 1] ?? this.aitQuestionType;
  }

  get hasFlipBack(): boolean {
    return this.aitBackType !== null;
  }

  async ngOnInit() {
    const idParam = this.route.snapshot.paramMap.get('id') ?? this.route.parent?.snapshot.paramMap.get('id');
    this.topicId = Number(idParam);
    this.aitOrder = parseAitOrder(this.route.snapshot.queryParams['ait'], ['text', 'image']);

    try {
      let allItems = await db.items.where('topicId').equals(this.topicId).sortBy('order');
      if (allItems.length < 2) { // minimum 2 items for a question (correct + 1 distractor)
        const msg = this.langService.translate('testAbcNeedThreeItems');
        showAppNotification(msg, 'error');
        this.router.navigate(['/topics', this.topicId, 'activities']);
        return;
      }

      const questionType = this.aitQuestionType;
      const optionsType = this.aitOptionsType;
      // Each correct item needs both its own question content and its own options
      // content, so it never shows up as a blank "?" when it's rendered as an option.
      const eligibleItems = allItems.filter(item =>
        itemHasAitContent(item, questionType) && itemHasAitContent(item, optionsType)
      );
      if (eligibleItems.length < 2) {
        showAppNotification(this.langService.translate('testAbcNeedMatchingItems'), 'error');
        this.router.navigate(['/topics', this.topicId, 'activities']);
        return;
      }
      this.items = eligibleItems;

      this.correctSound = gameSound('assets/sound/collect.mp3');
      this.correctSound.load();
      this.buzzSound = gameSound('assets/sound/try-again.wav');
      this.buzzSound.load();
      this.winSound = gameSound('assets/sound/reward-reveal.mp3');
      this.winSound.load();
      this.captureSound = gameSound('assets/sound/capture.mp3');
      this.captureSound.load();

      this.buildQuestions();
    } catch (error) {
      console.error('Failed to load items', error);
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.clearFeedbackTimers();
    this.stopActiveAudio();
    this.objectUrls.forEach(url => URL.revokeObjectURL(url));
    this.imageUrls.clear();
    [this.correctSound, this.buzzSound, this.winSound, this.captureSound].forEach(s => s?.pause());
  }

  private buildQuestions() {
    this.clearFeedbackTimers();
    this.stopActiveAudio();
    this.questions = [];

    for (const correct of this.items) {
      const distractors = this.getDistinctDistractors(correct);
      if (distractors.length === 0) continue; // skip if no distractor

      let options = [correct, ...distractors];
      // Shuffle options
      for (let i = options.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [options[i], options[j]] = [options[j], options[i]];
      }
      this.questions.push({ correctItem: correct, options });
    }

    if (this.questions.length === 0) {
      showAppNotification(this.langService.translate('testAbcInsufficientVariety'), 'error');
      this.router.navigate(['/topics', this.topicId, 'activities']);
      return;
    }

    // Shuffle questions order
    for (let i = this.questions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.questions[i], this.questions[j]] = [this.questions[j], this.questions[i]];
    }
    this.answeredQuestions.clear();
    this.missedQuestions.clear();
    this.currentIndex = 0;
    this.isFlipped = false;
    this.score = 0;
    this.answered = false;
    this.gameFinished = false;
    this.selectedOptionId = null;
    this.selectedCorrect = false;
    this.keyboardSelectedOptionIndex = 0;
    this.fadeOutOptionIds.clear();
    this.cdr.detectChanges();
  }

private getDistinctDistractors(correct: Item): Item[] {
  const optionsType = this.aitOptionsType;
  const candidates = this.items.filter(item => item.id !== correct.id);

  // Deduplicate by the options content (and never repeat the correct answer's own content)
  const correctKey = aitContentKey(correct, optionsType);
  const uniqueCandidates: Item[] = [];
  const seen = new Set<string>([correctKey]);
  for (const cand of candidates) {
    const key = aitContentKey(cand, optionsType);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueCandidates.push(cand);
  }

  // Shuffle
  for (let i = uniqueCandidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [uniqueCandidates[i], uniqueCandidates[j]] = [uniqueCandidates[j], uniqueCandidates[i]];
  }

  // Take up to two distractors
  return uniqueCandidates.slice(0, 2);
}

  onOptionClick(selectedItem: Item) {
    if (this.answeredQuestions.has(this.currentIndex) || this.gameFinished) return;
    this.keyboardSelectedOptionIndex = Math.max(0, this.questions[this.currentIndex]?.options.indexOf(selectedItem) ?? 0);
    const currentQ = this.questions[this.currentIndex];
    const isCorrect = selectedItem.id === currentQ.correctItem.id;

    if (isCorrect) {
      this.playSound(this.correctSound);
      // Only a first-try correct answer scores; a question that took several tries doesn't.
      if (!this.missedQuestions.has(this.currentIndex)) this.score++;
      this.selectedOptionId = selectedItem.id ?? null;
      this.selectedCorrect = true;
      this.answered = true;
      if (selectedItem.id !== undefined) {
        this.answeredQuestions.set(this.currentIndex, selectedItem.id);
      }
      // Fade out wrong answers
      this.fadeOutOptionIds.clear();
      for (const opt of currentQ.options) {
        if (opt.id !== selectedItem.id && opt.id !== undefined) {
          this.fadeOutOptionIds.add(opt.id);
        }
      }
      this.cdr.detectChanges();

      // No moving on by itself: the answer stays shown and Next glows for the teacher. Only the
      // last answer leads on to the win screen.
      if (this.answeredQuestions.size >= this.questions.length) {
        this.setFeedbackTimeout(() => {
          this.gameFinished = true;
          this.playSound(this.winSound);
          this.cdr.detectChanges();
        }, 2000);
      }
    } else {
      this.missedQuestions.add(this.currentIndex);
      this.playSound(this.buzzSound);
      const el = document.querySelector(`[data-opt-id="${selectedItem.id}"]`);
      el?.classList.add('shake');
      this.setFeedbackTimeout(() => el?.classList.remove('shake'), 500);
    }
    this.cdr.detectChanges();
  }

  /** This one is answered and others are left: Next glows (and works even on the last one). */
  get nextReady(): boolean {
    return this.answeredQuestions.has(this.currentIndex) && this.answeredQuestions.size < this.questions.length;
  }

  nextQuestion() {
    this.clearFeedbackTimers();
    this.stopActiveAudio();
    if (this.currentIndex + 1 < this.questions.length) {
      this.currentIndex++;
      this.isFlipped = false;
      this.answered = false;
      this.keyboardSelectedOptionIndex = 0;
      // Restore previous selection if this question was already answered
      const answeredItemId = this.answeredQuestions.get(this.currentIndex);
      if (answeredItemId) {
        this.selectedOptionId = answeredItemId;
        this.selectedCorrect = true;
        this.fadeOutOptionIds.clear();
        const q = this.questions[this.currentIndex];
        for (const opt of q.options) {
          if (opt.id !== answeredItemId && opt.id !== undefined) {
            this.fadeOutOptionIds.add(opt.id);
          }
        }
      } else {
        this.selectedOptionId = null;
        this.selectedCorrect = false;
        this.fadeOutOptionIds.clear();
      }
    } else {
      const firstUnanswered = this.findFirstUnansweredQuestion();
      if (firstUnanswered !== -1) {
        this.currentIndex = firstUnanswered;
        this.answered = false;
        this.selectedOptionId = null;
        this.selectedCorrect = false;
        this.keyboardSelectedOptionIndex = 0;
        this.fadeOutOptionIds.clear();
      }
    }
    this.cdr.detectChanges();
  }

  private findFirstUnansweredQuestion(): number {
    for (let i = 0; i < this.questions.length; i++) {
      if (!this.answeredQuestions.has(i)) return i;
    }
    return -1;
  }

  previousQuestion() {
    this.clearFeedbackTimers();
    this.stopActiveAudio();
    if (this.currentIndex > 0) {
      this.currentIndex--;
      this.isFlipped = false;
      this.answered = false;
      this.keyboardSelectedOptionIndex = 0;
      const answeredItemId = this.answeredQuestions.get(this.currentIndex);
      if (answeredItemId) {
        this.selectedOptionId = answeredItemId;
        this.selectedCorrect = true;
        this.fadeOutOptionIds.clear();
        const q = this.questions[this.currentIndex];
        for (const opt of q.options) {
          if (opt.id !== answeredItemId && opt.id !== undefined) {
            this.fadeOutOptionIds.add(opt.id);
          }
        }
      } else {
        this.selectedOptionId = null;
        this.selectedCorrect = false;
        this.fadeOutOptionIds.clear();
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

  imageUrl(blob: Blob, itemId: number): string {
    if (!this.imageUrls.has(itemId)) {
      const url = URL.createObjectURL(blob);
      this.imageUrls.set(itemId, url);
      this.objectUrls.push(url);
    }
    return this.imageUrls.get(itemId)!;
  }

  trackByOptionId(index: number, option: Item): number | string {
    return option.id ?? option.text ?? index;
  }

  isKeyboardOptionSelected(index: number): boolean {
    return !this.gameFinished &&
      !this.answeredQuestions.has(this.currentIndex) &&
      this.keyboardSelectedOptionIndex === index;
  }

  @HostListener('window:keydown', ['$event'])
  onWindowKeyDown(event: KeyboardEvent) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.loading || isTypingTarget(event)) return;

    const key = event.key.toLowerCase();
    if (this.gameFinished) {
      if (key === 'r') {
        event.preventDefault();
        this.resetGame();
      }
      return;
    }

    const digit = this.getKeyboardDigit(event);
    if (digit !== null) {
      const optionIndex = Number(digit) - 1;
      if (this.selectKeyboardOption(optionIndex)) {
        event.preventDefault();
      }
      return;
    }

    switch (event.key) {
      case ' ':
        event.preventDefault();
        this.playCurrentQuestionAudio();
        break;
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
        if (this.selectKeyboardOption(this.keyboardSelectedOptionIndex)) {
          event.preventDefault();
        }
        break;
      default:
        if (key === 'f') {
          event.preventDefault();
          this.toggleFlip();
        } else if (key === 'b') {
          event.preventDefault();
          this.previousQuestion();
        } else if (key === 'n') {
          event.preventDefault();
          this.nextQuestion();
        } else if (key === 'r' && event.shiftKey) {
          event.preventDefault();
          this.resetGame();
        }
        break;
    }
  }

  resetGame() {
    this.stopActiveAudio();
    this.buildQuestions();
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

  toggleFlip() {
    if (!this.hasFlipBack) return;
    this.stopActiveAudio();
    this.playSound(this.captureSound);
    this.isFlipped = !this.isFlipped;
  }

  // Stops on click to avoid also toggling the flip-card behind it.
  onAudioFaceClick(event: Event, item: Item | null | undefined) {
    event.stopPropagation();
    if (item?.audio) this.playTrackedAudio(item.audio);
  }

  // Whichever face is currently showing - front normally, back once flipped.
  get currentFaceType(): AitType {
    return this.isFlipped && this.aitBackType ? this.aitBackType : this.aitQuestionType;
  }

  private playCurrentQuestionAudio() {
    if (this.currentFaceType !== 'audio') return;
    const currentItem = this.questions[this.currentIndex]?.correctItem;
    if (currentItem?.audio) {
      this.playTrackedAudio(currentItem.audio);
    }
  }

  private moveKeyboardOption(direction: number) {
    const options = this.questions[this.currentIndex]?.options ?? [];
    if (!options.length || this.answeredQuestions.has(this.currentIndex)) return;
    this.keyboardSelectedOptionIndex = (this.keyboardSelectedOptionIndex + direction + options.length) % options.length;
    this.cdr.detectChanges();
  }

  private selectKeyboardOption(index: number): boolean {
    const options = this.questions[this.currentIndex]?.options ?? [];
    if (this.answeredQuestions.has(this.currentIndex) || index < 0 || index >= options.length) return false;
    this.keyboardSelectedOptionIndex = index;
    this.onOptionClick(options[index]);
    return true;
  }

  private getKeyboardDigit(event: KeyboardEvent): string | null {
    return /^[1-9]$/.test(event.key) ? event.key : null;
  }

  private playTrackedAudio(blob: Blob) {
    this.trackedAudio.play(blob);
  }

  private stopActiveAudio() {
    this.trackedAudio.stop();
  }

  private setFeedbackTimeout(callback: () => void, delay: number): ReturnType<typeof setTimeout> {
    return this.timers.set(callback, delay);
  }

  private clearFeedbackTimers() {
    this.timers.clear();
  }
}

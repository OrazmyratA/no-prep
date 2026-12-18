import { MARK_SIZE } from '../../../core/ai-topic/task-gaps';
import { iconLinkCount } from '../../../core/book-icon-links';
import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, HostListener, NgZone, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { LessonPackService } from '../../../core/ai-topic/lesson-pack.service';
import { AiChoicesService } from '../../../core/ai-topic/ai-choices';
import { PlatformService } from '../../../core/platform';
import { loadHtml2Canvas } from '../html2canvas-loader';
import { CREATOR_SHORTCUTS } from '../book-shortcuts';
import { getGuideDotNumber, getOrderedGuideDots } from '../guide-dot-order';
import { SwipeDirective } from '../../../shared/swipe.directive';
import { ConfirmationService } from '../../../shared/confirmation';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { BookLibraryService } from '../../../core/book-library';
import { PlatformFileService } from '../../../core/platform-file';
import { GuidePitchService } from '../../../core/guide-pitch';
import { AudioVoiceChange } from '../../../shared/audio-uploader';
import { audioPeaks, decodeAudioMono } from '../../../core/audio-wav';
import {
  AudioVoiceService,
  VOICE_LANGUAGES,
  getStoredVoiceLanguage,
  storeVoiceLanguage
} from '../../../core/audio-voice';
import { DbService } from '../../../core/db';
import { LanguageService } from '../../../core/language';
import { LeaderboardStateService } from '../../../core/leaderboard-state';
import { showAppNotification } from '../../../core/notification';
import { AiSpeakingRuntimeService, AiSpeakingRuntimeStatus } from '../../../core/ai-speaking-runtime';
import {
  BookElement,
  BookElementType,
  GuideAudioTrack,
  GuideTimelinePin,
  BookWorkbook,
  WorkbookLink,
  BookOperationProgress,
  BookPage,
  BookWordBank,
  BookWordBankOption,
  InteractiveBook,
  ProgressMapLesson,
  ProgressMapLessonPage,
  ProgressMapUnit,
  ProgressNavigationMode,
  TracingPart,
  TracingPoint,
  numberedPageCount,
  pageNumberAt
} from '../../../core/book.model';
import {
  getChoiceTaskBankId,
  getMatchTaskGroupId,
  getMatchTaskPairId,
  getMatchTaskSide,
  getPageWordBank
} from '../../../core/book-tasks';
import {
  getGuideTracks,
  getGuideTrackTrimRange,
  getOrderedGuidePins,
  isGuideTrackTrimmed
} from '../../../core/guide-timeline';
import {
  getOrderedTracingPoints,
  getValidTracingParts,
  isTracingElementUsable,
  OrderedTracingPoint
} from '../../../core/book-tracing';
import { GAMES } from '../../topics/games.config';
import { BookCreatorElementController } from './book-creator-element-controller';
import { BookCreatorTracingController, TracingSegmentHandle } from './book-creator-tracing-controller';
import { BookCreatorEditorSurfaceComponent } from './book-creator-editor-surface';
import { BookCreatorPageStripComponent } from './book-creator-page-strip';
import { AiPagesResult, BookCreatorGameController } from './book-creator-game-controller';
import { BookCreatorPresentationController } from './book-creator-presentation-controller';
import { PresentationService } from '../../../core/presentations';
import { PresentationLinkService } from '../../../core/presentation-links';
import { PresentationPickService } from '../../../core/presentation-pick';
import { BookCreatorLessonPlanController } from './book-creator-lesson-plan-controller';
import { BookCreatorTaskPrepController } from './book-creator-task-prep-controller';
import { BookCreatorGuideAudioController } from './book-creator-guide-audio-controller';
import { BookCreatorGuidePreviewController } from './book-creator-guide-preview-controller';
import { BookCreatorMarkController } from './book-creator-mark-controller';
import { BookCreatorMediaController } from './book-creator-media-controller';
import { BookCreatorNavigationController } from './book-creator-navigation-controller';
import { BookCreatorPageImportController } from './book-creator-page-import-controller';
import { BookCreatorPageSurfaceController } from './book-creator-page-surface-controller';
import { BookCreatorProgressMapController } from './book-creator-progress-map-controller';
import { BookCreatorSaveController } from './book-creator-save-controller';
import { BookCreatorSpeakingPreviewController } from './book-creator-speaking-preview-controller';
import { BookCreatorTaskPlacementController } from './book-creator-task-placement-controller';
import { BookCreatorTaskSettingsController } from './book-creator-task-settings-controller';
import { BookCreatorWorkbookLinkController, LinkedPageChip } from './book-creator-workbook-link-controller';
import { BookCreatorLayoutController } from './book-creator-layout-controller';
import { BookCreatorVirtualPageController } from './book-creator-virtual-page-controller';
import { BookCreatorLoadingController } from './book-creator-loading-controller';
import { AiPagesError } from './book-creator-game-controller';
import { AiTopicService } from '../../../core/ai-topic/ai-topic.service';
import { AiPageHandoffService } from '../../../core/ai-topic/ai-page-handoff.service';

/** Bars in a guide-dot track's loudness picture. */
const GUIDE_WAVE_BARS = 70;

interface GuideTrackWave {
  peaks: number[];
  duration: number;
}

@Component({
  selector: 'app-book-creator',
  standalone: false,
  templateUrl: './book-creator.html',
  styleUrls: ['./book-creator.css']
})
export class BookCreatorComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild(BookCreatorEditorSurfaceComponent) editorSurface?: BookCreatorEditorSurfaceComponent;
  @ViewChild(BookCreatorPageStripComponent) pageStripComponent?: BookCreatorPageStripComponent;

  get pageStripScrollElement(): HTMLElement | undefined {
    return this.pageStripComponent?.pageStripEl?.nativeElement;
  }

  get editorCanvas(): ElementRef<HTMLElement> | undefined {
    return this.editorSurface?.editorCanvas;
  }

  get editorCanvasShell(): ElementRef<HTMLElement> | undefined {
    return this.editorSurface?.editorCanvasShell;
  }

  get creatorDrawingCanvas(): ElementRef<HTMLCanvasElement> | undefined {
    return this.editorSurface?.creatorDrawingCanvas;
  }

  get swipeDir(): SwipeDirective | undefined {
    return this.editorSurface?.swipeDir;
  }

  book: InteractiveBook | null = null;
  selectedPageIndex = 0;
  selectedElementId: string | null = null;
  readonly minimumElementSizePercent = 0.2;
  pageStripOpen = false;
  pageStripCollapsed = false;
  inspectorOpen = false;
  inspectorCollapsed = false;
  readonly inspectorMinWidthPx = 260;
  readonly inspectorMaxWidthPx = 520;
  inspectorWidthPx = 292;
  private readonly inspectorWidthStorageKey = 'creatorInspectorWidthPx';
  private inspectorResizeState: { startClientX: number; startWidth: number } | null = null;
  loading = true;
  selectedPdfUrl = '';
  pageAspectRatio = '3 / 4';
  private lastPdfRenderKey: string | null = null;
  creatorZoom = 1;
  creatorCanvasWidthPx: number | null = null;
  creatorScreenshotting = false;
  creatorDrawMode = false;
  creatorHighlighterMode = false;
  creatorPenColor = '#2563eb';
  creatorPenWidth = 6;
  creatorHighlighterColor = '#fde047';
  creatorHighlighterWidth = 18;
  readonly creatorMarkColors = ['#111827', '#ef4444', '#2563eb', '#16a34a', '#f59e0b', '#a855f7', '#ec4899', '#ffffff'];
  get creatorPenColors() { return this.creatorMarkColors; }
  get creatorHighlighterColors() { return this.creatorMarkColors; }
  get creatorTextColors() { return this.creatorMarkColors; }
  creatorTextMode = false;
  creatorTextColor = '#111827';
  activeCreatorTextInput: { x: number; y: number; width: number; height: number; value: string; color: string } | null = null;
  pageJumpValue = '1';
  activePageSource: 'main' | 'workbook' = 'main';
  activeWorkbookId: string | null = null;
  selectedWorkbookPageIndex = 0;
  linkingMainPageId: string | null = null;
  /** The student book page the teacher left through a linked-workbook-page button (for "Back"). */
  linkReturnPageIndex: number | null = null;
  progress$: Observable<BookOperationProgress | null>;
  games = GAMES;
  isDirty = false;
  canSwitchBook = async (): Promise<boolean> => this.confirmSaveBeforeLeaving();
  previewGuideElementId: string | null = null;
  previewBubbleText = '';
  previewOwlImage = 'assets/gifs/owl-corner.webp';
  previewGuideImageUrl = '';
  previewGuideX = 0.5;
  previewGuideY = 0.5;
  previewGuideCurrentTime = 0;
  previewGuideDuration = 0;
  previewGuidePaused = true;
  recordingGuideElementId: string | null = null;
  // Keyboard-shortcut cheat sheet (opened from the top bar or with ?).
  readonly shortcutSections = CREATOR_SHORTCUTS;
  shortcutHelpOpen = false;
  // Teacher guide dot text-to-speech (same voices/languages as the audio uploader).
  readonly voiceLanguages = VOICE_LANGUAGES;
  guideSpeechPanelOpen = false;
  guideSpeechText = '';
  guideSpeechLanguage = getStoredVoiceLanguage();
  generatingGuideSpeech = false;
  // Which voice made the last guide speech clip, for the "Voice: …" line (translation key).
  guideSpeechMadeWithKey = '';
  requestingMicPermission = false;
  savingRecording = false;
  selectedGuideTrackId: string | null = null;
  selectedGuidePinId: string | null = null;
  placingGuidePin = false;
  placingTextTask = false;
  placingChoiceTask = false;
  placingCircleTask = false;
  placingMatchTask = false;
  placingTracingTask = false;
  pendingMarkerPlacement: {
    type: BookElementType;
    data: Record<string, unknown>;
    width: number;
    height: number;
    onPlaced?: (element: BookElement) => void;
  } | null = null;
  tracingPlacementElementId: string | null = null;
  activeTracingPartId: string | null = null;
  tracingPreviewPoint: { x: number; y: number } | null = null;
  speakingPreviewElementId: string | null = null;
  speakingPreviewStatus: AiSpeakingRuntimeStatus | null = null;
  checkingSpeakingPreview = false;
  private speakingPreviewToken = 0;
  readonly speakingPromptExample = `Title:
Daily routines speaking practice

Role:
You are a friendly English speaking teacher.

Topic:
Daily routines and what the learner did yesterday.

Learner level:
Beginner / A1

Correction feedback:
Choose one line below and delete the other two.
During the conversation - correct mistakes briefly as we talk, then keep going with a question.
At the end - do not correct during the conversation; when we finish, give one short spoken piece of feedback (one thing done well, one thing to improve).
Off - do not give correction feedback.

Goal:
Help the learner speak naturally in full sentences about yesterday and tomorrow.

Vocabulary:
yesterday, went, played, friend, school, favorite, tomorrow

Conversation style:
Friendly, patient, natural, and encouraging.

Instructions:
Have a real conversation, not a fixed quiz.
Ask short follow-up questions when useful.
Do not force the questions in a strict order.
Encourage the learner to add more detail.
If the learner asks for help, give a short example.
Keep the conversation in English unless a simple explanation is needed.
Continue until the learner finishes the conversation.

Example answer:
Yesterday I went to school. I played football with my friends.
My favorite part was playing outside.
Tomorrow I will help my mom.`;
  activeChoiceWordBankId: string | null = null;
  activeMatchGroupId: string | null = null;
  pendingMatchEndpointId: string | null = null;
  readonly virtualThumbBuffer = 8;
  private readonly maxUndoSnapshotBytes = 20_000_000;
  private readonly maxUndoHistoryBytes = 120_000_000;
  creatorThumbScrollTop = 0;
  creatorThumbViewportHeight = 720;
  creatorThumbItemHeight = 170;
  private routeSubscription?: Subscription;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private pendingHistorySnapshot = '';
  private historyCaptureActive = false;
  private historyLimitWarningShown = false;
  private assetUrlCache = new Map<string, string>();
  /**
   * Cache-busting version on the PDF addresses. It changes only when the PDF itself may have
   * changed (the book loaded, a PDF replaced, added or inserted), never on a normal save: the
   * book's updatedAt used to be the version, so every save re-opened the whole PDF and
   * re-drew every page — the white pages teachers saw right after saving.
   */
  pdfVersion = '';

  /** A new PDF may be on disk under the same path: make every page load it afresh. */
  markPdfChanged(): void {
    this.pdfVersion = this.book?.updatedAt || String(Date.now());
  }
  private bypassUnsavedGuard = false;
  private copiedElement: BookElement | null = null;
  private copiedWordBank: BookWordBank | null = null;
  private activePreviewAudio: HTMLAudioElement | null = null;
  private previewPitchCleanup: (() => void) | null = null;
  // Retunes the playing preview without rebuilding its audio graph (null until a pitch node exists).
  private previewPitchSetter: ((semitones: number) => void) | null = null;
  private previewPitchRestartTimer: number | null = null;
  private previewToken = 0;
  private guideTrackSeekTimes: Record<string, number> = {};
  /** Loudness bars per recording file; null while reading or when the file can't be read. */
  private readonly guideTrackWaves = new Map<string, GuideTrackWave | null>();
  previewGuideTrackId: string | null = null;
  private timelinePinDragState: {
    elementId: string;
    trackId: string;
    pinId: string;
    left: number;
    width: number;
    duration: number;
  } | null = null;
  private guideTrackSeekDragState: {
    elementId: string;
    trackId: string;
    left: number;
    width: number;
    duration: number;
  } | null = null;
  private guideTrimDragState: {
    elementId: string;
    trackId: string;
    edge: 'start' | 'end';
    left: number;
    width: number;
    duration: number;
  } | null = null;
  private pagePinDragState: {
    elementId: string;
    pinId: string;
  } | null = null;
  tracingPointDragState: {
    elementId: string;
    partId: string;
    pointId: string;
  } | null = null;
  private taskDrawState: {
    elementId: string;
    startX: number;
    startY: number;
    type: 'textTask' | 'choiceTask' | 'circleTask';
  } | null = null;
  private creatorInkState: {
    kind: 'ink' | 'highlighter';
    points: { x: number; y: number }[];
  } | null = null;
  private lastTaskDrawAt = 0;
  private creatorInteractionFrame = 0;
  private guidePinDragFrame = 0;
  private pendingGuidePinPointer: { x: number; y: number } | null = null;
  private tracingPointDragFrame = 0;
  pendingTracingPointPointer: { x: number; y: number } | null = null;
  private lastEditorWheelAt = 0;
  private dragState: {
    mode: 'move' | 'resize';
    elementId: string;
    startClientX: number;
    startClientY: number;
    startPointerX: number;
    startPointerY: number;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    canvasWidth: number;
    canvasHeight: number;
  } | null = null;
  get isDragging(): boolean { return !!this.dragState; }

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    public bookLibrary: BookLibraryService,
    private db: DbService,
    private languageService: LanguageService,
    private confirmationService: ConfirmationService,
    private platformFile: PlatformFileService,
    private guidePitch: GuidePitchService,
    public audioVoice: AudioVoiceService,
    private aiSpeakingRuntime: AiSpeakingRuntimeService,
    private ngZone: NgZone,
    private cdr: ChangeDetectorRef,
    public aiTopic: AiTopicService,
    public aiPageHandoff: AiPageHandoffService,
    public leaderboardState: LeaderboardStateService
  ) {
    this.progress$ = this.bookLibrary.progress$;
    this.inspectorWidthPx = this.readStoredInspectorWidth();
  }

  private readonly markController = new BookCreatorMarkController(this);
  private readonly taskPlacementController = new BookCreatorTaskPlacementController(this);
  private readonly tracingController = new BookCreatorTracingController(this);
  private readonly elementController = new BookCreatorElementController(this);
  private readonly gameController = new BookCreatorGameController(this);
  /** The ✨ AI lesson plan panel's state (docs/ai-lesson-planner.md). */
  /** Makes the lesson plan's topics (the lesson pack engine). */
  readonly lessonPack = inject(LessonPackService);
  readonly aiChoices = inject(AiChoicesService);
  readonly platform = inject(PlatformService);
  readonly presentations = inject(PresentationService);
  readonly presentationLinks = inject(PresentationLinkService);
  readonly presentationPick = inject(PresentationPickService);
  private readonly presentationController = new BookCreatorPresentationController(this);
  readonly lessonPlanner = new BookCreatorLessonPlanController(this);
  readonly taskPrep = new BookCreatorTaskPrepController(this);
  private readonly guideAudioController = new BookCreatorGuideAudioController(this);
  private readonly guidePreviewController = new BookCreatorGuidePreviewController(this);
  private readonly mediaController = new BookCreatorMediaController(this);
  private readonly navigationController = new BookCreatorNavigationController(this);
  private readonly layoutController = new BookCreatorLayoutController(this);
  private readonly virtualPageController = new BookCreatorVirtualPageController(this);
  private readonly loadingController = new BookCreatorLoadingController(this);
  private readonly pageImportController = new BookCreatorPageImportController(this);
  private readonly pageSurfaceController = new BookCreatorPageSurfaceController(this);
  readonly progressMapController = new BookCreatorProgressMapController(this);
  private readonly saveController = new BookCreatorSaveController(this);
  private readonly speakingPreviewController = new BookCreatorSpeakingPreviewController(this);
  private readonly taskSettingsController = new BookCreatorTaskSettingsController(this);
  private readonly workbookLinkController = new BookCreatorWorkbookLinkController(this);

  // A plain @HostListener('document:pointermove') runs inside Angular's zone, so every mouse
  // move anywhere on the page triggered a full change-detection pass (~160 template calls with
  // the inspector open) even when nothing was being dragged. Registered outside the zone
  // instead, and only re-entered while a pointer interaction is actually in progress.
  private readonly pointerMoveListener = (event: PointerEvent): void => {
    if (!this.hasActivePointerInteraction()) return;
    this.ngZone.run(() => this.onDocumentPointerMove(event));
  };

  // Must mirror the states onDocumentPointerMove reacts to: anything it would early-return on
  // has to be false here, and any state it handles has to be listed here.
  private hasActivePointerInteraction(): boolean {
    return !!(
      this.inspectorResizeState
      || this.creatorInkState
      || this.taskDrawState
      || this.guideTrackSeekDragState
      || this.timelinePinDragState
      || this.guideTrimDragState
      || this.pagePinDragState
      || this.tracingPointDragState
      || (this.placingTracingTask && this.tracingPlacementElementId)
      || (this.dragState && this.editorCanvas)
    );
  }

  async ngOnInit(): Promise<void> {
    this.ngZone.runOutsideAngular(() => document.addEventListener('pointermove', this.pointerMoveListener));
    this.routeSubscription = this.route.paramMap.subscribe((params) => {
      void this.loadBook(params.get('id'));
    });
    void this.gameController.loadAiPageLimit().then(() => this.cdr.markForCheck());
  }

  ngAfterViewInit(): void {
    this.updateCreatorCanvasWidth();
  }

  ngOnDestroy(): void {
    this.taskPrep.cancel();
    this.lessonPlanner.cancelAnalyse();
    document.removeEventListener('pointermove', this.pointerMoveListener);
    this.routeSubscription?.unsubscribe();
    this.stopGuideDotRecording();
    this.clearRecordingTimeout();
    this.stopGuidePreview();
    if (this.guidePinDragFrame) {
      cancelAnimationFrame(this.guidePinDragFrame);
    }
    if (this.tracingPointDragFrame) {
      cancelAnimationFrame(this.tracingPointDragFrame);
    }
    this.layoutController.destroy();
    this.markController.destroy();
    this.virtualPageController.destroy();
    if (this.creatorInteractionFrame) {
      cancelAnimationFrame(this.creatorInteractionFrame);
    }
  }

  private async loadBook(bookId: string | null): Promise<void> {
    if (!bookId) {
      if (!this.bookLibrary.isAvailable) {
        this.book = null;
        this.loading = false;
        this.markBookClean();
        this.clearHistory();
        this.refreshCreatorView();
        return;
      }
      this.loading = true;
      this.refreshCreatorView();
      const created = await this.bookLibrary.createEmptyBook();
      if (created) {
        const createdBook = await this.bookLibrary.getBook(created.id);
        this.applyLoadedBook(createdBook);
        this.loading = false;
        this.refreshCreatorView();
        await this.ngZone.run(() => this.router.navigate(['/books', created.id, 'edit'], {
          replaceUrl: true,
          state: { warmBook: createdBook }
        }));
      } else {
        this.loading = false;
        this.refreshCreatorView();
        await this.ngZone.run(() => this.router.navigate(['/topics'], { queryParams: { category: 'books' } }));
      }
      return;
    }

    this.loading = true;
    this.refreshCreatorView();
    const warmBook = this.getWarmNavigationBook(bookId);
    if (warmBook) {
      this.applyLoadedBook(warmBook);
      this.loading = false;
      this.refreshCreatorView();
    }
    this.book = await this.bookLibrary.getBook(bookId);
    this.applyLoadedBook(this.book);
    this.loading = false;
    this.refreshCreatorView();
    await this.attachReturnedTopic();
  }

  async createFromPdf(): Promise<void> {
    if (!this.bookLibrary.isAvailable) {
      showAppNotification(this.languageService.translate('creatorPdfDesktopOnly'), 'error');
      return;
    }

    this.loading = true;
    this.refreshCreatorView();
    const created = await this.bookLibrary.createBookFromPdf('');
    this.loading = false;
    this.refreshCreatorView();
    if (created) {
      // The new book's progress-map page always lands first, so navigate straight to
      // the uploaded PDF's own first page instead of landing on the blank map.
      const fullBook = await this.bookLibrary.getBook(created.id);
      const firstPdfPage = fullBook?.pages.find((page) => page.type === 'pdf');
      await this.ngZone.run(() => this.router.navigate(['/books', created.id, 'edit'], {
        state: firstPdfPage ? { pageId: firstPdfPage.id, pageSource: 'main' } : undefined
      }));
    }
  }

  private refreshCreatorView(): void {
    this.ngZone.run(() => {
      this.cdr.detectChanges();
    });
  }

  selectPage(index: number): void {
    this.navigationController.selectPage(index);
  }

  rotateSelectedPage(): void {
    this.navigationController.rotateSelectedPage();
  }

  markBookDirty(): void {
    this.saveController.markBookDirty();
  }

  refreshElementAssetChange(): void {
    this.markBookDirty();
    this.refreshCreatorView();
  }

  onCreatorThumbScroll(event: Event): void {
    this.virtualPageController.onCreatorThumbScroll(event);
  }

  scrollPageStripToSelection(): void {
    this.virtualPageController.scrollSelectionIntoView();
  }

  selectMainPage(index: number): void {
    this.navigationController.selectMainPage(index);
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.updateCreatorCanvasWidth();
  }

  selectWorkbookPage(workbook: BookWorkbook, index: number, event?: Event): void {
    this.navigationController.selectWorkbookPage(workbook, index, event);
  }

  selectWorkbookPlaceholder(event?: Event): void {
    this.navigationController.selectWorkbookPlaceholder(event);
  }

  onEditorWheel(event: WheelEvent): void {
    this.navigationController.onEditorWheel(event);
  }

  moveSelectedPage(direction: -1 | 1): void {
    this.navigationController.moveSelectedPage(direction);
  }

  canMoveSelectedPage(direction: -1 | 1): boolean {
    return this.navigationController.canMoveSelectedPage(direction);
  }

  onPageDragStart(index: number, event: DragEvent): void {
    this.pageImportController.onPageDragStart(index, event);
  }

  onPageDragOver(event: DragEvent): void {
    this.pageImportController.onPageDragOver(event);
  }

  onPageDrop(targetIndex: number, event: DragEvent): void {
    this.pageImportController.onPageDrop(targetIndex, event);
  }

  onWorkbookPageDragStart(index: number, event: DragEvent): void {
    this.pageImportController.onWorkbookPageDragStart(index, event);
  }

  onWorkbookPageDrop(workbook: BookWorkbook, targetIndex: number, event: DragEvent): void {
    this.pageImportController.onWorkbookPageDrop(workbook, targetIndex, event);
  }

  addBlankPage(afterIndex = this.selectedPageIndex): void {
    this.pageImportController.addBlankPage(afterIndex);
  }

  addBlankPageBefore(): void {
    this.pageImportController.addBlankPageBefore();
  }

  addBlankPageAfter(): void {
    this.pageImportController.addBlankPageAfter();
  }

  addBlankPageAfterIndex(index: number, event?: Event): void {
    this.pageImportController.addBlankPageAfterIndex(index, event);
  }

  addMainBlankPageAfterIndex(index: number, event?: Event): void {
    this.pageImportController.addMainBlankPageAfterIndex(index, event);
  }

  addWorkbookBlankPageAfterIndex(workbook: BookWorkbook, index: number, event?: Event): void {
    this.pageImportController.addWorkbookBlankPageAfterIndex(workbook, index, event);
  }

  async handleStarterPdfUpload(): Promise<void> {
    await this.pageImportController.handleStarterPdfUpload();
  }

  duplicateSelectedPage(): void {
    this.pageImportController.duplicateSelectedPage();
  }

  toggleSelectedPageHidden(): void {
    this.pageImportController.toggleSelectedPageHidden();
  }

  async addImage(): Promise<void> {
    await this.mediaController.addImage();
  }

  async addVideo(): Promise<void> {
    await this.mediaController.addVideo();
  }

  async addWorkbookFromPdf(): Promise<void> {
    await this.pageImportController.addWorkbookFromPdf();
  }

  async uploadStudentPdf(): Promise<void> {
    await this.pageImportController.uploadStudentPdf();
  }

  async uploadWorkbookPdf(): Promise<void> {
    await this.pageImportController.uploadWorkbookPdf();
  }

  addImageToCurrentPage(): void {
    this.mediaController.addImageToCurrentPage();
  }

  addFocus(): void {
    this.armMarkerPlacement('focus', {}, 0.28, 0.16, () => {
      const page = this.selectedPage;
      if (!page?.elements.length) return;
      const focusElement = page.elements.pop();
      if (!focusElement) return;
      const lastFocusIndex = page.elements.reduce(
        (lastIndex, element, index) => (element.type === 'focus' ? index : lastIndex),
        -1
      );
      page.elements.splice(lastFocusIndex + 1, 0, focusElement);
    });
  }

  addNote(): void {
    this.armMarkerPlacement('note', { content: 'Note' }, MARK_SIZE, MARK_SIZE);
  }

  setCreatorZoom(value: number): void {
    this.navigationController.setCreatorZoom(value);
  }

  addInkMark(): void {
    this.creatorDrawMode = !this.creatorDrawMode;
    if (this.creatorDrawMode) {
      this.creatorHighlighterMode = false;
      this.creatorTextMode = false;
      this.clearTaskPlacementModes();
      this.pendingMarkerPlacement = null;
    }
  }

  addHighlighterMark(): void {
    this.creatorHighlighterMode = !this.creatorHighlighterMode;
    if (this.creatorHighlighterMode) {
      this.creatorDrawMode = false;
      this.creatorTextMode = false;
      this.clearTaskPlacementModes();
      this.pendingMarkerPlacement = null;
    }
  }

  addTextMark(): void {
    this.creatorTextMode = !this.creatorTextMode;
    if (this.creatorTextMode) {
      this.creatorDrawMode = false;
      this.creatorHighlighterMode = false;
      this.clearTaskPlacementModes();
      this.pendingMarkerPlacement = null;
    } else {
      this.activeCreatorTextInput = null;
    }
  }

  // Order of a guide dot on the page (what the reader unlocks first, second, ...); 0 if it is the only one.
  /** How many topics / presentations a game or PPT icon holds (its badge shows from 2). */
  iconLinkCount(element: BookElement): number {
    return element.type === 'game' || element.type === 'presentation' ? iconLinkCount(element) : 0;
  }

  getGuideDotNumber(element: BookElement): number {
    return getGuideDotNumber(getOrderedGuideDots(this.selectedPage?.elements ?? []), element.id);
  }

  // Order of a focus area on the page: the reader's ←/→ step through them in this (element) order. 0 if it is the only one.
  getFocusNumber(element: BookElement): number {
    const focuses = (this.selectedPage?.elements ?? []).filter((item) => item.type === 'focus');
    return focuses.length < 2 ? 0 : focuses.findIndex((item) => item.id === element.id) + 1;
  }

  toggleShortcutHelp(): void {
    this.shortcutHelpOpen = !this.shortcutHelpOpen;
  }

  closeShortcutHelp(): void {
    this.shortcutHelpOpen = false;
  }

  toggleInspector(): void {
    this.navigationController.toggleInspector();
  }

  async takeCreatorScreenshot(): Promise<void> {
    if (!this.book || !this.editorCanvas?.nativeElement) return;
    this.creatorScreenshotting = true;
    this.cdr.detectChanges();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      const html2canvas = await loadHtml2Canvas();
      const canvas = await html2canvas(this.editorCanvas.nativeElement, {
        backgroundColor: null,
        scale: Math.min(2, window.devicePixelRatio || 1),
        useCORS: true,
        logging: false
      });
      const pageLabel = `${this.activePageLabel || 'page'} ${this.pageNumberText(this.activePageIndex) || 'map'}`;
      await this.platformFile.saveDataUrlToDownloads(
        canvas.toDataURL('image/png'),
        `${this.book.title || 'NoPrep Book'} ${pageLabel}.png`,
        'No-Prep Screenshots'
      );
      showAppNotification('Screenshot saved to Downloads/No-Prep Screenshots.', 'success');
    } catch (error) {
      showAppNotification(error instanceof Error ? error.message : 'Could not save screenshot.', 'error');
    } finally {
      this.creatorScreenshotting = false;
      this.cdr.detectChanges();
    }
  }

  addAnswerKey(): void {
    this.mediaController.addAnswerKey();
  }

  /** A PPT icon: in the reader it plays the linked presentation inside No-Prep. */
  addPresentationMarker(): void {
    this.armMarkerPlacement('presentation', {
      label: 'PowerPoint',
      presentationId: null,
      presentationTitle: '',
      startSlide: 1
    }, MARK_SIZE * 1.25, MARK_SIZE * 1.25);
  }

  addSpeakingAi(): void {
    this.armMarkerPlacement('speakingAi', {
      label: 'AI Speaking',
      language: 'en',
      prompt: this.speakingPromptExample
    }, MARK_SIZE, MARK_SIZE);
  }

  toggleTextTaskTool(): void {
    this.taskPlacementController.toggleTextTaskTool();
  }

  toggleChoiceTaskTool(): void {
    this.taskPlacementController.toggleChoiceTaskTool();
  }

  toggleCircleTaskTool(): void {
    this.taskPlacementController.toggleCircleTaskTool();
  }

  toggleMatchTaskTool(): void {
    this.taskPlacementController.toggleMatchTaskTool();
  }

  toggleTracingTaskTool(): void {
    this.tracingController.toggleTracingTaskTool();
  }

  addTracingPart(element: BookElement): void {
    this.tracingController.startNewTracingPart(element);
  }

  deleteTracingPart(element: BookElement, partId: string): void {
    this.tracingController.deleteTracingPart(element, partId);
  }

  deleteTracingPoint(element: BookElement, partId: string, pointId: string): void {
    this.tracingController.deleteTracingPoint(element, partId, pointId);
  }

  moveTracingPart(element: BookElement, index: number, direction: -1 | 1): void {
    this.tracingController.moveTracingPart(element, index, direction);
  }

  onTracingPartDragStart(index: number, event: DragEvent): void {
    this.tracingController.onTracingPartDragStart(index, event);
  }

  onTracingPartDragOver(event: DragEvent): void {
    this.tracingController.onTracingPartDragOver(event);
  }

  onTracingPartDrop(element: BookElement, index: number, event: DragEvent): void {
    this.tracingController.onTracingPartDrop(element, index, event);
  }

  startTracingPointDrag(event: PointerEvent, element: BookElement, partId: string, point: TracingPoint): void {
    this.tracingController.startTracingPointDrag(event, element, partId, point);
  }

  getTracingParts(element: BookElement): TracingPart[] {
    return getValidTracingParts(element);
  }

  getTracingPointSequence(element: BookElement): OrderedTracingPoint[] {
    return getOrderedTracingPoints(element);
  }

  getTracingLinePaths(element: BookElement): string[] {
    return this.tracingController.getTracingLinePaths(element);
  }

  getTracingSegmentHandles(element: BookElement): TracingSegmentHandle[] {
    return this.tracingController.getTracingSegmentHandles(element);
  }

  getTracingSegmentHandlesForPart(element: BookElement, partId: string): TracingSegmentHandle[] {
    return this.tracingController.getTracingSegmentHandlesForPart(element, partId);
  }

  setTracingSegmentCurve(element: BookElement, partId: string, pointId: string, curve: number): void {
    this.tracingController.setTracingSegmentCurve(element, partId, pointId, curve);
  }

  trackByTracingSegmentId(_index: number, handle: TracingSegmentHandle): string {
    return handle.pointId;
  }

  getTracingPreviewLine(element: BookElement): string | null {
    return this.tracingController.getTracingPreviewLine(element);
  }

  isTracingElementUsable(element: BookElement): boolean {
    return isTracingElementUsable(element);
  }

  isActiveTracingPart(partId: string): boolean {
    return this.activeTracingPartId === partId;
  }

  trackByTracingPartId(_index: number, part: TracingPart): string {
    return part.id;
  }

  trackByTracingPointId(_index: number, item: OrderedTracingPoint): string {
    return item.point.id;
  }

  private clearCreatorMarkModes(): void {
    this.creatorDrawMode = false;
    this.creatorHighlighterMode = false;
    this.creatorTextMode = false;
    this.activeCreatorTextInput = null;
    this.pendingMarkerPlacement = null;
  }

  private clearTaskPlacementModes(): void {
    this.taskPlacementController.clearTaskPlacementModes();
  }

  isCreatorSurfaceToolActive(): boolean {
    return this.creatorDrawMode
      || this.creatorHighlighterMode
      || this.creatorTextMode
      || this.placingTextTask
      || this.placingChoiceTask
      || this.placingCircleTask
      || this.placingMatchTask
      || this.placingTracingTask
      || this.placingGuidePin
      || !!this.pendingMarkerPlacement;
  }

  @HostListener('document:keydown.escape', ['$event'])
  finishTaskPlacement(event?: Event): void {
    if (event && this.isKeyboardEditingTarget(event.target)) return;
    event?.preventDefault();
    this.cancelCreatorKeyboardState();
  }

  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || this.isKeyboardEditingTarget(event.target)) return;

    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      this.toggleShortcutHelp();
      return;
    }

    const shortcutKey = event.key.toLowerCase();
    const commandKey = event.ctrlKey || event.metaKey;
    if (commandKey) {
      if (shortcutKey === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          this.redo();
        } else {
          this.undo();
        }
        return;
      }
      if (shortcutKey === 'y') {
        event.preventDefault();
        this.redo();
        return;
      }
      if (shortcutKey === 'c') {
        if (!this.canUseSelectedElementKeyboardShortcut()) return;
        event.preventDefault();
        this.copySelectedElement();
        return;
      }
      if (shortcutKey === 'v') {
        if (!this.hasCopiedElement()) return;
        event.preventDefault();
        this.pasteCopiedElement();
        return;
      }
      if (shortcutKey === 'd') {
        if (!this.canUseSelectedElementKeyboardShortcut()) return;
        event.preventDefault();
        this.duplicateSelectedElement();
        return;
      }
      if (shortcutKey === 's') {
        event.preventDefault();
        if (this.book) void this.save();
        return;
      }
      return;
    }

    if (event.key === 'Delete') {
      if (!this.canUseSelectedElementKeyboardShortcut()) return;
      event.preventDefault();
      this.deleteSelectedElement();
      return;
    }

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (this.moveSelectedElementWithKeyboard(event)) {
        event.preventDefault();
        return;
      }
      if (!this.selectedElementId && !this.isCreatorSurfaceToolActive()) {
        const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
        if (direction !== 0) {
          event.preventDefault();
          this.selectPage(this.activePageIndex + direction);
        }
      }
    }
  }

  private cancelCreatorKeyboardState(): void {
    const hadSurfaceTool = this.isCreatorSurfaceToolActive();
    this.clearCreatorMarkModes();
    this.taskPlacementController.finishTaskPlacement();
    this.placingGuidePin = false;
    this.pendingMarkerPlacement = null;

    if (!hadSurfaceTool) {
      this.selectedElementId = null;
      this.selectedGuideTrackId = null;
      this.selectedGuidePinId = null;
    }
  }

  private canUseSelectedElementKeyboardShortcut(): boolean {
    const element = this.selectedElement;
    return !!element && !this.isFixedCreatorMark(element);
  }

  private moveSelectedElementWithKeyboard(event: KeyboardEvent): boolean {
    const element = this.selectedElement;
    if (!element || this.isFixedCreatorMark(element)) return false;

    const step = event.altKey ? 0.001 : event.shiftKey ? 0.02 : 0.005;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return false;

    const width = element.width || 0.08;
    const height = element.height || 0.08;
    const nextX = this.clamp(element.x + dx, 0, Math.max(0, 1 - width));
    const nextY = this.clamp(element.y + dy, 0, Math.max(0, 1 - height));
    if (nextX === element.x && nextY === element.y) return true;

    if (!this.historyCaptureActive) {
      this.beginHistoryCapture();
    }
    element.x = nextX;
    element.y = nextY;
    this.scheduleCreatorInteractionRefresh();
    return true;
  }

  @HostListener('document:keyup', ['$event'])
  onDocumentKeyup(event: KeyboardEvent): void {
    if (!this.historyCaptureActive) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      this.commitHistoryCapture();
    }
  }

  private isKeyboardEditingTarget(target: EventTarget | null): boolean {
    const element = target instanceof HTMLElement ? target : null;
    if (!element) return false;
    if (element.isContentEditable) return true;
    return !!element.closest('input, textarea, select, [contenteditable="true"]');
  }

  /**
   * Selecting/dragging a canvas element calls event.preventDefault() on pointerdown (to stop
   * native drag/text-selection), which as a side effect blocks the browser's native focus
   * transfer too — so a form control left focused in the inspector (a size slider, topic
   * dropdown, etc.) stays focused and keeps swallowing keydown shortcuts like Delete via
   * isKeyboardEditingTarget, even though the user is now clearly interacting with the canvas.
   */
  private releaseStaleInspectorFocus(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.isKeyboardEditingTarget(active)) {
      active.blur();
    }
  }

  addGuideDot(): void {
    this.armMarkerPlacement('guideDot', { text: '', audioFiles: [], guideTracks: [] }, MARK_SIZE, MARK_SIZE);
  }

  async onBookImageSelected(blob: Blob | null, element: BookElement): Promise<void> {
    await this.mediaController.onBookImageSelected(blob, element);
  }

  getBookImageBlob(element: BookElement): Blob | null {
    return this.mediaController.getBookImageBlob(element);
  }

  getAssetBlob(relativePath: string): Blob | null {
    return this.mediaController.getAssetBlob(relativePath);
  }

  rememberAssetBlob(relativePath: string, blob: Blob): void {
    this.mediaController.rememberAssetBlob(relativePath, blob);
  }

  isAddingAnswerKeyImage(element: BookElement): boolean {
    return this.mediaController.isAddingAnswerKeyImage(element);
  }

  startAddingAnswerKeyImage(element: BookElement): void {
    this.mediaController.startAddingAnswerKeyImage(element);
  }

  getAnswerKeyUploaderImage(element: BookElement): Blob | null {
    return this.mediaController.getAnswerKeyUploaderImage(element);
  }

  async onAnswerKeyUploaderImage(blob: Blob | null, element: BookElement): Promise<void> {
    await this.mediaController.onAnswerKeyUploaderImage(blob, element);
  }

  getAnswerKeyImages(element: BookElement): string[] {
    return this.mediaController.getAnswerKeyImages(element);
  }

  getAnswerKeyImageText(element: BookElement, imageIndex: number): string {
    return this.mediaController.getAnswerKeyImageText(element, imageIndex);
  }

  setAnswerKeyImageText(element: BookElement, imageIndex: number, text: string): void {
    this.mediaController.setAnswerKeyImageText(element, imageIndex, text);
  }

  async addAnswerKeyImage(blob: Blob | null, element: BookElement): Promise<void> {
    await this.mediaController.addAnswerKeyImage(blob, element);
  }

  removeAnswerKeyImage(element: BookElement, index: number): void {
    this.mediaController.removeAnswerKeyImage(element, index);
  }

  getAnswerKeyImageUrl(path: string): string {
    return this.mediaController.getAnswerKeyImageUrl(path);
  }

  onAnswerKeyImageDragStart(index: number, event: DragEvent): void {
    this.mediaController.onAnswerKeyImageDragStart(index, event);
  }

  onAnswerKeyImageDragOver(event: DragEvent): void {
    this.mediaController.onAnswerKeyImageDragOver(event);
  }

  onAnswerKeyImageDrop(element: BookElement, targetIndex: number, event: DragEvent): void {
    this.mediaController.onAnswerKeyImageDrop(element, targetIndex, event);
  }

  getSelectedAnswerKeyImageIndex(element: BookElement): number {
    return this.mediaController.getSelectedAnswerKeyImageIndex(element);
  }

  selectAnswerKeyImage(element: BookElement, index: number): void {
    this.mediaController.selectAnswerKeyImage(element, index);
  }

  getAnswerKeyImageAudio(element: BookElement, imageIndex: number): string {
    return this.mediaController.getAnswerKeyImageAudio(element, imageIndex);
  }

  async setAnswerKeyImageAudio(blob: Blob | null, element: BookElement, imageIndex: number): Promise<void> {
    await this.mediaController.setAnswerKeyImageAudio(blob, element, imageIndex);
  }

  getAnswerKeyImageAudioUrl(element: BookElement, imageIndex: number): string {
    return this.mediaController.getAnswerKeyImageAudioUrl(element, imageIndex);
  }

  toggleGuideSpeechPanel(): void {
    this.guideSpeechPanelOpen = !this.guideSpeechPanelOpen;
  }

  onGuideSpeechLanguageChange(code: string): void {
    this.guideSpeechLanguage = code;
    storeVoiceLanguage(code);
  }

  async generateGuideDotSpeech(element: BookElement): Promise<void> {
    await this.guideAudioController.generateGuideDotSpeech(element);
  }

  getAnswerKeyVoiceState(element: BookElement) {
    return this.mediaController.getAnswerKeyVoiceState(element);
  }

  onAnswerKeyVoiceChange(change: AudioVoiceChange, element: BookElement, imageIndex: number): void {
    this.mediaController.onAnswerKeyVoiceChange(change, element, imageIndex);
  }

  async uploadVideoElement(element: BookElement): Promise<void> {
    await this.mediaController.uploadVideoElement(element);
  }

  updateVideoUrl(element: BookElement, value: string): void {
    this.mediaController.updateVideoUrl(element, value);
  }

  async addGuideDotAudio(element: BookElement): Promise<void> {
    await this.guideAudioController.addGuideDotAudio(element);
  }

  deleteSelectedGuideTrack(element: BookElement): void {
    void this.guideAudioController.deleteSelectedGuideTrack(element);
  }

  deleteGuideTrack(element: BookElement, track: GuideAudioTrack): void {
    void this.guideAudioController.deleteGuideTrack(element, track);
  }

  moveGuideDotAudio(element: BookElement, index: number, direction: -1 | 1): void {
    this.guideAudioController.moveGuideDotAudio(element, index, direction);
  }

  onGuideAudioDragStart(index: number, event: DragEvent): void {
    this.guideAudioController.onGuideAudioDragStart(index, event);
  }

  onGuideAudioDragOver(event: DragEvent): void {
    this.guideAudioController.onGuideAudioDragOver(event);
  }

  onGuideAudioDrop(element: BookElement, targetIndex: number, event: DragEvent): void {
    this.guideAudioController.onGuideAudioDrop(element, targetIndex, event);
  }

  async toggleGuideDotRecording(element: BookElement): Promise<void> {
    await this.guideAudioController.toggleGuideDotRecording(element);
  }

  private stopGuideDotRecording(): void {
    // Clear state immediately so the button snaps back — onstop will save in background
    this.guideAudioController.stopGuideDotRecording();
  }

  private clearRecordingTimeout(): void {
    this.guideAudioController.clearRecordingTimeout();
  }

  async toggleGuideTrackPreview(element: BookElement): Promise<void> {
    await this.guidePreviewController.toggleGuideTrackPreview(element);
  }

  stopGuidePreview(): void {
    this.guidePreviewController.stopGuidePreview();
  }

  selectGuideTrack(element: BookElement, track: GuideAudioTrack): void {
    this.guidePreviewController.selectGuideTrack(element, track);
  }

  setGuideTrackPitch(element: BookElement, track: GuideAudioTrack, event: Event): void {
    this.guidePreviewController.setGuideTrackPitch(element, track, event);
  }

  getGuideTrackPitch(track: GuideAudioTrack): number {
    return track.pitchSemitones ?? 0;
  }

  selectGuidePin(element: BookElement, track: GuideAudioTrack, pin: GuideTimelinePin, event?: Event): void {
    this.guidePreviewController.selectGuidePin(element, track, pin, event);
  }

  armGuidePinPlacement(element: BookElement): void {
    this.guidePreviewController.armGuidePinPlacement(element);
  }

  deleteSelectedGuidePin(element: BookElement): void {
    this.guidePreviewController.deleteSelectedGuidePin(element);
  }

  adjustSelectedGuidePinTime(element: BookElement, delta: number): void {
    this.guidePreviewController.adjustSelectedGuidePinTime(element, delta);
  }

  async onGuidePinImageSelected(blob: Blob | null, element: BookElement): Promise<void> {
    await this.guidePreviewController.onGuidePinImageSelected(blob, element);
  }

  getGuidePinImageBlob(pin: GuideTimelinePin | null): Blob | null {
    return this.guidePreviewController.getGuidePinImageBlob(pin);
  }

  addGameMarker(): void {
    this.gameController.addGameMarker();
  }

  updateSpeakingAiField(element: BookElement, field: string, value: unknown): void {
    this.speakingPreviewController.updateSpeakingAiField(element, field, value);
  }

  async previewSpeakingAi(element: BookElement): Promise<void> {
    await this.speakingPreviewController.previewSpeakingAi(element);
  }

  isSpeakingPreviewVisible(element: BookElement): boolean {
    return this.speakingPreviewController.isSpeakingPreviewVisible(element);
  }

  getSpeakingPreviewStatusText(): string {
    return this.speakingPreviewController.getSpeakingPreviewStatusText();
  }

  isGameActivityRestricted(element: BookElement): boolean {
    return this.gameController.isGameActivityRestricted(element);
  }

  setGameActivityRestriction(element: BookElement, restricted: boolean): void {
    this.gameController.setGameActivityRestriction(element, restricted);
  }

  isGameActivityAllowed(element: BookElement, gameId: string): boolean {
    return this.gameController.isGameActivityAllowed(element, gameId);
  }

  canToggleGameActivity(element: BookElement, gameId: string): boolean {
    return this.gameController.canToggleGameActivity(element, gameId);
  }

  toggleGameActivity(element: BookElement, gameId: string): void {
    this.gameController.toggleGameActivity(element, gameId);
  }

  getAllowedGameActivityIds(element: BookElement): string[] {
    return this.gameController.getAllowedGameActivityIds(element);
  }

  async createTopicForGame(element: BookElement): Promise<void> {
    await this.gameController.createTopicForGame(element);
  }

  gameTopics(element: BookElement): { topicId: number; topicName: string }[] {
    return this.gameController.gameTopics(element);
  }

  removeGameTopicAt(element: BookElement, index: number): void {
    this.gameController.removeGameTopicAt(element, index);
  }

  moveGameTopic(element: BookElement, index: number, delta: number): void {
    this.gameController.moveGameTopic(element, index, delta);
  }

  async editGameTopic(element: BookElement, topicId?: number): Promise<void> {
    await this.gameController.editGameTopic(element, topicId);
  }

  /** PPT icon: choose on the Presentations tab, come back with it linked. */
  /** The row a PPT icon's panel opens on: the presentation just added to it, once. */
  takeAddedPresentationIndex(elementId: string): number | null {
    return this.presentationController.takeAddedIndex(elementId);
  }

  async choosePresentationFromList(element: BookElement): Promise<void> {
    await this.presentationController.choosePresentationFromList(element);
  }

  async chooseGameTopicFromList(element: BookElement): Promise<void> {
    await this.gameController.chooseGameTopicFromList(element);
  }

  /** Re-reads how many pages the chosen AI takes (after the planner switched AI). */
  async reloadAiPageLimit(): Promise<void> {
    await this.gameController.loadAiPageLimit();
    this.cdr.markForCheck();
  }

  get aiPageLimit(): number | null {
    return this.gameController.aiPageLimit;
  }

  get preparingAiPages(): boolean {
    return this.gameController.preparingAiPages;
  }

  getAiPagesError(element: BookElement): AiPagesError | null {
    const error = this.gameController.aiPagesError;
    return error?.elementId === element.id ? error : null;
  }

  getAiPagesText(element: BookElement): string {
    return this.gameController.getAiPagesText(element);
  }

  setAiPagesText(element: BookElement, text: string): void {
    this.gameController.setAiPagesText(element, text);
  }

  async createTopicWithAi(element: BookElement): Promise<void> {
    await this.gameController.createTopicWithAi(element);
    this.cdr.markForCheck();
  }

  renderAiPages(text: string, maxPages: number, signal?: AbortSignal): Promise<AiPagesResult> {
    return this.gameController.renderAiPages(text, maxPages, signal);
  }

  async deleteGameTopic(element: BookElement): Promise<void> {
    await this.gameController.deleteGameTopic(element);
  }

  async onGameTopicSelected(element: BookElement, topicIdValue: unknown): Promise<void> {
    await this.gameController.onGameTopicSelected(element, topicIdValue);
  }

  clearGameTopicLink(element: BookElement): void {
    this.gameController.clearGameTopicLink(element);
  }

  deleteSelectedPage(): void {
    void this.pageSurfaceController.deleteSelectedPage();
  }

  clearSelectedPageElements(): void {
    void this.pageSurfaceController.clearSelectedPageElements();
  }

  deleteActiveBookSurface(): void {
    void this.pageSurfaceController.deleteActiveBookSurface();
  }

  deletePageAt(index: number, event?: Event): void {
    void this.pageSurfaceController.deletePageAt(index, event);
  }

  deleteWorkbookPageAt(workbook: BookWorkbook, index: number, event?: Event): void {
    void this.pageSurfaceController.deleteWorkbookPageAt(workbook, index, event);
  }

  deleteSelectedElement(): void {
    this.elementController.deleteSelectedElement();
  }

  duplicateSelectedElement(): void {
    this.elementController.duplicateSelectedElement();
  }

  copySelectedElement(): void {
    this.elementController.copySelectedElement();
  }

  pasteCopiedElement(): void {
    this.elementController.pasteCopiedElement();
  }

  moveSelectedElementLayer(direction: -1 | 1): void {
    this.elementController.moveSelectedElementLayer(direction);
  }

  canMoveSelectedElementLayer(direction: -1 | 1): boolean {
    return this.elementController.canMoveSelectedElementLayer(direction);
  }

  hasCopiedElement(): boolean {
    return this.elementController.hasCopiedElement();
  }

  async replaceElementAsset(element: BookElement): Promise<void> {
    await this.elementController.replaceElementAsset(element);
  }

  selectElement(elementId: string): void {
    this.selectedElementId = elementId;
    const element = this.selectedElement;
    if (element?.type === 'guideDot') {
      const tracks = this.getGuideDotTracks(element);
      if (!tracks.some((track) => track.id === this.selectedGuideTrackId)) {
        this.selectedGuideTrackId = tracks[0]?.id ?? null;
        this.selectedGuidePinId = null;
      }
    } else {
      this.selectedGuideTrackId = null;
      this.selectedGuidePinId = null;
      this.placingGuidePin = false;
    }
    if (this.isPhoneLayout()) {
      this.inspectorOpen = true;
      this.pageStripOpen = false;
    }
  }

  onCanvasBackgroundClick(event?: MouseEvent): void {
    if (Date.now() - this.lastTaskDrawAt < 250) return;
    const element = this.selectedElement;
    const track = element?.type === 'guideDot' ? this.getSelectedGuideTrack(element) : null;
    if (event && element && track && this.placingGuidePin && this.editorCanvas) {
      const rect = this.editorCanvas.nativeElement.getBoundingClientRect();
      if (rect.width && rect.height) {
        this.captureHistory();
        const pin: GuideTimelinePin = {
          id: this.createId('guide-pin'),
          time: this.clamp(this.previewGuideCurrentTime, 0, this.getGuideTrackDuration(track)),
          x: this.clamp((event.clientX - rect.left) / rect.width, 0, 1),
          y: this.clamp((event.clientY - rect.top) / rect.height, 0, 1),
          text: ''
        };
        track.pins.push(pin);
        this.sortGuidePins(track);
        this.selectedGuidePinId = pin.id;
        this.placingGuidePin = false;
        this.applyCreatorGuideState(element, track, pin.time);
        return;
      }
    }
    this.selectedElementId = null;
    this.selectedGuideTrackId = null;
    this.selectedGuidePinId = null;
    this.placingGuidePin = false;
    if (this.isPhoneLayout() && !this.inspectorOpen) {
      this.inspectorOpen = true;
    }
  }

  togglePageStrip(): void {
    this.navigationController.togglePageStrip();
  }

  get pageStripToggleActive(): boolean {
    return this.navigationController.pageStripToggleActive;
  }

  get isPageStripVisible(): boolean {
    return this.navigationController.isPageStripVisible;
  }

  get showPageStripRail(): boolean {
    return this.navigationController.showPageStripRail;
  }

  get isInspectorVisible(): boolean {
    return this.navigationController.isInspectorVisible;
  }

  closeMobilePanels(): void {
    this.navigationController.closeMobilePanels();
  }

  private isPhoneLayout(): boolean {
    return this.navigationController.isPhoneLayout();
  }

  onCanvasPointerDown(event: PointerEvent): void {
    if (!event.isPrimary) return;
    if (this.pendingMarkerPlacement) {
      this.placePendingMarker(event);
      return;
    }
    if (this.creatorDrawMode || this.creatorHighlighterMode) {
      this.startCreatorInk(event, this.creatorHighlighterMode ? 'highlighter' : 'ink');
      return;
    }
    if (this.creatorTextMode) {
      this.placeCreatorTextInput(event);
      return;
    }
    if (this.placingMatchTask) {
      this.placeMatchEndpoint(event);
      return;
    }
    if (this.placingTracingTask) {
      this.tracingController.handleTracingCanvasClick(event);
      return;
    }
    if (this.placingTextTask || this.placingChoiceTask || this.placingCircleTask) {
      const type = this.placingCircleTask ? 'circleTask' : this.placingChoiceTask ? 'choiceTask' : 'textTask';
      this.startTaskDraw(event, type);
    }
  }

  private startCreatorInk(event: PointerEvent, kind: 'ink' | 'highlighter'): void {
    this.markController.startCreatorInk(event, kind);
  }

  private updateCreatorInk(clientX: number, clientY: number): void {
    this.markController.updateCreatorInk(clientX, clientY);
  }

  private createCreatorStrokeElement(points: { x: number; y: number }[], kind: 'ink' | 'highlighter'): BookElement {
    return this.markController.createCreatorStrokeElement(points, kind);
  }

  private redrawCreatorLiveInk(): void {
    this.markController.redrawCreatorLiveInk();
  }

  private clearCreatorLiveInk(): void {
    this.markController.clearCreatorLiveInk();
  }

  private placeCreatorTextInput(event: PointerEvent): void {
    this.markController.placeCreatorTextInput(event);
  }

  commitCreatorTextInput(event?: Event): void {
    this.markController.commitCreatorTextInput(event);
  }

  cancelCreatorTextInput(): void {
    this.markController.cancelCreatorTextInput();
  }

  commitCreatorTextInputFromKey(event: Event): void {
    this.markController.commitCreatorTextInputFromKey(event);
  }

  private syncCreatorTextEditorSize(event?: Event): void {
    this.markController.syncCreatorTextEditorSize(event);
  }

  private placeMatchEndpoint(event: PointerEvent): void {
    this.taskPlacementController.placeMatchEndpoint(event);
  }

  trackByElementId(_index: number, element: BookElement): string {
    return element.id;
  }

  trackByIndex(index: number): number {
    return index;
  }

  getPageRotation(page: BookPage | null | undefined): number {
    return this.normalizePageRotation(page?.rotation);
  }

  getSelectedPageAspectRatio(): string {
    return this.getPageAspectRatioFor(this.selectedPage);
  }

  getPageAspectRatioFor(page: BookPage | null | undefined): string {
    const aspect = this.getPageAspectRatioNumber(page);
    return `${Math.max(0.05, aspect)} / 1`;
  }

  startElementDrag(event: PointerEvent, element: BookElement): void {
    this.releaseStaleInspectorFocus();
    if (this.isFixedCreatorMark(element)) {
      event.stopPropagation();
      this.selectedElementId = element.id;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const canvasSize = this.getEditorCanvasSize();
    if (!canvasSize) return;
    const pointer = this.getEditorCanvasPointFromClient(event.clientX, event.clientY) ?? { x: element.x, y: element.y };
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
    this.beginHistoryCapture();
    this.selectedElementId = element.id;
    this.dragState = {
      mode: 'move',
      elementId: element.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPointerX: pointer.x,
      startPointerY: pointer.y,
      startX: element.x,
      startY: element.y,
      startWidth: element.width || 0.08,
      startHeight: element.height || 0.08,
      canvasWidth: canvasSize.width,
      canvasHeight: canvasSize.height
    };
  }

  startElementResize(event: PointerEvent, element: BookElement): void {
    this.releaseStaleInspectorFocus();
    if (this.isFixedCreatorMark(element)) {
      event.stopPropagation();
      this.selectedElementId = element.id;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const canvasSize = this.getEditorCanvasSize();
    if (!canvasSize) return;
    const pointer = this.getEditorCanvasPointFromClient(event.clientX, event.clientY) ?? {
      x: element.x + (element.width || 0.08),
      y: element.y + (element.height || 0.08)
    };
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
    this.beginHistoryCapture();
    this.selectedElementId = element.id;
    this.dragState = {
      mode: 'resize',
      elementId: element.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPointerX: pointer.x,
      startPointerY: pointer.y,
      startX: element.x,
      startY: element.y,
      startWidth: element.width || 0.08,
      startHeight: element.height || 0.08,
      canvasWidth: canvasSize.width,
      canvasHeight: canvasSize.height
    };
  }

  startInspectorResize(event: PointerEvent): void {
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
    document.body.classList.add('creator-panel-resizing');
    this.inspectorResizeState = { startClientX: event.clientX, startWidth: this.inspectorWidthPx };
  }

  // Wired up manually in ngOnInit (see pointerMoveListener), not via @HostListener.
  onDocumentPointerMove(event: PointerEvent): void {
    if (this.inspectorResizeState) {
      event.preventDefault();
      const pointerEvent = this.getLatestPointerEvent(event);
      const dx = this.inspectorResizeState.startClientX - pointerEvent.clientX;
      const maxWidthForViewport = Math.max(this.inspectorMinWidthPx, window.innerWidth - 480);
      const maxWidth = Math.min(this.inspectorMaxWidthPx, maxWidthForViewport);
      this.inspectorWidthPx = this.clamp(this.inspectorResizeState.startWidth + dx, this.inspectorMinWidthPx, maxWidth);
      this.updateCreatorCanvasWidth();
      return;
    }
    if (this.creatorInkState) {
      event.preventDefault();
      const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [event];
      for (const pointerEvent of events) {
        this.updateCreatorInk(pointerEvent.clientX, pointerEvent.clientY);
      }
      return;
    }
    if (this.taskDrawState) {
      event.preventDefault();
      const pointerEvent = this.getLatestPointerEvent(event);
      this.updateTaskDraw(pointerEvent.clientX, pointerEvent.clientY);
      this.scheduleCreatorInteractionRefresh();
      return;
    }
    if (this.guideTrackSeekDragState || this.timelinePinDragState || this.guideTrimDragState || this.pagePinDragState) {
      event.preventDefault();
      const pointerEvent = this.getLatestPointerEvent(event);
      this.pendingGuidePinPointer = { x: pointerEvent.clientX, y: pointerEvent.clientY };
      this.scheduleGuidePinDragFrame();
      return;
    }
    if (this.tracingPointDragState) {
      event.preventDefault();
      const pointerEvent = this.getLatestPointerEvent(event);
      this.pendingTracingPointPointer = { x: pointerEvent.clientX, y: pointerEvent.clientY };
      this.scheduleTracingPointDragFrame();
      return;
    }
    if (this.placingTracingTask && this.tracingPlacementElementId) {
      const pointerEvent = this.getLatestPointerEvent(event);
      this.tracingController.updateTracingPreview(pointerEvent.clientX, pointerEvent.clientY);
      this.scheduleCreatorInteractionRefresh();
      return;
    }
    if (!this.dragState || !this.editorCanvas) return;
    event.preventDefault();
    const pointerEvent = this.getLatestPointerEvent(event);
    const element = this.selectedElement;
    if (!element) return;
    if (this.isFixedCreatorMark(element)) {
      this.dragState = null;
      return;
    }

    const pointer = this.getEditorCanvasPointFromClient(pointerEvent.clientX, pointerEvent.clientY);
    if (!pointer) return;
    const dx = pointer.x - this.dragState.startPointerX;
    const dy = pointer.y - this.dragState.startPointerY;

    if (this.dragState.mode === 'resize') {
      const minimumSize = this.getMinimumElementSize();
      const width = this.clamp(this.dragState.startWidth + dx, minimumSize, 1 - this.dragState.startX);
      const height = this.clamp(this.dragState.startHeight + dy, minimumSize, 1 - this.dragState.startY);
      if (this.isSquareMarkerElement(element)) {
        const size = this.clamp(
          Math.max(width, height),
          minimumSize,
          Math.min(1 - this.dragState.startX, 1 - this.dragState.startY)
        );
        element.width = size;
        element.height = size;
      } else {
        element.width = width;
        element.height = height;
      }
      this.scheduleCreatorInteractionRefresh();
      return;
    }

    const width = element.width || 0.08;
    const height = element.height || 0.08;
    element.x = this.clamp(this.dragState.startX + dx, 0, 1 - width);
    element.y = this.clamp(this.dragState.startY + dy, 0, 1 - height);
    this.scheduleCreatorInteractionRefresh();
  }

  private getLatestPointerEvent(event: PointerEvent): PointerEvent {
    const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    return events.length ? events[events.length - 1] as PointerEvent : event;
  }

  private scheduleCreatorInteractionRefresh(): void {
    if (this.creatorInteractionFrame) return;
    this.creatorInteractionFrame = requestAnimationFrame(() => {
      this.creatorInteractionFrame = 0;
      this.cdr.detectChanges();
    });
  }

  isFixedCreatorMark(element: BookElement | null | undefined): boolean {
    return element?.type === 'ink' || element?.type === 'highlighter';
  }

  private getEditorCanvasSize(): { width: number; height: number } | null {
    const rect = this.editorCanvas?.nativeElement.getBoundingClientRect();
    if (!rect?.width || !rect?.height) return null;
    return { width: rect.width, height: rect.height };
  }

  private getEditorCanvasPoint(event: MouseEvent | PointerEvent): { x: number; y: number } | null {
    return this.getEditorCanvasPointFromClient(event.clientX, event.clientY);
  }

  private getEditorCanvasPointFromClient(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.editorCanvas?.nativeElement.getBoundingClientRect();
    if (!rect?.width || !rect.height) return null;
    return {
      x: this.clamp((clientX - rect.left) / rect.width, 0, 1),
      y: this.clamp((clientY - rect.top) / rect.height, 0, 1)
    };
  }

  private startTaskDraw(event: PointerEvent, type: 'textTask' | 'choiceTask' | 'circleTask'): void {
    this.taskPlacementController.startTaskDraw(event, type);
  }

  private updateTaskDraw(clientX: number, clientY: number): void {
    this.taskPlacementController.updateTaskDraw(clientX, clientY);
  }

  @HostListener('document:pointerup', ['$event'])
  onDocumentPointerUp(event: PointerEvent): void {
    if (this.inspectorResizeState) {
      this.inspectorResizeState = null;
      document.body.classList.remove('creator-panel-resizing');
      this.persistInspectorWidth();
    }
    if (this.creatorInkState) {
      this.markController.finishCreatorInk(event);
    }
    if (this.taskDrawState) {
      this.taskPlacementController.finishTaskDraw(event);
    }
    this.flushGuidePinDragFrame();
    this.flushTracingPointDragFrame();
    if (this.timelinePinDragState) {
      const element = this.selectedElement;
      const track = element
        ? this.getGuideDotTracks(element).find((item) => item.id === this.timelinePinDragState?.trackId)
        : null;
      if (track) this.sortGuidePins(track);
    }
    if (this.dragState || this.timelinePinDragState || this.guideTrimDragState || this.pagePinDragState || this.tracingPointDragState) {
      this.commitHistoryCapture();
    }
    this.dragState = null;
    this.guideTrackSeekDragState = null;
    this.timelinePinDragState = null;
    this.guideTrimDragState = null;
    this.pagePinDragState = null;
    this.pendingGuidePinPointer = null;
    this.tracingPointDragState = null;
    this.pendingTracingPointPointer = null;
  }

  @HostListener('document:pointercancel')
  onDocumentPointerCancel(): void {
    if (this.inspectorResizeState) {
      this.inspectorResizeState = null;
      document.body.classList.remove('creator-panel-resizing');
    }
    this.swipeDir?.cancel();
    if (this.creatorInkState) {
      this.markController.cancelCreatorInk();
    }
    if (this.taskDrawState) {
      this.taskPlacementController.cancelTaskDraw();
    }
    this.flushGuidePinDragFrame();
    this.flushTracingPointDragFrame();
    if (this.dragState || this.timelinePinDragState || this.guideTrimDragState || this.pagePinDragState || this.tracingPointDragState) {
      this.commitHistoryCapture();
    }
    this.dragState = null;
    this.guideTrackSeekDragState = null;
    this.timelinePinDragState = null;
    this.guideTrimDragState = null;
    this.pagePinDragState = null;
    this.pendingGuidePinPointer = null;
    this.tracingPointDragState = null;
    this.pendingTracingPointPointer = null;
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if ((window as any)?.electronAPI) return;
    if (!this.hasUnsavedChanges()) return;
    event.preventDefault();
    event.returnValue = '';
  }

  onPdfPageSize(size: { width: number; height: number }): void {
    if (size.width > 0 && size.height > 0) {
      this.pageAspectRatio = `${size.width} / ${size.height}`;
      this.updateCreatorCanvasWidth();
    }
  }

  async save(): Promise<boolean> {
    return this.saveController.save();
  }

  async openReader(): Promise<void> {
    await this.saveController.openReader();
  }

  async goBack(): Promise<void> {
    await this.saveController.goBack();
  }

  async canDeactivate(): Promise<boolean> {
    return this.saveController.canDeactivate();
  }

  hasUnsavedChanges(): boolean {
    return this.saveController.hasUnsavedChanges();
  }

  canUndo(): boolean {
    return this.saveController.canUndo();
  }

  canRedo(): boolean {
    return this.saveController.canRedo();
  }

  undo(): void {
    this.saveController.undo();
  }

  redo(): void {
    this.saveController.redo();
  }

  get selectedPage(): BookPage | null {
    return this.activePages[this.activePageIndex] ?? null;
  }

  get activePages(): BookPage[] {
    if (!this.book) return [];
    if (this.activePageSource === 'workbook') {
      return this.activeWorkbook?.pages ?? [];
    }
    return this.book.pages;
  }

  get activePageIndex(): number {
    return this.activePageSource === 'workbook' ? this.selectedWorkbookPageIndex : this.selectedPageIndex;
  }

  /** The number teachers see for a page of the open list; '' for the progress map (not counted). */
  pageNumberText(index: number, pages: BookPage[] = this.activePages): string {
    const number = pageNumberAt(pages, index);
    return number === null ? '' : String(number);
  }

  /** How many pages of the open list carry a number (the progress map doesn't). */
  get numberedPageCount(): number {
    return numberedPageCount(this.activePages);
  }

  get activeWorkbook(): BookWorkbook | null {
    if (!this.book || !this.activeWorkbookId) return null;
    return this.book.workbooks?.find((workbook) => workbook.id === this.activeWorkbookId) ?? null;
  }

  get primaryWorkbook(): BookWorkbook | null {
    return this.book?.workbooks?.[0] ?? null;
  }

  get activePageLabel(): string {
    return this.activePageSource === 'workbook'
      ? this.languageService.translate('workbookLabel')
      : this.languageService.translate('studentBookLabel');
  }

  get mainVirtualPages(): Array<{ page: BookPage; index: number }> {
    return this.getVirtualPages(this.book?.pages ?? []);
  }

  get workbookVirtualPages(): Array<{ page: BookPage; index: number }> {
    return this.getVirtualPages(this.primaryWorkbook?.pages ?? []);
  }

  get mainVirtualTopPadding(): number {
    return this.getVirtualStart(this.book?.pages.length ?? 0) * this.creatorThumbItemHeight;
  }

  get mainVirtualBottomPadding(): number {
    const total = this.book?.pages.length ?? 0;
    return Math.max(0, total - this.getVirtualEnd(total)) * this.creatorThumbItemHeight;
  }

  get workbookVirtualTopPadding(): number {
    return this.getVirtualStart(this.primaryWorkbook?.pages.length ?? 0) * this.creatorThumbItemHeight;
  }

  get workbookVirtualBottomPadding(): number {
    const total = this.primaryWorkbook?.pages.length ?? 0;
    return Math.max(0, total - this.getVirtualEnd(total)) * this.creatorThumbItemHeight;
  }

  get visiblePageCount(): number {
    return this.book?.pages.filter((page) => !page.hidden).length ?? 0;
  }

  get selectedElement(): BookElement | null {
    const page = this.selectedPage;
    if (!page || !this.selectedElementId) return null;
    return page.elements.find((element) => element.id === this.selectedElementId) ?? null;
  }

  getElementLabel(element: BookElement): string {
    return String(element.data?.['label'] || element.type);
  }

  getElementText(element: BookElement): string {
    return String(element.data?.['content'] || element.data?.['text'] || element.data?.['label'] || element.type);
  }

  isUniformSizeElement(element: BookElement): boolean {
    return ['guideDot', 'note', 'game', 'presentation', 'video', 'answerKey', 'speakingAi', 'matchTask', 'tracingTask'].includes(element.type);
  }

  isSquareMarkerElement(element: BookElement): boolean {
    return ['guideDot', 'note', 'game', 'presentation', 'video', 'answerKey', 'speakingAi', 'tracingTask'].includes(element.type);
  }

  getElementWidthPercent(element: BookElement): number {
    return this.roundElementPercent((element.width || 0.08) * 100);
  }

  getElementHeightPercent(element: BookElement): number {
    return this.roundElementPercent((element.height || 0.08) * 100);
  }

  getElementUniformSizePercent(element: BookElement): number {
    return this.roundElementPercent(Math.max(element.width || 0.08, element.height || 0.08) * 100);
  }

  updateElementUniformSizePercent(element: BookElement, value: string | number): void {
    const size = this.normalizeElementPercent(value) / 100;
    this.resizeElementFromCenter(element, size, size);
  }

  updateElementWidthPercent(element: BookElement, value: string | number): void {
    this.resizeElementFromCenter(element, this.normalizeElementPercent(value) / 100, element.height || 0.08);
  }

  updateElementHeightPercent(element: BookElement, value: string | number): void {
    this.resizeElementFromCenter(element, element.width || 0.08, this.normalizeElementPercent(value) / 100);
  }

  getTextMarkSizePercent(element: BookElement): number {
    return this.roundElementPercent((element.height || 0.045) * 100);
  }

  updateTextMarkSizePercent(element: BookElement, value: string | number): void {
    const newHeight = this.normalizeElementPercent(value) / 100;
    const currentHeight = element.height || 0.045;
    const currentWidth = element.width || 0.16;
    const scale = currentHeight > 0 ? newHeight / currentHeight : 1;
    const newWidth = this.clamp(currentWidth * scale, 0.02, 1);
    this.resizeElementFromCenter(element, newWidth, newHeight);
  }

  updateTextMarkText(element: BookElement, value: string): void {
    element.data['text'] = value;
    element.data['imageDataUrl'] = this.createTextImageDataUrl(value, String(element.data['color'] || '#111827'));
    this.markBookDirty();
  }

  updateMarkColor(element: BookElement, value: string): void {
    element.data['color'] = value;
    if (element.type === 'text') {
      element.data['imageDataUrl'] = this.createTextImageDataUrl(String(element.data['text'] || ''), value || '#111827');
    }
    this.markBookDirty();
  }

  defaultMarkColor(element: BookElement): string {
    return element.type === 'highlighter' ? '#fde047' : element.type === 'text' ? '#111827' : '#2563eb';
  }

  // Preset swatch click on an already-placed ink/highlighter/text element — a single
  // discrete change, so one captureHistory() call is enough (unlike the wheel input's
  // continuous drag, which needs the begin/commit pairing around updateMarkColor instead).
  selectExistingMarkColor(element: BookElement, color: string): void {
    this.captureHistory();
    this.updateMarkColor(element, color);
  }

  // The color a NEW text mark starts with (mirrors creatorPenColor/creatorHighlighterColor for
  // the pen/highlighter tools) — editing an already-placed text's color is done via updateMarkColor
  // in the inspector instead, same as ink/highlighter elements.
  selectCreatorTextColor(color: string): void {
    this.creatorTextColor = color;
    if (this.activeCreatorTextInput) {
      this.activeCreatorTextInput.color = color;
    }
  }

  updateCreatorColorFromWheel(event: Event, target: 'pen' | 'highlighter' | 'text'): void {
    const value = (event.target as HTMLInputElement).value;
    if (target === 'pen') this.creatorPenColor = value;
    else if (target === 'highlighter') this.creatorHighlighterColor = value;
    else this.selectCreatorTextColor(value);
  }

  getStrokeWidthPx(element: BookElement): number {
    return this.markController.getStrokeWidthPx(element);
  }

  getElementPolylinePoints(element: BookElement): string {
    const points = Array.isArray(element.data?.['points']) ? element.data['points'] : [];
    return points
      .map((point: { x: number; y: number }) => `${Number(point.x) || 0},${Number(point.y) || 0}`)
      .join(' ');
  }

  getElementAssetUrl(element: BookElement): string {
    return this.mediaController.getElementAssetUrl(element);
  }

  getSelectedElementTypeLabel(): string {
    const type = this.selectedElement?.type;
    if (!type) return '';
    switch (type) {
      case 'guideDot': return this.languageService.translate('creatorGuideDotTypeLabel');
      case 'image': return this.languageService.translate('image');
      case 'video': return this.languageService.translate('videoLabel');
      case 'game': return this.languageService.translate('gameLabel');
      case 'presentation': return this.languageService.translate('presentationMarker');
      case 'note': return this.languageService.translate('noteLabel');
      case 'answerKey': return 'Answer Key';
      case 'speakingAi': return 'AI Speaking';
      case 'ink': return 'Draw Mark';
      case 'highlighter': return 'Highlighter';
      case 'text': return 'Text';
      case 'textTask': return 'Text Task';
      case 'choiceTask': return 'Word Bank Gap';
      case 'circleTask': return 'Circling Choice';
      case 'matchTask': return 'Matching Pair';
      case 'tracingTask': return 'Tracing Task';
      default: return type.charAt(0).toUpperCase() + type.slice(1);
    }
  }

  getPagePdfUrl(page: BookPage, workbook?: BookWorkbook | null): string {
    return this.mediaController.getPagePdfUrl(page, workbook);
  }

  getPageLinkCount(page: BookPage): number {
    return this.workbookLinkController.getPageLinkCount(page);
  }

  readonly trackLinkedChip = (_index: number, chip: LinkedPageChip): string => `${chip.workbookId}:${chip.index}`;

  linkedWorkbookChips(page: BookPage | null): LinkedPageChip[] {
    return this.workbookLinkController.linkedWorkbookChips(page);
  }

  linkedStudentChips(page: BookPage | null): LinkedPageChip[] {
    return this.workbookLinkController.linkedStudentChips(page);
  }

  openLinkedWorkbookPage(chip: LinkedPageChip): void {
    this.workbookLinkController.openLinkedWorkbookPage(chip);
  }

  openStudentPage(index: number): void {
    this.workbookLinkController.openStudentPage(index);
  }

  linkReturnLabel(): string {
    return this.workbookLinkController.linkReturnLabel();
  }

  getLinkedWorkbookPageNumbers(page: BookPage | null): string {
    return this.workbookLinkController.getLinkedWorkbookPageNumbers(page);
  }

  setLinkedWorkbookPageNumbers(page: BookPage | null, value: string): void {
    this.workbookLinkController.setLinkedWorkbookPageNumbers(page, value);
  }

  beginWorkbookLinking(page: BookPage, event?: Event): void {
    this.workbookLinkController.beginWorkbookLinking(page, event);
  }

  isLinkingMainPage(page: BookPage): boolean {
    return this.workbookLinkController.isLinkingMainPage(page);
  }

  isWorkbookPageLinked(workbookId: string, pageId: string): boolean {
    return this.workbookLinkController.isWorkbookPageLinked(workbookId, pageId);
  }

  toggleWorkbookPageLink(workbook: BookWorkbook, page: BookPage, event?: Event): void {
    this.workbookLinkController.toggleWorkbookPageLink(workbook, page, event);
  }

  getWorkbookLinksForPage(page: BookPage | null): WorkbookLink[] {
    return this.workbookLinkController.getWorkbookLinksForPage(page);
  }

  isProgressMapPage(page: BookPage | null): boolean {
    return this.progressMapController.isProgressMapPage(page);
  }

  getProgressNavigationMode(page: BookPage | null): ProgressNavigationMode {
    return this.progressMapController.getProgressNavigationMode(page);
  }

  toggleProgressNavigationMode(): void {
    this.progressMapController.toggleProgressNavigationMode();
  }

  isProgressUnitSelected(unit: ProgressMapUnit): boolean {
    return this.progressMapController.isProgressUnitSelected(unit);
  }

  selectProgressUnit(unit: ProgressMapUnit): void {
    this.progressMapController.selectProgressUnit(unit);
  }

  selectedProgressUnit(page: BookPage | null): ProgressMapUnit | null {
    return this.progressMapController.selectedProgressUnit(page);
  }

  getProgressUnits(page: BookPage | null): ProgressMapUnit[] {
    return this.progressMapController.getProgressUnits(page);
  }

  trackByProgressUnitId = (index: number, unit: ProgressMapUnit): string => {
    return this.progressMapController.trackByProgressUnitId(index, unit);
  };

  trackByProgressLessonId = (index: number, lesson: ProgressMapLesson): string => {
    return this.progressMapController.trackByProgressLessonId(index, lesson);
  };

  addProgressUnit(): void {
    this.progressMapController.addProgressUnit();
  }

  /** The + on the map's route: a new unit right after unit \`index\` (-1 = at the start). */
  addProgressUnitAfter(index: number): void {
    this.progressMapController.addProgressUnit(index);
  }

  removeProgressUnit(unit: ProgressMapUnit): void {
    this.progressMapController.removeProgressUnit(unit);
  }

  moveProgressUnit(unit: ProgressMapUnit, direction: -1 | 1): void {
    this.progressMapController.moveProgressUnit(unit, direction);
  }

  updateProgressUnitName(unit: ProgressMapUnit, value: string): void {
    this.progressMapController.updateProgressUnitName(unit, value);
  }

  addProgressLesson(unit: ProgressMapUnit): void {
    this.progressMapController.addProgressLesson(unit);
  }

  removeProgressLesson(unit: ProgressMapUnit, lesson: ProgressMapLesson): void {
    this.progressMapController.removeProgressLesson(unit, lesson);
  }

  moveProgressLesson(unit: ProgressMapUnit, lesson: ProgressMapLesson, direction: -1 | 1): void {
    this.progressMapController.moveProgressLesson(unit, lesson, direction);
  }

  updateProgressLessonName(lesson: ProgressMapLesson, value: string): void {
    this.progressMapController.updateProgressLessonName(lesson, value);
  }

  getProgressLessonTargetOptions(): { value: string; label: string }[] {
    return this.progressMapController.getProgressLessonTargetOptions();
  }

  getProgressLessonPages(lesson: ProgressMapLesson): ProgressMapLessonPage[] {
    return this.progressMapController.getProgressLessonPages(lesson);
  }

  getProgressLessonPageLabel(ref: ProgressMapLessonPage): string {
    return this.progressMapController.getProgressLessonPageLabel(ref);
  }

  addProgressLessonPage(lesson: ProgressMapLesson, value: string): void {
    this.progressMapController.addProgressLessonPage(lesson, value);
  }

  removeProgressLessonPage(lesson: ProgressMapLesson, ref: ProgressMapLessonPage): void {
    this.progressMapController.removeProgressLessonPage(lesson, ref);
  }

  getPageSearchQuery(lesson: ProgressMapLesson): string {
    return this.progressMapController.getPageSearchQuery(lesson);
  }

  setPageSearchQuery(lesson: ProgressMapLesson, value: string): void {
    this.progressMapController.setPageSearchQuery(lesson, value);
  }

  getFilteredLessonPageOptions(lesson: ProgressMapLesson): { value: string; label: string }[] {
    return this.progressMapController.getFilteredLessonPageOptions(lesson);
  }

  goToProgressLessonPage(ref: ProgressMapLessonPage): void {
    this.progressMapController.goToProgressLessonPage(ref);
  }

  trackByPageOptionValue = (index: number, option: { value: string; label: string }): string => {
    return this.progressMapController.trackByPageOptionValue(index, option);
  };

  hasContentPage(): boolean {
    return this.progressMapController.hasContentPage();
  }

  goToContentPage(): void {
    this.progressMapController.goToContentPage();
  }

  shouldShowPageStarter(): boolean {
    const page = this.selectedPage;
    if (!page) return this.activePageSource === 'workbook' && !this.primaryWorkbook;
    return page.type === 'blank' && page.elements.length === 0;
  }

  beginHistoryCapture(): void {
    this.saveController.beginHistoryCapture();
  }

  commitHistoryCapture(): void {
    this.saveController.commitHistoryCapture();
  }

  startPageJump(): void {
    this.navigationController.startPageJump();
  }

  commitPageJump(): void {
    this.navigationController.commitPageJump();
  }

  cancelPageJump(): void {
    this.navigationController.cancelPageJump();
  }

  getGuideDotAudioFiles(element: BookElement): string[] {
    return this.getGuideDotTracks(element).map((track) => track.src);
  }

  getTextTaskAnswers(element: BookElement): string[] {
    return this.taskSettingsController.getTextTaskAnswers(element);
  }

  updateTextTaskAnswer(element: BookElement, index: number, value: string): void {
    this.taskSettingsController.updateTextTaskAnswer(element, index, value);
  }

  removeTextTaskAnswer(element: BookElement, index: number): void {
    this.taskSettingsController.removeTextTaskAnswer(element, index);
  }

  setTextTaskFreeAnswer(element: BookElement, free: boolean): void {
    this.taskSettingsController.setTextTaskFreeAnswer(element, free);
  }

  getChoiceTaskBanks(): BookWordBank[] {
    return this.taskSettingsController.getChoiceTaskBanks();
  }

  getChoiceTaskBank(element: BookElement): BookWordBank | null {
    return this.taskSettingsController.getChoiceTaskBank(element);
  }

  getChoiceTaskCorrectText(element: BookElement): string {
    return this.taskSettingsController.getChoiceTaskCorrectText(element);
  }

  getWordBankOptions(bank: BookWordBank): BookWordBankOption[] {
    return this.taskSettingsController.getWordBankOptions(bank);
  }

  getWordBankLabel(bank: BookWordBank): string {
    return this.taskSettingsController.getWordBankLabel(bank);
  }

  createWordBankForTask(element: BookElement): void {
    this.taskSettingsController.createWordBankForTask(element);
  }

  selectChoiceTaskBank(element: BookElement, bankId: string): void {
    this.taskSettingsController.selectChoiceTaskBank(element, bankId);
  }

  updateWordBankOption(bank: BookWordBank, index: number, value: string): void {
    this.taskSettingsController.updateWordBankOption(bank, index, value);
  }

  removeWordBankOption(bank: BookWordBank, index: number): void {
    this.taskSettingsController.removeWordBankOption(bank, index);
  }

  setChoiceTaskCorrectOption(element: BookElement, optionId: string): void {
    this.taskSettingsController.setChoiceTaskCorrectOption(element, optionId);
  }

  setCircleTaskCorrect(element: BookElement, correct: boolean): void {
    this.taskSettingsController.setCircleTaskCorrect(element, correct);
  }

  setTracingPartGraded(element: BookElement, partId: string, graded: boolean): void {
    this.taskSettingsController.setTracingPartGraded(element, partId, graded);
  }

  setTracingAnyOrder(element: BookElement, anyOrder: boolean): void {
    this.taskSettingsController.setTracingAnyOrder(element, anyOrder);
  }

  getMatchTaskGroupIds(): string[] {
    return this.taskSettingsController.getMatchTaskGroupIds();
  }

  getMatchTaskGroupLabel(groupId: string): string {
    return this.taskSettingsController.getMatchTaskGroupLabel(groupId);
  }

  getMatchTaskPairNumber(element: BookElement): number {
    return this.taskSettingsController.getMatchTaskPairNumber(element);
  }

  getMatchTaskSideLabel(element: BookElement): string {
    return this.taskSettingsController.getMatchTaskSideLabel(element);
  }

  isPendingMatchEndpoint(element: BookElement): boolean {
    return this.taskSettingsController.isPendingMatchEndpoint(element);
  }

  setMatchTaskGroup(element: BookElement, groupId: string): void {
    this.taskSettingsController.setMatchTaskGroup(element, groupId);
  }

  createMatchTaskGroup(element: BookElement): void {
    this.taskSettingsController.createMatchTaskGroup(element);
  }

  getGuideDotTracks(element: BookElement): GuideAudioTrack[] {
    return getGuideTracks(element);
  }

  getSelectedGuideTrack(element: BookElement): GuideAudioTrack | null {
    const tracks = this.getGuideDotTracks(element);
    return tracks.find((track) => track.id === this.selectedGuideTrackId) ?? tracks[0] ?? null;
  }

  getSelectedGuidePin(element: BookElement): GuideTimelinePin | null {
    const track = this.getSelectedGuideTrack(element);
    return track?.pins.find((pin) => pin.id === this.selectedGuidePinId) ?? null;
  }

  getSelectedTimelinePin(track: GuideAudioTrack): GuideTimelinePin | null {
    return track.pins.find((pin) => pin.id === this.selectedGuidePinId) ?? null;
  }

  getGuidePinSequence(element: BookElement) {
    return getOrderedGuidePins(element);
  }

  getGuideTrackDuration(track: GuideAudioTrack): number {
    const duration = Number(track.duration || (this.previewGuideTrackId === track.id ? this.previewGuideDuration : 0));
    const lastPinTime = Math.max(0, ...(track.pins || []).map((pin) => Number(pin.time) || 0));
    return Math.max(1, Number.isFinite(duration) ? duration : 0, lastPinTime);
  }

  /**
   * Loudness bars for a guide-dot recording, like the ✂️ cut panel, so the teacher can see where
   * speech starts and ends. Read once per file (copies of a dot share one file) and kept in memory.
   */
  getGuideTrackWave(track: GuideAudioTrack): GuideTrackWave | null {
    const src = track.src;
    if (!src || !this.book) return null;
    const cached = this.guideTrackWaves.get(src);
    if (cached !== undefined) return cached || null;
    this.guideTrackWaves.set(src, null);
    const url = this.bookLibrary.getAssetUrl(this.book.id, src);
    if (!url) return null;
    void (async () => {
      try {
        const response = await fetch(url);
        if (!response.ok) return;
        const audio = await decodeAudioMono(await response.blob());
        if (!audio.duration) return;
        this.guideTrackWaves.set(src, {
          peaks: audioPeaks(audio.samples, GUIDE_WAVE_BARS),
          duration: audio.duration
        });
        this.cdr.markForCheck();
      } catch {
        // No bars for a file the browser can't read; the plain line stays.
      }
    })();
    return null;
  }

  /** Width of the bars as a share of the timeline (the timeline can run past the file for a late pin). */
  getGuideWaveWidth(track: GuideAudioTrack, wave: GuideTrackWave): number {
    return Math.min(100, (wave.duration / this.getGuideTrackDuration(track)) * 100);
  }

  getGuideWaveBarState(track: GuideAudioTrack, wave: GuideTrackWave, index: number): 'outside' | 'played' | 'inside' {
    const time = ((index + 0.5) / wave.peaks.length) * wave.duration;
    const range = this.getGuideTrackTrimRange(track);
    if (time < range.start || time > range.end) return 'outside';
    return time <= this.getGuideTrackCurrentTime(track) ? 'played' : 'inside';
  }

  formatGuideTime(value: number): string {
    const safe = Math.max(0, Number(value) || 0);
    const minutes = Math.floor(safe / 60);
    const seconds = safe - minutes * 60;
    return `${String(minutes).padStart(2, '0')}:${seconds.toFixed(2).padStart(5, '0')}`;
  }

  trackByGuideTrackId(_index: number, track: GuideAudioTrack): string {
    return track.id;
  }

  trackByGuidePinId(_index: number, item: { pin: GuideTimelinePin }): string {
    return item.pin.id;
  }

  getGuideTrackCurrentTime(track: GuideAudioTrack): number {
    if (this.previewGuideTrackId === track.id) {
      return this.clamp(this.previewGuideCurrentTime, 0, this.getGuideTrackDuration(track));
    }
    return this.clamp(this.guideTrackSeekTimes[track.id] ?? 0, 0, this.getGuideTrackDuration(track));
  }

  prepareGuideTrackSeek(event: Event, element: BookElement, track: GuideAudioTrack): void {
    this.guidePreviewController.prepareGuideTrackSeek(event, element, track);
  }

  seekGuideTrack(event: Event, element: BookElement, track: GuideAudioTrack): void {
    this.guidePreviewController.seekGuideTrack(event, element, track);
  }

  startGuideTrackSeekDrag(event: PointerEvent, element: BookElement, track: GuideAudioTrack): void {
    this.guidePreviewController.startGuideTrackSeekDrag(event, element, track);
  }

  startGuideTimelinePinDrag(
    event: PointerEvent,
    element: BookElement,
    track: GuideAudioTrack,
    pin: GuideTimelinePin
  ): void {
    this.guidePreviewController.startGuideTimelinePinDrag(event, element, track, pin);
  }

  startGuidePagePinDrag(event: PointerEvent, element: BookElement, pin: GuideTimelinePin): void {
    this.guidePreviewController.startGuidePagePinDrag(event, element, pin);
  }

  startGuideTrimDrag(event: PointerEvent, element: BookElement, track: GuideAudioTrack, edge: 'start' | 'end'): void {
    this.guidePreviewController.startGuideTrimDrag(event, element, track, edge);
  }

  resetGuideTrackTrim(element: BookElement, track: GuideAudioTrack): void {
    this.guidePreviewController.resetGuideTrackTrim(element, track);
  }

  isGuideTrackTrimmed(track: GuideAudioTrack): boolean {
    return isGuideTrackTrimmed(track);
  }

  getGuideTrackTrimRange(track: GuideAudioTrack): { start: number; end: number } {
    return getGuideTrackTrimRange(track, this.getGuideTrackDuration(track));
  }

  isPinOutsideGuideTrim(track: GuideAudioTrack, pin: GuideTimelinePin): boolean {
    return this.guidePreviewController.isPinOutsideGuideTrim(track, pin);
  }

  isSelectedGuidePinOutsideTrim(element: BookElement): boolean {
    const track = this.getSelectedGuideTrack(element);
    const pin = this.getSelectedGuidePin(element);
    return !!track && !!pin && this.isPinOutsideGuideTrim(track, pin);
  }

  getAssetFileName(relativePath: string): string {
    return String(relativePath || '').split(/[\\/]/).filter(Boolean).pop() || 'Asset';
  }

  formatBytes(bytes?: number): string {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
  }

  trackByPageId(index: number, page: BookPage): string {
    return page.id || String(index);
  }

  trackByVirtualPageId(_index: number, item: { page: BookPage; index: number }): string {
    return item.page.id || String(item.index);
  }

  private createId(prefix: string): string {
    if (crypto.randomUUID) {
      return `${prefix}-${crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  private createBlankPage(): BookPage {
    return {
      id: this.createId('blank'),
      type: 'blank',
      rotation: 0,
      backgroundColor: '#ffffff',
      elements: []
    };
  }

  private createProgressMapPage(): BookPage {
    return {
      id: this.createId('page'),
      type: 'progressMap',
      backgroundColor: '#ffffff',
      elements: [],
      progressUnits: []
    };
  }

  private ensureSelectedPageForStarter(): void {
    if (!this.book) return;
    if (this.selectedPage) return;
    if (this.activePageSource !== 'workbook') return;

    const now = new Date().toISOString();
    const workbook: BookWorkbook = {
      id: this.createId('workbook'),
      title: 'Workbook',
      pages: [this.createBlankPage()],
      createdAt: now,
      updatedAt: now
    };
    this.captureHistory();
    this.book.workbooks = [workbook, ...(this.book.workbooks || [])];
    this.activeWorkbookId = workbook.id;
    this.selectedWorkbookPageIndex = 0;
    this.pageJumpValue = '1';
  }

  private parsePageNumberList(value: string, maxPage: number): number[] {
    return this.workbookLinkController.parsePageNumberList(value, maxPage);
  }

  private removeDeletedWorkbookPageLinks(workbook: BookWorkbook): void {
    this.workbookLinkController.removeDeletedWorkbookPageLinks(workbook);
  }

  private removeWorkbookLinks(workbookId: string): void {
    this.workbookLinkController.removeWorkbookLinks(workbookId);
  }

  private clonePage(page: BookPage): BookPage {
    return {
      ...page,
      wordBanks: JSON.parse(JSON.stringify(page.wordBanks || [])) as BookWordBank[],
      elements: page.elements.map((element) => ({
        ...this.cloneElement(element),
        id: this.createId(element.type)
      }))
    };
  }

  private addElement(
    type: BookElementType,
    data: Record<string, unknown>,
    width: number,
    height: number,
    centerX?: number,
    centerY?: number
  ): BookElement | null {
    const page = this.selectedPage;
    if (!page) return null;

    const x = centerX !== undefined ? this.clamp(centerX - width / 2, 0, 1 - width) : Math.max(0, (1 - width) / 2);
    const y = centerY !== undefined ? this.clamp(centerY - height / 2, 0, 1 - height) : Math.max(0, (1 - height) / 2);
    const element: BookElement = {
      id: this.createId(type),
      type,
      x,
      y,
      width,
      height,
      data
    };
    page.elements.push(element);
    this.selectedElementId = element.id;
    return element;
  }

  // Arms "click to place" mode for a marker-style tool (image, video, focus, etc.) instead
  // of dropping it dead-center — mirrors the click-to-place task tools (matching, text task, ...).
  armMarkerPlacement(
    type: BookElementType,
    data: Record<string, unknown>,
    width: number,
    height: number,
    onPlaced?: (element: BookElement) => void
  ): void {
    if (this.pendingMarkerPlacement?.type === type) {
      this.pendingMarkerPlacement = null;
      return;
    }
    this.clearCreatorMarkModes();
    this.clearTaskPlacementModes();
    this.placingGuidePin = false;
    this.selectedElementId = null;
    this.pendingMarkerPlacement = { type, data, width, height, onPlaced };
  }

  placePendingMarker(event: PointerEvent): void {
    const pending = this.pendingMarkerPlacement;
    const rect = this.editorCanvas?.nativeElement.getBoundingClientRect();
    if (!pending || !rect?.width || !rect.height) return;
    event.preventDefault();
    event.stopPropagation();
    this.pendingMarkerPlacement = null;
    this.captureHistory();
    const centerX = this.clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const centerY = this.clamp((event.clientY - rect.top) / rect.height, 0, 1);
    const element = this.addElement(pending.type, pending.data, pending.width, pending.height, centerX, centerY);
    if (element) {
      pending.onPlaced?.(element);
    }
    this.lastTaskDrawAt = Date.now();
  }

  private captureHistory(): void {
    this.saveController.captureHistory();
  }

  private resizeElementFromCenter(element: BookElement, nextWidth: number, nextHeight: number): void {
    if (this.isFixedCreatorMark(element)) return;
    const currentWidth = element.width || 0.08;
    const currentHeight = element.height || 0.08;
    const centerX = element.x + currentWidth / 2;
    const centerY = element.y + currentHeight / 2;
    const minimumSize = this.getMinimumElementSize();
    const width = this.clamp(nextWidth, minimumSize, 1);
    const height = this.clamp(nextHeight, minimumSize, 1);
    element.width = width;
    element.height = height;
    element.x = this.clamp(centerX - width / 2, 0, Math.max(0, 1 - width));
    element.y = this.clamp(centerY - height / 2, 0, Math.max(0, 1 - height));
    this.markBookDirty();
    this.scheduleCreatorInteractionRefresh();
  }

  private normalizeElementPercent(value: string | number): number {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) return this.minimumElementSizePercent;
    return this.clamp(numericValue, this.minimumElementSizePercent, 100);
  }

  private getMinimumElementSize(): number {
    return this.minimumElementSizePercent / 100;
  }

  private roundElementPercent(value: number): number {
    return Math.round(value * 10) / 10;
  }

  private clearHistory(): void {
    this.saveController.clearHistory();
  }

  private insertElementCopy(source: BookElement, offset: number): void {
    this.elementController.insertElementCopy(source, offset);
  }

  private cloneElement(element: BookElement): BookElement {
    return this.elementController.cloneElement(element);
  }

  private ensureActiveChoiceWordBank(page: BookPage): BookWordBank {
    page.wordBanks ??= [];
    this.activeChoiceWordBankId ||= this.createId('word-bank');
    return page.wordBanks.find((bank) => bank.id === this.activeChoiceWordBankId)
      || this.createWordBank(page, this.activeChoiceWordBankId);
  }

  private createWordBank(page: BookPage, id = this.createId('word-bank')): BookWordBank {
    page.wordBanks ??= [];
    const bank: BookWordBank = {
      id,
      options: [{ id: this.createId('word-option'), text: '' }]
    };
    page.wordBanks.push(bank);
    return bank;
  }

  private pruneUnusedWordBanks(page: BookPage): void {
    if (!page.wordBanks?.length) return;
    const usedBankIds = new Set(
      page.elements
        .filter((element) => element.type === 'choiceTask')
        .map((element) => getChoiceTaskBankId(element))
        .filter(Boolean)
    );
    page.wordBanks = page.wordBanks.filter((bank) => usedBankIds.has(bank.id));
  }

  private discardPendingMatchEndpoint(): void {
    this.taskPlacementController.discardPendingMatchEndpoint();
  }

  private discardIncompleteTracingElement(): void {
    this.tracingController.discardIncompleteTracingElement();
  }

  private syncPendingMatchEndpoint(): void {
    this.taskPlacementController.syncPendingMatchEndpoint();
  }

  private getAllCreatorPages(): BookPage[] {
    if (!this.book) return [];
    return [
      ...this.book.pages,
      ...(this.book.workbooks || []).flatMap((workbook) => workbook.pages || [])
    ];
  }

  private startGuideTrackPreview(element: BookElement, track: GuideAudioTrack, startTime: number): void {
    this.guidePreviewController.startGuideTrackPreview(element, track, startTime);
  }

  private seekGuideTrackTo(element: BookElement, track: GuideAudioTrack, value: number): void {
    this.guidePreviewController.seekGuideTrackTo(element, track, value);
  }

  private applyCreatorGuideState(element: BookElement, track: GuideAudioTrack, time: number): void {
    this.guidePreviewController.applyCreatorGuideState(element, track, time);
  }

  private async ensureGuideTrackDuration(track: GuideAudioTrack): Promise<void> {
    await this.guidePreviewController.ensureGuideTrackDuration(track);
  }

  private updateTimelinePinFromPointer(clientX: number): void {
    this.guidePreviewController.updateTimelinePinFromPointer(clientX);
  }

  private updatePagePinFromPointer(clientX: number, clientY: number): void {
    this.guidePreviewController.updatePagePinFromPointer(clientX, clientY);
  }

  private scheduleGuidePinDragFrame(): void {
    this.guidePreviewController.scheduleGuidePinDragFrame();
  }

  private flushGuidePinDragFrame(): void {
    this.guidePreviewController.flushGuidePinDragFrame();
  }

  private scheduleTracingPointDragFrame(): void {
    this.tracingController.scheduleTracingPointDragFrame();
  }

  private flushTracingPointDragFrame(): void {
    this.tracingController.flushTracingPointDragFrame();
  }

  private applyPendingGuidePinPointer(): void {
    this.guidePreviewController.applyPendingGuidePinPointer();
  }

  private getOrderedGuidePinById(element: BookElement, pinId: string): GuideTimelinePin | null {
    return this.guidePreviewController.getOrderedGuidePinById(element, pinId);
  }

  private sortGuidePins(track: GuideAudioTrack): void {
    this.guidePreviewController.sortGuidePins(track);
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  private getGuideTextDelay(text: string): number {
    const trimmed = String(text || '').trim();
    if (!trimmed) return 1400;
    return this.clamp(1200 + trimmed.length * 45, 1800, 5200);
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  private readStoredInspectorWidth(): number {
    try {
      const raw = Number(localStorage.getItem(this.inspectorWidthStorageKey));
      return Number.isFinite(raw) && raw > 0
        ? this.clamp(raw, this.inspectorMinWidthPx, this.inspectorMaxWidthPx)
        : this.inspectorWidthPx;
    } catch {
      return this.inspectorWidthPx;
    }
  }

  private persistInspectorWidth(): void {
    try {
      localStorage.setItem(this.inspectorWidthStorageKey, String(Math.round(this.inspectorWidthPx)));
    } catch { /* storage unavailable */ }
  }

  private createTextImageDataUrl(text: string, color: string): string {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return '';

    const font = 'bold 96px Arial, sans-serif';
    const maxLineWidth = 1200;
    const lines = this.wrapTextLines(context, text, maxLineWidth, font);
    const lineHeight = 110;
    const padding = 2;
    const measuredWidth = Math.max(1, ...lines.map((line) => context.measureText(line || ' ').width));
    const width = Math.ceil(measuredWidth + padding * 2);
    const height = Math.max(1, Math.ceil(padding * 2 + lines.length * lineHeight));
    canvas.width = width;
    canvas.height = height;
    context.clearRect(0, 0, width, height);
    context.font = font;
    context.fillStyle = color || '#111827';
    context.textBaseline = 'top';
    context.lineJoin = 'round';
    lines.forEach((line, index) => {
      context.fillText(line, padding, padding + index * lineHeight);
    });
    return canvas.toDataURL('image/png');
  }

  private wrapTextLines(context: CanvasRenderingContext2D, text: string, maxWidth: number, font: string): string[] {
    context.font = font;
    const sourceLines = String(text || '').split(/\r?\n/);
    const lines: string[] = [];
    for (const sourceLine of sourceLines) {
      const words = sourceLine.split(/\s+/).filter(Boolean);
      if (!words.length) {
        lines.push('');
        continue;
      }
      let line = '';
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (context.measureText(next).width <= maxWidth || !line) {
          line = next;
        } else {
          lines.push(line);
          line = word;
        }
      }
      lines.push(line);
    }
    return lines.length ? lines : [''];
  }

  private isExternalUrl(value: string): boolean {
    return this.mediaController.isExternalUrl(value);
  }

  private refreshSelectedPageRender(): void {
    const page = this.selectedPage;
    const sourcePdf = page?.sourcePdf || this.activeWorkbook?.sourcePdf || this.book?.sourcePdf;
    if (!this.book || !page || page.type !== 'pdf' || !sourcePdf) {
      this.pageAspectRatio = '3 / 4';
      this.selectedPdfUrl = '';
      this.selectedElementId = null;
      this.lastPdfRenderKey = null;
      this.updateCreatorCanvasWidth();
      return;
    }
    // Replacing a PDF reuses the same on-disk path (assets/source.pdf), so this URL is
    // otherwise identical before and after — Angular's ngOnChanges on <app-pdf-page-canvas>
    // wouldn't even see sourceUrl change, let alone refetch it. The version suffix forces both.
    // It is pdfVersion (changes only when a PDF may have changed), not updatedAt: that changed
    // on every save and re-opened the whole PDF — the white page after saving.
    const baseUrl = this.bookLibrary.getAssetUrl(this.book.id, sourcePdf);
    const version = encodeURIComponent(this.pdfVersion || '');
    this.selectedPdfUrl = version ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}v=${version}` : baseUrl;
    const renderKey = `${this.selectedPdfUrl}|${page.pdfPage || 1}|${this.getPageRotation(page)}`;
    // <app-pdf-page-canvas> only re-renders (and re-reports its measured pageSize) when its
    // sourceUrl/pageNumber/rotation inputs actually change (see its ngOnChanges). Resetting
    // pageAspectRatio to the 3:4 placeholder here unconditionally left it permanently stuck
    // there whenever this ran twice in a row for the same page with nothing to trigger a
    // fresh measurement — e.g. the reader's "warm navigation" back to the creator calls
    // applyLoadedBook (and this) twice for the same page. Every dot/pencil icon is
    // positioned as a % of this box, so a stuck wrong ratio silently shifted them relative
    // to the real PDF page underneath.
    if (renderKey !== this.lastPdfRenderKey) {
      this.pageAspectRatio = '3 / 4';
      this.lastPdfRenderKey = renderKey;
    }
    this.selectedElementId = null;
    this.updateCreatorCanvasWidth();
  }

  private updateCreatorCanvasWidth(afterLayout?: () => void): void {
    this.layoutController.updateCreatorCanvasWidth(afterLayout);
  }

  private getCreatorZoomAnchor(): { x: number; y: number } | null {
    return this.layoutController.getCreatorZoomAnchor();
  }

  private restoreCreatorZoomAnchor(anchor: { x: number; y: number }): void {
    this.layoutController.restoreCreatorZoomAnchor(anchor);
  }

  private centerCreatorZoom(): void {
    this.layoutController.centerCreatorZoom();
  }

  private getPageAspectRatioNumber(page = this.selectedPage): number {
    return this.layoutController.getPageAspectRatioNumber(page);
  }

  private getRotatedAspectRatio(baseAspect: number, page: BookPage | null | undefined): number {
    return this.layoutController.getRotatedAspectRatio(baseAspect, page);
  }

  private normalizePageRotation(value: unknown): number {
    return this.layoutController.normalizePageRotation(value);
  }

  private isSidewaysRotation(rotation: number): boolean {
    return this.layoutController.isSidewaysRotation(rotation);
  }

  private async attachReturnedTopic(): Promise<void> {
    if (await this.presentationController.attachReturnedPresentation()) return;
    await this.gameController.attachReturnedTopic();
  }

  private async saveGameTopicSnapshot(element: BookElement, topicId: number) {
    return this.gameController.saveGameTopicSnapshot(element, topicId);
  }

  private blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error('Could not read media.'));
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(blob);
    });
  }

  private async confirmSaveBeforeLeaving(): Promise<boolean> {
    return this.saveController.confirmSaveBeforeLeaving();
  }

  private async saveBeforeBookFileUpload(): Promise<boolean> {
    return this.saveController.saveBeforeBookFileUpload();
  }

  private markBookClean(): void {
    this.saveController.markBookClean();
  }

  private getVirtualPages(pages: BookPage[]): Array<{ page: BookPage; index: number }> {
    return this.virtualPageController.getVirtualPages(pages);
  }

  private getVirtualStart(total: number): number {
    return this.virtualPageController.getVirtualStart(total);
  }

  private getVirtualEnd(total: number): number {
    return this.virtualPageController.getVirtualEnd(total);
  }

  private getCachedAssetUrl(relativePath: string): string {
    return this.mediaController.getCachedAssetUrl(relativePath);
  }

  private getWarmNavigationBook(bookId: string): InteractiveBook | null {
    return this.loadingController.getWarmNavigationBook(bookId);
  }

  private applyLoadedBook(book: InteractiveBook | null): void {
    this.loadingController.applyLoadedBook(book);
  }

  private applyNavigationPageState(): void {
    this.loadingController.applyNavigationPageState();
  }
}

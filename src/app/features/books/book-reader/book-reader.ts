import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, HostListener, NgZone, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { PresentationService } from '../../../core/presentations';
import { LINK_SOURCES, PresentationLinkService, toLinkTarget } from '../../../core/presentation-links';
import { SwipeDirective } from '../../../shared/swipe.directive';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { loadHtml2Canvas } from '../html2canvas-loader';
import { READER_SHORTCUTS } from '../book-shortcuts';
import { Subscription } from 'rxjs';
import { BookLibraryService } from '../../../core/book-library';
import { GuidePitchService } from '../../../core/guide-pitch';
import { DbService } from '../../../core/db';
import { normalizeCefrLevel, normalizeSpeakingExam, normalizeStoryBubble } from '../../../core/db.model';
import { LanguageService } from '../../../core/language';
import { showAppNotification } from '../../../core/notification';
import { PlatformFileService } from '../../../core/platform-file';
import { BookTaskResponseService } from '../../../core/book-task-responses';
import { BookSpeakingAttemptService } from '../../../core/book-speaking-attempts';
import { BookPageProgressService } from '../../../core/book-page-progress';
import { BookLastPositionService } from '../../../core/book-last-position';
import { AiSpeakingRuntimeService, AiSpeakingRuntimeStatus, AiSpeakingSessionFeedbackResult, AiSpeakingTaskConfig, AiSpeakingTurn } from '../../../core/ai-speaking-runtime';
import { ConfirmationService } from '../../../shared/confirmation';
import { isBookTaskElement } from '../../../core/book-tasks';
import {
  BookAnnotationStroke,
  BookAnnotationText,
  BookAnnotations,
  BookElement,
  BookLessonProgress,
  BookTaskResponse,
  GuideTimelinePin,
  BookWorkbook,
  BookPage,
  BookPageAnnotations,
  BookSpeakingAttempt,
  BookWordBankOption,
  WorkbookLink,
  InteractiveBook,
  ProgressMapLesson,
  ProgressMapUnit,
  getAnswerKeyImageText,
  getLessonPageRefs,
  getProgressNavigationMode,
  stripDraftElements,
  numberedPageCount,
  pageIndexForNumber,
  pageNumberAt
} from '../../../core/book.model';
import { normalizeBookGuideTimelines } from '../../../core/guide-timeline';
import {
  getOrderedTracingPoints,
  isTracingElementUsable,
  normalizeBookTracingElements,
  OrderedTracingPoint
} from '../../../core/book-tracing';
import { normalizeAllowedActivityIds } from '../../topics/activity-select/activity-restriction';
import {
  BakedDrawingCanvas,
  MAX_BOOK_TOPIC_SNAPSHOT_BYTES,
  ReaderAnnotationAction,
  ReaderMatchLine,
  SpeakingChatTurn,
  SpeakingSessionSummary
} from './book-reader.types';
import {
  clamp,
  getClampedFocusRect
} from './book-reader-geometry';
import {
  dataUrlToBlob,
  getSafeBookTopicItems
} from './book-reader-topic-snapshot';
import { BookReaderSpeakingPanelComponent } from './book-reader-speaking-panel';
import { BookReaderProgressMapComponent } from './book-reader-progress-map';
import { BookReaderTaskController } from './book-reader-task-controller';
import { BookReaderTracingController } from './book-reader-tracing-controller';
import { BookReaderGuideController } from './book-reader-guide-controller';
import { BookReaderSpeakingPackController } from './book-reader-speaking-pack-controller';
import { BookReaderSpeakingSessionController } from './book-reader-speaking-session-controller';
import { BookReaderSpeakingPlaybackController } from './book-reader-speaking-playback-controller';
import { BookReaderSpeakingRecordingController } from './book-reader-speaking-recording-controller';
import { BookReaderSpeakingAiController } from './book-reader-speaking-ai-controller';
import { BookReaderNavigationController } from './book-reader-navigation-controller';
import { BookReaderMediaController } from './book-reader-media-controller';
import { BookReaderAnnotationController } from './book-reader-annotation-controller';
import { BookReaderFocusController } from './book-reader-focus-controller';
import { BookReaderVideoController } from './book-reader-video-controller';
import { BookReaderLayoutController } from './book-reader-layout-controller';
import { BookReaderProgressController } from './book-reader-progress-controller';
import { cloneTextAnnotation } from './book-reader-annotation-utils';
import { IconChoice, placeIconChoice } from './book-reader-icon-choice';
import { IconLink, iconLinkCount, iconLinks, updateIconLink } from '../../../core/book-icon-links';
import { BookReaderPageFrameComponent } from './book-reader-page-frame';
import { PdfPageCanvasComponent, PdfPrefetchRequest } from '../pdf-page-canvas/pdf-page-canvas';
import { SubtitleSession, VideoSubtitlesService, bookVideoSubtitles } from '../../../core/subtitles/video-subtitles';
import { SubtitleLine, lineIndexAt } from '../../../core/subtitles/subtitle-lines';

@Component({
  selector: 'app-book-reader',
  standalone: false,
  templateUrl: './book-reader.html',
  styleUrls: [
    './book-reader.css',
    './book-reader-controls.css',
    './book-reader-stage.css',
    './book-reader-elements.css',
    './book-reader-overlays.css',
    './book-reader-responsive.css'
  ]
})
export class BookReaderComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild(SwipeDirective) swipeDir?: SwipeDirective;
  @ViewChild('readerSpread') readerSpread?: ElementRef<HTMLElement>;
  @ViewChild('readerStage') readerStage?: ElementRef<HTMLElement>;
  @ViewChild('readerCanvasShell') readerCanvasShell?: ElementRef<HTMLElement>;
  @ViewChild('expandedVideo') expandedVideo?: ElementRef<HTMLVideoElement>;
  @ViewChild('expandedVideoFrame') expandedVideoFrame?: ElementRef<HTMLElement>;
  @ViewChild('guidePinMediaFrame') guidePinMediaFrame?: ElementRef<HTMLElement>;
  @ViewChild(BookReaderSpeakingPanelComponent) speakingPanel?: BookReaderSpeakingPanelComponent;
  @ViewChild(BookReaderProgressMapComponent) progressMapComponent?: BookReaderProgressMapComponent;

  readonly readerContext = this;
  private readonly taskController = new BookReaderTaskController(this);
  private readonly tracingController = new BookReaderTracingController(this);
  private readonly guideController = new BookReaderGuideController(this);
  private readonly speakingPackController = new BookReaderSpeakingPackController(this);
  private readonly speakingSessionController = new BookReaderSpeakingSessionController(this);
  private readonly speakingPlaybackController = new BookReaderSpeakingPlaybackController(this);
  private readonly speakingRecordingController = new BookReaderSpeakingRecordingController(this);
  private readonly speakingAiController = new BookReaderSpeakingAiController(this);
  private readonly navigationController = new BookReaderNavigationController(this);
  private readonly mediaController = new BookReaderMediaController(this);
  private readonly annotationController = new BookReaderAnnotationController(this);
  private readonly focusController = new BookReaderFocusController(this);
  private readonly videoController = new BookReaderVideoController(this);
  private readonly layoutController = new BookReaderLayoutController(this);
  private readonly progressController = new BookReaderProgressController(this);

  book: InteractiveBook | null = null;
  currentPageIndex = 0;
  pageSource: 'main' | 'workbook' = 'main';
  activeWorkbookId: string | null = null;
  workbookSession: { mainPageId: string; workbookId: string; pageIds: string[] } | null = null;
  lessonSession: { unitId: string; lessonId: string; pageIds: string[] } | null = null;
  zoom = 1;
  twoPageMode = false;
  // Keyboard-shortcut cheat sheet (opened from the top bar or with ?).
  readonly shortcutSections = READER_SHORTCUTS;
  shortcutHelpOpen = false;
  readerSpreadWidthPx: number | null = null;
  private readerInteractionFrame = 0;
  private drawingCanvasFrame = 0;
  private destroyed = false;
  private loadBookToken = 0;
  pdfUrl = '';
  pageAspectRatio = '3 / 4';
  loading = true;
  focusMode = false;
  drawMode = false;
  highlighterMode = false;
  textMode = false;
  deleteMode = false;
  pageJumpValue = '1';
  penColor = '#ef4444';
  penWidth = 6;
  highlighterColor = '#fde047';
  highlighterWidth = 28;
  textColor = '#111827';
  textSizeHeight = 0.045;
  tracingColor = '#2563eb';
  tracingWidth = 3;
  readonly annotationColors = ['#111827', '#ef4444', '#2563eb', '#16a34a', '#f59e0b', '#a855f7', '#ec4899', '#ffffff'];
  get penColors() { return this.annotationColors; }
  get highlighterColors() { return this.annotationColors; }
  get textColors() { return this.annotationColors; }
  get tracingColors() { return this.annotationColors; }
  speechSpeeds = [1, 1.5, 2, 0.5];
  speechSpeedIndex = 0;
  annotations: BookAnnotations | null = null;
  guideProgress: Record<string, number> = {};
  pageProgress: Map<string, BookLessonProgress> = new Map();
  playingGuideElementId: string | null = null;
  pausedGuideElementId: string | null = null;
  guideBubbleText = '';
  guideBubbleExpanded = false;
  guideAudioVisible = false;
  guideAudioPaused = false;
  guideAudioCurrentTime = 0;
  guideAudioDuration = 0;
  // Where the progress bar's range starts - the trimmed clip's start flag, or 0 for an
  // untrimmed track (guideAudioDuration doubles as its end, since both track real audio time).
  guideAudioRangeStart = 0;
  guideAudioVolume = 1;
  guideOverlayImageUrl = '';
  guideOverlayVisible = false;
  activeSpeakingElement: BookElement | null = null;
  activeSpeakingPage: BookPage | null = null;
  speakingPanelExpanded = false;
  speakingSessionActive = false;
  activeSpeakingSessionId: string | null = null;
  speakingConversationActive = false;
  speakingSessionStartedAt = 0;
  speakingAttemptStartedAt = 0;
  speakingAttempts = new Map<string, BookSpeakingAttempt[]>();
  speakingProgress: Record<string, number> = {};
  playingSpeakingAttemptId: string | null = null;
  speakingVoiceVolume = 1;
  speakingRecordingLevel = 0;
  speakingRecordingAuraScale = 1;
  speakingRecordingRingScale = 1;
  speakingRecordingAuraOpacity = 0.42;
  speakingRecordingRingOpacity = 0.28;
  speakingRecordingGlow = '0.9rem';
  speakingRecordingOuterGlow = '1.5rem';
  speakingRuntimeStatus: AiSpeakingRuntimeStatus | null = null;
  checkingSpeakingRuntime = false;
  speakingApiKeyDraft = '';
  savingSpeakingApiKey = false;
  speakingApiKeyError = '';
  speakingResponsePending = false;
  owlImage = 'assets/gifs/owl-corner.webp';
  owlX = 0;
  owlY = 0;
  owlTeaching = false;
  pageDrawerOpen = false;
  screenshotting = false;
  readonly virtualThumbBuffer = 6;
  readerThumbScrollTop = 0;
  readerThumbViewportHeight = 720;
  readerThumbItemHeight = 305;
  private readerThumbScrollFrame = 0;
  private pendingReaderThumbScrollTarget: HTMLElement | null = null;
  expandedElement: BookElement | null = null;
  expandedAnswerKeyIndex = 0;
  videoFullscreen = false;
  private electronVideoFullscreenFallbackActive = false;
  private electronVideoFullscreenWasActive = false;
  private lastVideoFullscreenHotspotAt = 0;
  expandedFocusElement: BookElement | null = null;
  expandedFocusPage: BookPage | null = null;
  activeTextInput: { pageId: string; textId?: string; x: number; y: number; width: number; height: number; value: string; color: string; createdAt?: number } | null = null;
  selectedText: { pageId: string; textId: string } | null = null;
  private copiedTextAnnotation: BookAnnotationText | null = null;
  taskResponses = new Map<string, BookTaskResponse>();
  activeTaskElement: BookElement | null = null;
  activeTaskPageId: string | null = null;
  activeMatchEndpoint: { elementId: string; pageId: string } | null = null;
  activeTracingSession: {
    elementId: string;
    pageId: string;
    anyOrder: boolean;
    completedPartIds: string[];
    activePartId: string | null;
    pointIndex: number;
    completed: boolean;
    cursorX: number;
    cursorY: number;
  } | null = null;
  undoStack: ReaderAnnotationAction[] = [];
  redoStack: ReaderAnnotationAction[] = [];
  private textDrag: { pageId: string; textId?: string } | null = null;
  private drawing = false;
  private drawingStartedInInkMode = false;
  private activeStroke: BookAnnotationStroke | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private activePitchCleanup: (() => void) | null = null;
  private guidePlaybackToken = 0;
  private guideAudioResolver: (() => void) | null = null;
  private guideSegmentIndex = -1;
  private guideSegmentCount = 0;
  private activeGuideElement: BookElement | null = null;
  private activeGuidePage: BookPage | null = null;
  private activeGuideTrackIndex = -1;
  private activeGuidePinId: string | null = null;
  private guideOverlayTimer: number | null = null;
  private guideOverlayPositionFrame = 0;
  private routeSubscription?: Subscription;
  private lastTextPlacementAt = 0;
  private annotationSaveTimer: number | null = null;
  private guideAudioUiFrame = 0;
  private speakingTimer: number | null = null;
  private speakingMediaRecorder: MediaRecorder | null = null;
  private speakingRecordingStream: MediaStream | null = null;
  private speakingRecordedChunks: Blob[] = [];
  private speakingActiveAttemptKey: string | null = null;
  private speakingSaveOnStop = true;
  private speakingStopPromise: Promise<void> | null = null;
  private speakingTurnIndex = 0;
  private speakingPlaybackAudio: HTMLAudioElement | null = null;
  private speakingPlaybackFrame = 0;
  private speakingSessionPlaybackUrl: string | null = null;
  private speakingAttemptAudioUrls = new Map<string, string>();
  private speakingSessionNameDrafts = new Map<string, string>();
  private speakingRecordingAudioContext: AudioContext | null = null;
  private speakingRecordingAnalyser: AnalyserNode | null = null;
  private speakingRecordingLevelFrame = 0;
  private speakingRecordingLevelData: Uint8Array<ArrayBuffer> | null = null;
  private focusContentStyleCacheKey = '';
  private focusContentStyleCacheValue: Record<string, string> = {};
  private assetUrlCache = new Map<string, string>();
  private assetFileUrlCache = new Map<string, string>();
  private bakedDrawingCanvases = new Map<string, BakedDrawingCanvas>();
  private visiblePagesCache: BookPage[] = [];
  private visiblePagesDirty = true;
  private taskResponseSaveTimer: number | null = null;
  private pendingTaskResponseIds = new Set<string>();
  private speakingChatScrollFrame = 0;
  private readonly presentations = inject(PresentationService);
  private readonly presentationLinks = inject(PresentationLinkService);

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private bookLibrary: BookLibraryService,
    private videoSubtitles: VideoSubtitlesService,
    private db: DbService,
    private sanitizer: DomSanitizer,
    private cdr: ChangeDetectorRef,
    private zone: NgZone,
    private languageService: LanguageService,
    private platformFile: PlatformFileService,
    private taskResponseService: BookTaskResponseService,
    private speakingAttemptService: BookSpeakingAttemptService,
    private pageProgressService: BookPageProgressService,
    private lastPositionService: BookLastPositionService,
    private aiSpeakingRuntime: AiSpeakingRuntimeService,
    private guidePitch: GuidePitchService,
    private confirmationService: ConfirmationService
  ) {}

  // Capture phase on purpose: once the answer-key <audio> controls have focus, the browser's
  // media controls consume ←/→ (to seek) and mark them handled before a normal bubbling
  // listener would ever see them, which made the arrows stop switching images.
  private readonly answerKeyArrowHandler = (event: KeyboardEvent): void => {
    if (this.expandedElement?.type !== 'answerKey') return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (this.isKeyboardEditingTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'ArrowLeft') {
      this.showPreviousAnswerKeyImage();
    } else {
      this.showNextAnswerKeyImage();
    }
  };

  // A plain @HostListener('document:pointermove') runs inside Angular's zone, so every mouse
  // move anywhere on the page triggered a full change-detection pass (~140 template calls even
  // on a 25-element page) with nothing being dragged. Registered outside the zone instead, and
  // only re-entered while one of the two move-driven interactions is active.
  private readonly pointerMoveListener = (event: PointerEvent): void => {
    // Must mirror the states the handlers below react to (text dragging, tracing sessions).
    if (!this.textDrag && !this.activeTracingSession) return;
    this.zone.run(() => this.onDocumentPointerMove(event));
  };

  async ngOnInit(): Promise<void> {
    document.addEventListener('keydown', this.answerKeyArrowHandler, true);
    this.zone.runOutsideAngular(() => document.addEventListener('pointermove', this.pointerMoveListener));
    this.moveOwlToCorner();
    this.routeSubscription = this.route.paramMap.subscribe((params) => {
      void this.loadBook(params.get('id'));
    });
  }

  ngAfterViewInit(): void {
    this.updateReaderSpreadWidth();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    document.removeEventListener('keydown', this.answerKeyArrowHandler, true);
    this.stopAnswerKeyAudio();
    this.closeSubtitles();
    document.removeEventListener('pointermove', this.pointerMoveListener);
    if (this.pdfPrefetchTimer !== null) window.clearTimeout(this.pdfPrefetchTimer);
    this.routeSubscription?.unsubscribe();
    this.stopGuideAudio();
    this.aiSpeakingRuntime.stopSpeaking();
    void this.stopSpeakingConversation(false);
    this.stopSpeakingRecordingLevelMeter();
    this.stopSpeakingPlayback();
    void this.flushAnnotationsNow();
    void this.flushTaskResponses();
    this.layoutController.destroy();
    if (this.readerInteractionFrame) {
      cancelAnimationFrame(this.readerInteractionFrame);
    }
    if (this.readerThumbScrollFrame) {
      cancelAnimationFrame(this.readerThumbScrollFrame);
    }
    if (this.drawingCanvasFrame) {
      cancelAnimationFrame(this.drawingCanvasFrame);
    }
    if (this.guideAudioUiFrame) {
      cancelAnimationFrame(this.guideAudioUiFrame);
    }
    if (this.speakingTimer !== null) {
      window.clearInterval(this.speakingTimer);
    }
    if (this.speakingPlaybackFrame) {
      cancelAnimationFrame(this.speakingPlaybackFrame);
    }
    if (this.speakingChatScrollFrame) {
      cancelAnimationFrame(this.speakingChatScrollFrame);
    }
    this.revokeSpeakingAttemptAudioUrls();
    if (this.guideOverlayPositionFrame) {
      cancelAnimationFrame(this.guideOverlayPositionFrame);
    }
    if (this.guideOverlayTimer !== null) {
      window.clearTimeout(this.guideOverlayTimer);
    }
  }

  private async loadBook(bookId: string | null): Promise<void> {
    if (!bookId) {
      await this.router.navigate(['/topics'], { queryParams: { category: 'books' } });
      return;
    }

    const token = ++this.loadBookToken;
    const isStale = () => token !== this.loadBookToken || this.destroyed;

    await this.flushAnnotationsNow();
    await this.flushTaskResponses();
    if (isStale()) return;
    this.stopGuideAudio();
    await this.stopSpeakingConversation(false);
    if (isStale()) return;
    this.stopSpeakingPlayback();
    this.revokeSpeakingAttemptAudioUrls();
    this.loading = true;
    this.assetUrlCache.clear();
    this.assetFileUrlCache.clear();
    this.clearDrawingCache();
    this.book = null;
    this.currentPageIndex = 0;
    this.pageJumpValue = '1';
    this.pageSource = 'main';
    this.pageDrawerOpen = false;
    this.activeWorkbookId = null;
    this.workbookSession = null;
    this.lessonSession = null;
    this.markVisiblePagesDirty();
    this.pdfUrl = '';
    this.annotations = null;
    this.taskResponses.clear();
    this.activeTaskElement = null;
    this.activeTaskPageId = null;
    this.activeMatchEndpoint = null;
    this.activeTracingSession = null;
    this.guideProgress = {};
    this.pageProgress = new Map();
    this.speakingProgress = {};
    this.speakingAttempts.clear();
    this.activeSpeakingElement = null;
    this.activeSpeakingPage = null;
    this.speakingRuntimeStatus = null;
    this.checkingSpeakingRuntime = false;
    this.speakingPanelExpanded = false;
    this.resetSpeakingSessionState();
    this.undoStack = [];
    this.redoStack = [];
    this.resetDrawingCanvas();

    this.book = await this.bookLibrary.getBook(bookId);
    if (isStale()) return;
    normalizeBookGuideTimelines(this.book);
    normalizeBookTracingElements(this.book);
    // AI drafts the teacher has not accepted yet are for the creator only.
    stripDraftElements(this.book);
    this.markVisiblePagesDirty();
    this.annotations = await this.bookLibrary.getBookAnnotations(bookId) ?? this.createEmptyAnnotations(bookId);
    if (isStale()) return;
    const responses = await this.taskResponseService.loadBook(bookId);
    if (isStale()) return;
    this.taskResponses = new Map(responses.map((response) => [response.taskId, response]));
    const validTaskIds = new Set(this.getAllBookPages().flatMap((page) =>
      page.elements.filter(isBookTaskElement).map((element) => element.id)
    ));
    await this.taskResponseService.cleanupBook(bookId, validTaskIds);
    if (isStale()) return;
    await this.loadSpeakingAttempts(bookId);
    if (isStale()) return;
    await this.loadPageProgress(bookId);
    if (isStale()) return;
    if (history.state?.pageId) {
      this.applyNavigationPageState();
    } else {
      await this.resumeLastPosition(bookId);
    }
    if (isStale()) return;
    this.persistPageReached(this.currentPage);
    this.loading = false;
    this.syncPageJumpValue();
    this.refreshPdfUrl();
    this.updateReaderSpreadWidth();
    this.forceUiRefresh();
  }

  get currentPage(): BookPage | null {
    return this.visiblePages[this.currentPageIndex] ?? null;
  }

  get companionPage(): BookPage | null {
    if (!this.twoPageMode) return null;
    return this.visiblePages[this.currentPageIndex + 1] ?? null;
  }

  trackByElementId(_index: number, element: BookElement): string {
    return element.id;
  }

  get visiblePages(): BookPage[] {
    if (!this.visiblePagesDirty) {
      return this.visiblePagesCache;
    }

    if (this.pageSource === 'workbook' && this.workbookSession) {
      const workbook = this.getWorkbook(this.workbookSession.workbookId);
      if (!workbook) {
        this.visiblePagesCache = [];
        this.visiblePagesDirty = false;
        return this.visiblePagesCache;
      }
      const pagesById = new Map(workbook.pages.map((page) => [page.id, page]));
      this.visiblePagesCache = this.workbookSession.pageIds
        .map((pageId) => pagesById.get(pageId) ?? null)
        .filter((page): page is BookPage => !!page && !page.hidden);
      this.visiblePagesDirty = false;
      return this.visiblePagesCache;
    }

    if (this.pageSource === 'main' && this.lessonSession) {
      const pagesById = new Map((this.book?.pages ?? []).map((page) => [page.id, page]));
      const lessonPages = this.lessonSession.pageIds
        .map((pageId) => pagesById.get(pageId) ?? null)
        .filter((page): page is BookPage => !!page && !page.hidden);
      if (lessonPages.length) {
        this.visiblePagesCache = lessonPages;
        this.visiblePagesDirty = false;
        return this.visiblePagesCache;
      }
    }

    this.visiblePagesCache = this.book?.pages.filter((page) => !page.hidden) ?? [];
    this.visiblePagesDirty = false;
    return this.visiblePagesCache;
  }

  get readerVirtualPages(): Array<{ page: BookPage; index: number }> {
    const pages = this.visiblePages;
    const start = this.readerVirtualStart;
    return pages.slice(start, this.readerVirtualEnd).map((page, offset) => ({ page, index: start + offset }));
  }

  get readerVirtualTopPadding(): number {
    return this.readerVirtualStart * this.readerThumbItemHeight;
  }

  get readerVirtualBottomPadding(): number {
    return Math.max(0, this.visiblePages.length - this.readerVirtualEnd) * this.readerThumbItemHeight;
  }

  get readerVirtualStart(): number {
    const total = this.visiblePages.length;
    if (total <= 0) return 0;
    return clamp(
      Math.floor(this.readerThumbScrollTop / this.readerThumbItemHeight) - this.virtualThumbBuffer,
      0,
      Math.max(0, total - 1)
    );
  }

  get readerVirtualEnd(): number {
    const total = this.visiblePages.length;
    if (total <= 0) return 0;
    const visibleCount = Math.ceil(this.readerThumbViewportHeight / this.readerThumbItemHeight) + this.virtualThumbBuffer * 2;
    return clamp(this.readerVirtualStart + visibleCount, 0, total);
  }

  get activeWorkbook(): BookWorkbook | null {
    return this.activeWorkbookId ? this.getWorkbook(this.activeWorkbookId) : null;
  }

  get readerTitle(): string {
    return this.pageSource === 'workbook'
      ? this.activeWorkbook?.title || this.languageService.translate('workbookLabel')
      : this.book?.title || this.languageService.translate('bookReaderTitle');
  }

  previousPage(): void {
    this.navigationController.previousPage();
  }

  goToPage(index: number, closeDrawer = false): void {
    this.navigationController.goToPage(index, closeDrawer);
  }

  togglePageDrawer(): void {
    this.navigationController.togglePageDrawer();
  }

  goToProgressMap(): void {
    this.navigationController.goToProgressMap();
  }

  navigateToProgressLesson(unit: ProgressMapUnit, lesson: ProgressMapLesson): void {
    this.navigationController.navigateToProgressLesson(unit, lesson);
  }

  canSwitchLinkedWorkbook(): boolean {
    return this.navigationController.canSwitchLinkedWorkbook();
  }

  toggleLinkedWorkbook(): void {
    this.navigationController.toggleLinkedWorkbook();
  }

  nextPage(): void {
    this.navigationController.nextPage();
  }

  setZoom(value: number): void {
    this.navigationController.setZoom(value);
  }

  onReaderWheel(event: WheelEvent): void {
    this.navigationController.onReaderWheel(event);
  }

  rotateCurrentPage(): void {
    this.navigationController.rotateCurrentPage();
  }

  toggleTwoPageMode(): void {
    this.navigationController.toggleTwoPageMode();
  }

  toggleFocusMode(): void {
    this.navigationController.toggleFocusMode();
  }

  toggleDrawMode(): void {
    this.navigationController.toggleDrawMode();
  }

  toggleHighlighterMode(): void {
    this.navigationController.toggleHighlighterMode();
  }

  isInkModeActive(): boolean {
    return this.navigationController.isInkModeActive();
  }

  isReaderSurfaceToolActive(): boolean {
    return this.drawMode || this.highlighterMode || this.textMode || this.isTracingSessionActive();
  }

  isTracingSessionActive(): boolean {
    return !!this.activeTracingSession && !this.activeTracingSession.completed;
  }

  addTemporaryText(): void {
    this.navigationController.addTemporaryText();
  }

  toggleDeleteMode(): void {
    this.navigationController.toggleDeleteMode();
  }

  selectTextColor(color: string): void {
    this.navigationController.selectTextColor(color);
  }

  getTextSizePercent(): number {
    return this.navigationController.getTextSizePercent();
  }

  selectTextSize(percent: number | string): void {
    this.navigationController.selectTextSize(percent);
  }

  updateColorFromWheel(event: Event, target: 'pen' | 'highlighter' | 'tracing' | 'text'): void {
    const value = (event.target as HTMLInputElement).value;
    if (target === 'pen') this.penColor = value;
    else if (target === 'highlighter') this.highlighterColor = value;
    else if (target === 'tracing') this.tracingColor = value;
    else this.selectTextColor(value);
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

  onPageFrameClick(event: MouseEvent): void {
    this.annotationController.onPageFrameClick(event);
  }

  onPageFramePointerUp(event: PointerEvent): void {
    this.annotationController.onPageFramePointerUp(event);
  }

  placeTextFromEvent(event: PointerEvent): void {
    this.annotationController.placeTextFromEvent(event);
  }

  private placeTextFromPointer(event: MouseEvent | PointerEvent): void {
    this.annotationController.placeTextFromPointer(event);
  }

  commitTextInput(event?: FocusEvent | KeyboardEvent): void {
    this.annotationController.commitTextInput(event);
  }

  cancelTextInput(): void {
    this.annotationController.cancelTextInput();
  }

  getCurrentPageTexts(): BookAnnotationText[] {
    return this.annotationController.getCurrentPageTexts();
  }

  getPageTexts(page: BookPage | null): BookAnnotationText[] {
    return this.annotationController.getPageTexts(page);
  }

  getPageStrokes(page: BookPage | null): BookAnnotationStroke[] {
    return this.annotationController.getPageStrokes(page);
  }

  getTaskResponseValue(element: BookElement | null): string {
    return this.taskController.getTaskResponseValue(element);
  }

  getTaskResult(element: BookElement): 'unchecked' | 'correct' | 'incorrect' {
    return this.taskController.getTaskResult(element);
  }

  shouldUseTaskDock(element: BookElement): boolean {
    return this.taskController.shouldUseTaskDock(element);
  }

  activateTextTask(element: BookElement, page: BookPage, event?: Event): void {
    this.taskController.activateTextTask(element, page, event);
  }

  activateChoiceTask(element: BookElement, page: BookPage, event?: Event): void {
    this.taskController.activateChoiceTask(element, page, event);
  }

  @HostListener('document:click', ['$event'])
  onDocumentTaskOutsideClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    this.closeSpeakingPanelFromOutsideClick(target);
    if (!this.activeTaskElement) return;
    if (
      target?.closest('.text-task-element') ||
      target?.closest('.choice-task-element') ||
      target?.closest('.task-response-dock') ||
      target?.closest('.speaking-ai-dock') ||
      target?.closest('.word-bank-dialog')
    ) return;
    this.closeTaskInput();
  }

  closeTaskInput(): void {
    this.taskController.closeTaskInput();
  }

  private closeSpeakingPanelFromOutsideClick(target: HTMLElement | null): void {
    if (!this.activeSpeakingElement) return;
    if (this.speakingConversationActive || this.speakingSessionActive) return;
    if (
      target?.closest('.speaking-ai-dock') ||
      target?.closest('.speaking-ai-element')
    ) return;
    this.activeSpeakingElement = null;
    this.activeSpeakingPage = null;
    this.speakingPanelExpanded = false;
    this.speakingRuntimeStatus = null;
    this.stopSpeakingPlayback();
    this.moveOwlToCorner();
    this.forceUiRefresh();
  }

  updateTaskResponse(element: BookElement, page: BookPage, value: string): void {
    this.taskController.updateTaskResponse(element, page, value);
  }

  updateActiveTaskResponse(value: string): void {
    this.taskController.updateActiveTaskResponse(value);
  }

  getChoiceTaskDisplayValue(element: BookElement, page: BookPage): string {
    return this.taskController.getChoiceTaskDisplayValue(element, page);
  }

  getActiveWordBankOptions(): BookWordBankOption[] {
    return this.taskController.getActiveWordBankOptions();
  }

  isActiveChoiceOptionSelected(optionId: string): boolean {
    return this.taskController.isActiveChoiceOptionSelected(optionId);
  }

  selectActiveChoiceOption(optionId: string): void {
    this.taskController.selectActiveChoiceOption(optionId);
  }

  isCircleTaskSelected(element: BookElement): boolean {
    return this.taskController.isCircleTaskSelected(element);
  }

  toggleCircleTask(element: BookElement, page: BookPage, event?: Event): void {
    this.taskController.toggleCircleTask(element, page, event);
  }

  getMatchLines(page: BookPage): ReaderMatchLine[] {
    return this.taskController.getMatchLines(page);
  }

  trackByMatchLine(_index: number, line: ReaderMatchLine): string {
    return line.source.id;
  }

  getMatchEndpointCenterX(element: BookElement): number {
    return element.x + (element.width || 0.034) / 2;
  }

  getMatchEndpointCenterY(element: BookElement): number {
    return element.y + (element.height || 0.024) / 2;
  }

  isMatchEndpointSelected(element: BookElement, page: BookPage): boolean {
    return this.taskController.isMatchEndpointSelected(element, page);
  }

  isMatchEndpointAvailable(element: BookElement, page: BookPage): boolean {
    return this.taskController.isMatchEndpointAvailable(element, page);
  }

  isMatchEndpointConnected(element: BookElement, page: BookPage): boolean {
    return this.taskController.isMatchEndpointConnected(element, page);
  }

  isMatchEndpointMissing(element: BookElement, page: BookPage): boolean {
    return this.taskController.isMatchEndpointMissing(element, page);
  }

  activateMatchEndpoint(element: BookElement, page: BookPage, event?: Event): void {
    this.taskController.activateMatchEndpoint(element, page, event);
  }

  toggleTracingElement(element: BookElement, page: BookPage, event?: Event): void {
    this.tracingController.toggleTracingElement(element, page, event);
  }

  isTracingActive(element: BookElement): boolean {
    return this.activeTracingSession?.elementId === element.id && !this.activeTracingSession.completed;
  }

  isTracingComplete(element: BookElement): boolean {
    if (this.activeTracingSession?.elementId === element.id) return this.activeTracingSession.completed;
    return this.taskResponses.get(element.id)?.value === 'completed';
  }

  getActiveTracingElement(page: BookPage): BookElement | null {
    if (!this.activeTracingSession || this.activeTracingSession.pageId !== page.id) return null;
    return page.elements.find((element) => element.id === this.activeTracingSession?.elementId) ?? null;
  }

  handleTracingJumpClick(element: BookElement, page: BookPage, partId: string, pointId: string, event: Event): void {
    this.tracingController.handleTracingJumpClick(element, page, partId, pointId, event);
  }

  getTracingGuidePaths(element: BookElement | null, page: BookPage | null): string[] {
    return this.tracingController.getTracingGuidePaths(element, page);
  }

  getTracingLinePaths(element: BookElement | null, page: BookPage | null): { d: string; complete: boolean; incorrect: boolean }[] {
    return this.tracingController.getTracingLinePaths(element, page);
  }

  getPageTracingResultPaths(page: BookPage): { d: string; incorrect: boolean }[] {
    return this.tracingController.getPageTracingResultPaths(page);
  }

  getTracingPartBadges(page: BookPage): Array<{ key: string; x: number; y: number; correct: boolean }> {
    return this.tracingController.getTracingPartBadges(page);
  }

  trackByTracingPartBadgeKey(_index: number, badge: { key: string }): string {
    return badge.key;
  }

  getTracingPointSequenceForActivePage(page: BookPage): Array<OrderedTracingPoint & { element: BookElement; state: string }> {
    return this.tracingController.getTracingPointSequenceForActivePage(page);
  }

  trackByTracingPointId(_index: number, item: OrderedTracingPoint): string {
    return item.point.id;
  }

  isTracingElementUsable(element: BookElement): boolean {
    return isTracingElementUsable(element);
  }

  hasVisibleTasks(): boolean {
    return this.taskController.hasVisibleTasks();
  }

  checkVisibleTaskAnswers(): void {
    this.taskController.checkVisibleTaskAnswers();
  }

  getStrokeBounds(stroke: BookAnnotationStroke): { x: number; y: number; width: number; height: number } {
    return this.annotationController.getStrokeBounds(stroke);
  }

  getStrokePolylinePoints(stroke: BookAnnotationStroke): string {
    return this.annotationController.getStrokePolylinePoints(stroke);
  }

  getElementPolylinePoints(element: BookElement): string {
    return this.annotationController.getElementPolylinePoints(element);
  }

  getStrokeWidthPx(element: BookElement, page: BookPage | null): number {
    return this.annotationController.getStrokeWidthPx(element, page);
  }

  isTextInputForPage(page: BookPage | null): boolean {
    return this.annotationController.isTextInputForPage(page);
  }

  selectTextAnnotation(page: BookPage | null, text: BookAnnotationText, event: MouseEvent): void {
    this.annotationController.selectTextAnnotation(page, text, event);
  }

  isTextSelected(page: BookPage | null, text: BookAnnotationText): boolean {
    return this.annotationController.isTextSelected(page, text);
  }

  deleteSelectedText(): void {
    this.annotationController.deleteSelectedText();
  }

  private deleteTextAnnotation(pageId: string, textId: string): void {
    this.annotationController.deleteTextAnnotation(pageId, textId);
  }

  deleteStrokeAnnotation(page: BookPage | null, stroke: BookAnnotationStroke, event: MouseEvent): void {
    this.annotationController.deleteStrokeAnnotation(page, stroke, event);
  }

  commitTextInputFromKey(event: Event): void {
    this.annotationController.commitTextInputFromKey(event);
  }

  startTextEditorDrag(event: PointerEvent): void {
    this.annotationController.startTextEditorDrag(event);
  }

  startSavedTextDrag(page: BookPage | null, text: BookAnnotationText, event: PointerEvent): void {
    this.annotationController.startSavedTextDrag(page, text, event);
  }

  startDrawing(event: PointerEvent): void {
    this.annotationController.startDrawing(event);
  }

  continueDrawing(event: PointerEvent): void {
    this.annotationController.continueDrawing(event);
  }

  stopDrawing(): void {
    this.annotationController.stopDrawing();
  }

  canUndoAnnotation(): boolean {
    return this.annotationController.canUndoAnnotation();
  }

  canRedoAnnotation(): boolean {
    return this.annotationController.canRedoAnnotation();
  }

  canClearPageAnnotations(): boolean {
    return this.annotationController.canClearPageAnnotations();
  }

  undoAnnotation(): void {
    this.annotationController.undoAnnotation();
  }

  redoAnnotation(): void {
    this.annotationController.redoAnnotation();
  }

  clearPageAnnotations(): void {
    this.annotationController.clearPageAnnotations();
  }

  get currentSpeechSpeed(): number {
    return this.guideController.currentSpeechSpeed;
  }

  cycleSpeechSpeed(): void {
    this.guideController.cycleSpeechSpeed();
  }

  toggleGuideAudioPlayback(): void {
    this.guideController.toggleGuideAudioPlayback();
  }

  seekGuideAudio(event: Event): void {
    this.guideController.seekGuideAudio(event);
  }

  setGuideAudioVolume(event: Event): void {
    this.guideController.setGuideAudioVolume(event);
  }

  toggleGuideBubble(event?: MouseEvent): void {
    this.guideController.toggleGuideBubble(event);
  }

  async takeScreenshot(): Promise<void> {
    const isProgressMap = this.currentPage?.type === 'progressMap';
    const target = isProgressMap
      ? this.progressMapComponent?.scrollElement ?? null
      : (this.twoPageMode && this.companionPage ? this.readerSpread?.nativeElement : this.getPrimaryPageFrameElement());
    if (!this.book || !target) return;
    this.screenshotting = true;
    await this.nextFrame();
    const pageLabel = isProgressMap
      ? 'progress map'
      : (this.twoPageMode && this.companionPage
        ? `pages ${this.currentPageIndex + 1}-${this.currentPageIndex + 2}`
        : `page ${this.currentPageIndex + 1}`);
    const fileName = `${this.book.title || 'NoPrep Book'} ${pageLabel}.png`;
    try {
      // The progress map scrolls, so a screen-region capture (native or otherwise)
      // would only grab whatever's currently visible — render the full scrollable
      // content directly instead so the whole map, top to bottom, ends up in the file.
      if (!isProgressMap) {
        const rect = target.getBoundingClientRect();
        const api = (window as any)?.electronAPI;
        if (typeof api?.capturePageScreenshot === 'function') {
          const response = await api.capturePageScreenshot({
            x: Math.max(0, Math.round(rect.left)),
            y: Math.max(0, Math.round(rect.top)),
            width: Math.max(1, Math.round(rect.width)),
            height: Math.max(1, Math.round(rect.height)),
            fileName
          });
          if (response?.ok) {
            showAppNotification(this.languageService.translate('readerScreenshotSaved'), 'success');
          } else {
            showAppNotification(response?.message || this.languageService.translate('readerScreenshotSaveFailed'), 'error');
          }
          return;
        }
      }

      if (isProgressMap) {
        this.progressMapComponent?.prepareForFullCapture();
        await this.nextFrame();
      }
      let canvas: HTMLCanvasElement;
      try {
        canvas = await this.captureFullElement(target);
      } finally {
        if (isProgressMap) this.progressMapComponent?.restoreAfterFullCapture();
      }
      await this.platformFile.saveDataUrlToDownloads(
        canvas.toDataURL('image/png'),
        fileName,
        'No-Prep Screenshots'
      );
      showAppNotification('Screenshot saved to Downloads/No-Prep Screenshots.', 'success');
    } finally {
      this.screenshotting = false;
    }
  }

  private async captureFullElement(target: HTMLElement): Promise<HTMLCanvasElement> {
    const needsExpand = target.scrollHeight > target.clientHeight;
    const previousHeight = target.style.height;
    const previousMaxHeight = target.style.maxHeight;
    const previousOverflow = target.style.overflow;
    if (needsExpand) {
      // Temporarily let the element lay out at its full content height instead of
      // its scrolled viewport height, so html2canvas has nothing left to clip.
      target.style.height = `${target.scrollHeight}px`;
      target.style.maxHeight = 'none';
      target.style.overflow = 'visible';
      await this.nextFrame();
    }
    try {
      const html2canvas = await loadHtml2Canvas();
      return await html2canvas(target, {
        backgroundColor: null,
        scale: Math.min(2, window.devicePixelRatio || 1),
        useCORS: true,
        logging: false,
        height: target.scrollHeight,
        windowHeight: target.scrollHeight
      });
    } finally {
      if (needsExpand) {
        target.style.height = previousHeight;
        target.style.maxHeight = previousMaxHeight;
        target.style.overflow = previousOverflow;
      }
    }
  }

  async playGuideDot(element: BookElement, page = this.currentPage): Promise<void> {
    await this.guideController.playGuideDot(element, page);
  }

  async activateElement(element: BookElement, event?: MouseEvent, page = this.currentPage): Promise<void> {
    if (element.type === 'textTask' && page) {
      this.activateTextTask(element, page, event);
      return;
    }
    if (element.type === 'choiceTask' && page) {
      this.activateChoiceTask(element, page, event);
      return;
    }
    if (element.type === 'circleTask' && page) {
      this.toggleCircleTask(element, page, event);
      return;
    }
    if (element.type === 'matchTask' && page) {
      this.activateMatchEndpoint(element, page, event);
      return;
    }
    if (element.type === 'tracingTask' && page) {
      this.toggleTracingElement(element, page, event);
      return;
    }
    if (element.type === 'focus') {
      this.focusController.expandFocusElement(element, page);
      return;
    }

    if (element.type === 'video' || element.type === 'note' || element.type === 'answerKey') {
      if (!(await this.confirmStopSpeakingForInterruption())) return;
      this.stopGuideAudioAndReturnHome();
      this.expandedAnswerKeyIndex = 0;
      this.answerKeyRevealed.clear();
      this.expandedElement = element;
      return;
    }

    if (element.type === 'guideDot') {
      if (element.id === this.playingGuideElementId) {
        return;
      }
      await this.playGuideDot(element, page);
      return;
    }

    if (element.type === 'speakingAi') {
      this.speakingAiController.openSpeakingAi(element, page);
      return;
    }

    if (element.type === 'game' || element.type === 'presentation') {
      // Several topics / presentations on one icon: a short menu next to it first.
      if (iconLinkCount(element) > 1) {
        this.openIconChoice(element, event, page);
        return;
      }
      await this.openIconLink(element, 0, page);
    }
  }

  /** The menu of a game / PPT icon that holds more than one (null = closed). */
  iconChoice: (IconChoice & { element: BookElement; page: BookPage | null | undefined }) | null = null;

  /** How many topics / presentations an icon holds (its badge shows from 2). */
  iconLinkCount(element: BookElement): number {
    return element.type === 'game' || element.type === 'presentation' ? iconLinkCount(element) : 0;
  }

  private openIconChoice(element: BookElement, event: MouseEvent | undefined, page: BookPage | null | undefined): void {
    const links = iconLinks(element);
    const target = (event?.currentTarget ?? event?.target) as HTMLElement | null;
    const rect = target?.closest('.reader-element')?.getBoundingClientRect() ?? target?.getBoundingClientRect();
    const box = rect ?? { left: window.innerWidth / 2, right: window.innerWidth / 2, top: window.innerHeight / 2, bottom: window.innerHeight / 2 };
    const kind = element.type === 'presentation' ? 'presentation' : 'game';
    this.iconChoice = {
      kind,
      options: links.map(link => ({
        name: String((kind === 'game' ? link['topicName'] : link['presentationTitle']) || '…'),
        icon: kind === 'game' ? '🎮' : this.presentationMark(link)
      })),
      ...placeIconChoice(box, links.length, { width: window.innerWidth, height: window.innerHeight }),
      element,
      page
    };
  }

  private presentationMark(link: IconLink): string {
    if (link['presentationKind'] !== 'link') return '📽️';
    const source = toLinkTarget(String(link['presentationUrl'] || ''))?.source;
    return (source && LINK_SOURCES[source]?.icon) || '🔗';
  }

  closeIconChoice(): void {
    this.iconChoice = null;
  }

  async pickIconChoice(index: number): Promise<void> {
    const choice = this.iconChoice;
    this.iconChoice = null;
    if (choice) await this.openIconLink(choice.element, index, choice.page ?? this.currentPage);
  }

  private async openIconLink(element: BookElement, index: number, page = this.currentPage): Promise<void> {
    if (!(await this.confirmStopSpeakingForInterruption())) return;
    if (element.type === 'game') {
      this.stopGuideAudioAndReturnHome();
      await this.openGameElement(element, page, index);
    } else {
      await this.openPresentationElement(element, page, index);
    }
  }

  closeExpandedElement(): void {
    this.stopAnswerKeyAudio();
    this.closeSubtitles();
    this.videoController.closeExpandedElement();
  }

  // ---- Video subtitles (CC): made on this computer while the video plays, shown under it ----

  subtitleSession: SubtitleSession | null = null;
  subtitlesOn = false;
  /** The words start hidden: 🔍 shows them (and keeps showing the next lines), a click hides. */
  subtitleWordsShown = false;
  subtitleLine: SubtitleLine | null = null;
  private subtitleSubscriptions: Subscription[] = [];

  /**
   * The video's metadata is in. Lines the teacher made in the book creator are used as they are;
   * otherwise get lines saved on this computer, and carry on making them if the model is here.
   */
  async onExpandedVideoReady(): Promise<void> {
    const element = this.expandedElement;
    const src = String(element?.data?.['src'] || '');
    if (!element || !this.book || !src) return;
    const fromBook = bookVideoSubtitles(element.data);
    const session = this.videoSubtitles.open(`${this.book.id}:${src}`, this.getElementMediaUrl(element), fromBook.language);
    if (this.subtitleSession?.key === session.key) return;
    // Another video was open before (closed some other way): start fresh for this one.
    this.closeSubtitles();
    this.subtitleSession = session;
    this.subtitleSubscriptions.push(
      session.lines$.subscribe(() => this.updateSubtitleLine()),
      session.state$.subscribe(() => this.cdr.markForCheck())
    );
    if (fromBook.lines.length) {
      session.useLines(fromBook.lines);
      return;
    }
    await session.restore();
    // Only start on its own when the model is already on this computer (no surprise download).
    if (this.subtitleSession === session && (await this.videoSubtitles.modelDownloaded())) {
      void session.start();
    }
  }

  onExpandedVideoTime(): void {
    const video = this.expandedVideo?.nativeElement;
    if (!video || !this.subtitleSession) return;
    this.subtitleSession.setPlayhead(video.currentTime);
    this.updateSubtitleLine();
  }

  toggleSubtitles(): void {
    this.subtitlesOn = !this.subtitlesOn;
    if (this.subtitlesOn) void this.subtitleSession?.start();
  }

  showSubtitleWords(event?: Event): void {
    event?.stopPropagation();
    this.subtitleWordsShown = true;
  }

  hideSubtitleWords(event?: Event): void {
    event?.stopPropagation();
    this.subtitleWordsShown = false;
  }

  /** ⏮ Hear this line again. */
  replaySubtitleLine(event?: Event): void {
    event?.stopPropagation();
    const video = this.expandedVideo?.nativeElement;
    if (!video || !this.subtitleLine) return;
    video.currentTime = Math.max(0, this.subtitleLine.start - 0.15);
    void video.play().catch(() => undefined);
  }

  get subtitlePhase(): string {
    return this.subtitleSession?.state$.value.phase ?? 'idle';
  }

  get subtitleDownloadPercent(): number {
    return Math.round((this.subtitleSession?.state$.value.progress ?? 0) * 100);
  }

  private updateSubtitleLine(): void {
    const video = this.expandedVideo?.nativeElement;
    const lines = this.subtitleSession?.lines ?? [];
    const index = video ? lineIndexAt(lines, video.currentTime) : -1;
    const line = index >= 0 ? lines[index] : null;
    if (line !== this.subtitleLine) {
      this.subtitleLine = line;
      this.cdr.markForCheck();
    }
  }

  private closeSubtitles(): void {
    this.subtitleSubscriptions.splice(0).forEach((s) => s.unsubscribe());
    this.subtitleSession?.dispose();
    this.subtitleSession = null;
    this.subtitlesOn = false;
    this.subtitleWordsShown = false;
    this.subtitleLine = null;
  }

  // ---- The answer key, shown like a Flip Tiles card: picture, 🔊, and its text below ----

  /** Each text starts hidden: 🔍 shows it, a click on the text hides it again. */
  private answerKeyRevealed = new Set<number>();
  private answerKeyAudio: HTMLAudioElement | null = null;

  getExpandedAnswerKeyText(): string {
    return getAnswerKeyImageText(this.expandedElement, this.expandedAnswerKeyIndex).trim();
  }

  get answerKeyTextHidden(): boolean {
    return !this.answerKeyRevealed.has(this.expandedAnswerKeyIndex);
  }

  revealAnswerKeyText(event?: Event): void {
    event?.stopPropagation();
    this.answerKeyRevealed.add(this.expandedAnswerKeyIndex);
  }

  hideAnswerKeyText(event?: Event): void {
    event?.stopPropagation();
    this.answerKeyRevealed.delete(this.expandedAnswerKeyIndex);
  }

  /** 🔊 on the card: plays this picture's audio from the start. */
  playAnswerKeyAudio(event?: Event): void {
    event?.stopPropagation();
    const url = this.getExpandedAnswerKeyAudioUrl();
    if (!url) return;
    this.answerKeyAudio ??= new Audio();
    if (this.answerKeyAudio.src !== url) this.answerKeyAudio.src = url;
    this.answerKeyAudio.currentTime = 0;
    void this.answerKeyAudio.play().catch(() => {});
  }

  private stopAnswerKeyAudio(): void {
    this.answerKeyAudio?.pause();
  }

  getExpandedAnswerKeyImages(): string[] {
    return this.expandedElement ? this.mediaController.getAnswerKeyImages(this.expandedElement) : [];
  }

  getExpandedAnswerKeyImageUrl(): string {
    const images = this.getExpandedAnswerKeyImages();
    const path = images[this.expandedAnswerKeyIndex];
    return path ? this.mediaController.getAnswerKeyImageUrl(path) : '';
  }

  showPreviousAnswerKeyImage(event?: MouseEvent): void {
    event?.stopPropagation();
    const total = this.getExpandedAnswerKeyImages().length;
    if (total < 2) return;
    this.stopAnswerKeyAudio();
    this.expandedAnswerKeyIndex = (this.expandedAnswerKeyIndex - 1 + total) % total;
  }

  showNextAnswerKeyImage(event?: MouseEvent): void {
    event?.stopPropagation();
    const total = this.getExpandedAnswerKeyImages().length;
    if (total < 2) return;
    this.stopAnswerKeyAudio();
    this.expandedAnswerKeyIndex = (this.expandedAnswerKeyIndex + 1) % total;
  }

  // Inside an expanded focus with siblings, the page-edge arrows and horizontal swipes step
  // through the page's focuses (like ←/→ on a keyboard) instead of turning the page — this is
  // the only way to do it on touch-only screens such as smart boards.
  hasMultipleFocusElements(): boolean {
    return !!this.expandedFocusElement
      && (this.expandedFocusPage?.elements.filter(el => el.type === 'focus').length ?? 0) > 1;
  }

  stepFocusOrPage(direction: 1 | -1): void {
    if (this.hasMultipleFocusElements()) {
      this.focusController.showAdjacentFocusElement(direction);
      return;
    }
    if (direction < 0) {
      this.previousPage();
    } else {
      this.nextPage();
    }
  }

  getExpandedAnswerKeyAudioUrl(): string {
    return this.expandedElement
      ? this.mediaController.getAnswerKeyImageAudioUrl(this.expandedElement, this.expandedAnswerKeyIndex)
      : '';
  }

  async toggleExpandedVideoFullscreen(event?: Event): Promise<void> {
    await this.videoController.toggleExpandedVideoFullscreen(event);
  }

  onExpandedVideoPointerUp(event: PointerEvent): void {
    this.videoController.onExpandedVideoPointerUp(event);
  }

  onExpandedVideoFullscreenHotspotClick(event: MouseEvent): void {
    this.videoController.onExpandedVideoFullscreenHotspotClick(event);
  }

  onExpandedVideoFullscreenHotspotPointerDown(event: PointerEvent): void {
    this.videoController.onExpandedVideoFullscreenHotspotPointerDown(event);
  }

  onExpandedVideoFullscreenHotspotPointerUp(event: PointerEvent): void {
    this.videoController.onExpandedVideoFullscreenHotspotPointerUp(event);
  }

  @HostListener('document:fullscreenchange')
  onExpandedVideoFullscreenChange(): void {
    this.videoController.onExpandedVideoFullscreenChange();
  }

  @HostListener('document:webkitfullscreenchange')
  onExpandedVideoWebkitFullscreenChange(): void {
    this.videoController.onExpandedVideoWebkitFullscreenChange();
  }

  onExpandedNativeVideoFullscreenChange(): void {
    this.videoController.onExpandedNativeVideoFullscreenChange();
  }

  @HostListener('document:keydown.escape')
  onExpandedVideoEscape(): void {
    this.videoController.onExpandedVideoEscape();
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
          this.redoAnnotation();
        } else {
          this.undoAnnotation();
        }
        return;
      }
      if (shortcutKey === 'y') {
        event.preventDefault();
        this.redoAnnotation();
        return;
      }
      if (shortcutKey === 'c') {
        const text = this.getSelectedTextAnnotation();
        if (!text) return;
        event.preventDefault();
        this.copiedTextAnnotation = cloneTextAnnotation(text);
        return;
      }
      if (shortcutKey === 'v') {
        if (!this.copiedTextAnnotation) return;
        event.preventDefault();
        this.pasteCopiedTextAnnotation();
        return;
      }
      if (shortcutKey === 'd') {
        if (!this.getSelectedTextAnnotation()) return;
        event.preventDefault();
        this.duplicateSelectedTextAnnotation();
        return;
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancelReaderKeyboardState();
      return;
    }

    if (event.key === 'Delete') {
      if (!this.selectedText) return;
      event.preventDefault();
      this.deleteTextAnnotation(this.selectedText.pageId, this.selectedText.textId);
      return;
    }

    if (this.expandedElement?.type === 'video' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      // YouTube embeds have no seek control here, but the page still must not turn
      // underneath the open video popup, so we still swallow the key.
      if (!this.isYouTubeVideo(this.expandedElement)) {
        this.skipExpandedVideo(event.key === 'ArrowLeft' ? -1 : 1);
      }
      return;
    }

    if (this.expandedFocusElement && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      this.focusController.showAdjacentFocusElement(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (this.moveSelectedTextWithKeyboard(event)) {
        event.preventDefault();
        return;
      }
      if (!this.selectedText && !this.isReaderSurfaceToolActive() && !this.deleteMode && !this.activeTaskElement && !this.activeSpeakingElement) {
        const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
        if (direction !== 0) {
          event.preventDefault();
          direction < 0 ? this.previousPage() : this.nextPage();
        }
      }
    }
  }

  private cancelReaderKeyboardState(): void {
    if (this.activeTextInput) {
      this.cancelTextInput();
      return;
    }
    if (this.expandedFocusElement) {
      this.closeExpandedFocus();
      return;
    }
    if (this.expandedElement) {
      this.closeExpandedElement();
      return;
    }
    if (this.drawMode || this.highlighterMode || this.textMode || this.deleteMode || this.focusMode) {
      this.drawMode = false;
      this.highlighterMode = false;
      this.textMode = false;
      this.deleteMode = false;
      this.focusMode = false;
      this.selectedText = null;
      this.forceUiRefresh();
      return;
    }
    this.selectedText = null;
    this.activeMatchEndpoint = null;
    this.activeTracingSession = null;
    this.closeTaskInput();
    this.forceUiRefresh();
  }

  private moveSelectedTextWithKeyboard(event: KeyboardEvent): boolean {
    const text = this.getSelectedTextAnnotation();
    if (!text) return false;

    const step = event.altKey ? 0.001 : event.shiftKey ? 0.02 : 0.005;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return false;

    const before = cloneTextAnnotation(text);
    const halfWidth = (text.width || 0.16) / 2;
    const halfHeight = (text.height || 0.045) / 2;
    text.x = clamp(text.x + dx, halfWidth, 1 - halfWidth);
    text.y = clamp(text.y + dy, halfHeight, 1 - halfHeight);
    if (text.x === before.x && text.y === before.y) return true;

    this.pushUndoAction({ kind: 'move-text', pageId: text.pageId, before, after: cloneTextAnnotation(text) });
    this.scheduleReaderInteractionRefresh();
    void this.saveAnnotations();
    return true;
  }

  toggleShortcutHelp(): void {
    this.shortcutHelpOpen = !this.shortcutHelpOpen;
  }

  closeShortcutHelp(): void {
    this.shortcutHelpOpen = false;
  }

  // On-screen counterpart to Ctrl+D so touch-only screens (smart boards) can duplicate a note.
  duplicateSelectedText(): void {
    this.duplicateSelectedTextAnnotation();
  }

  private duplicateSelectedTextAnnotation(): void {
    const source = this.getSelectedTextAnnotation();
    if (!source) return;
    this.insertCopiedTextAnnotation(source, source.pageId, 0.025);
  }

  private pasteCopiedTextAnnotation(): void {
    const page = this.currentPage;
    if (!page || !this.copiedTextAnnotation) return;
    this.insertCopiedTextAnnotation(this.copiedTextAnnotation, page.id, 0.035);
  }

  private insertCopiedTextAnnotation(source: BookAnnotationText, pageId: string, offset: number): void {
    const copy = cloneTextAnnotation(source);
    copy.id = this.createId('text');
    copy.pageId = pageId;
    copy.x = clamp((source.x || 0.5) + offset, (source.width || 0.16) / 2, 1 - (source.width || 0.16) / 2);
    copy.y = clamp((source.y || 0.5) + offset, (source.height || 0.045) / 2, 1 - (source.height || 0.045) / 2);
    copy.createdAt = Date.now();
    this.getPageAnnotations(pageId).texts.push(copy);
    this.selectedText = { pageId, textId: copy.id };
    this.pushUndoAction({ kind: 'add-text', pageId, item: cloneTextAnnotation(copy) });
    this.scheduleReaderInteractionRefresh();
    void this.saveAnnotations();
  }

  private getSelectedTextAnnotation(): BookAnnotationText | null {
    if (!this.selectedText) return null;
    return this.getPageAnnotations(this.selectedText.pageId).texts.find((text) => text.id === this.selectedText?.textId) ?? null;
  }

  private isKeyboardEditingTarget(target: EventTarget | null): boolean {
    const element = target instanceof HTMLElement ? target : null;
    if (!element) return false;
    if (element.isContentEditable) return true;
    return !!element.closest('input, textarea, select, [contenteditable="true"]');
  }

  isElectronRuntime(): boolean {
    return this.videoController.isElectronRuntime();
  }

  skipExpandedVideo(seconds: number): void {
    this.videoController.skipExpandedVideo(seconds);
  }

  closeExpandedFocus(): void {
    this.focusController.closeExpandedFocus();
  }

  isFocusCropActive(page: BookPage | null): boolean {
    return this.focusController.isFocusCropActive(page);
  }

  getPageAspectRatioFor(page: BookPage | null): string {
    return this.focusController.getPageAspectRatioFor(page);
  }

  getPageRotation(page: BookPage | null | undefined): number {
    return this.focusController.getPageRotation(page);
  }

  getFocusContentStyle(page: BookPage | null): Record<string, string> {
    return this.focusController.getFocusContentStyle(page);
  }

  getFocusZoomTransform(element: BookElement | null): string {
    return this.focusController.getFocusZoomTransform(element);
  }

  getGuideDotNumber(element: BookElement, page = this.currentPage): number {
    return this.guideController.getGuideDotNumber(element, page);
  }

  isGuideDotEnabled(element: BookElement, page = this.currentPage): boolean {
    return this.guideController.isGuideDotEnabled(element, page);
  }

  isSpeakingAiEnabled(element: BookElement, page = this.currentPage): boolean {
    return this.speakingAiController.isSpeakingAiEnabled(element, page);
  }

  getSpeakingAiTitle(element: BookElement | null): string {
    return this.speakingPackController.getSpeakingAiTitle(element);
  }

  getSpeakingAiLanguage(element: BookElement | null): string {
    return this.speakingPackController.getSpeakingAiLanguage(element);
  }

  isSpeakingAiReady(element: BookElement | null): boolean {
    return this.speakingPackController.isSpeakingAiReady(element);
  }

  getSpeakingRuntimeStatusText(): string {
    return this.speakingPackController.getSpeakingRuntimeStatusText();
  }

  needsSpeakingApiKeySetup(): boolean {
    return this.speakingPackController.needsApiKeySetup();
  }

  openGroqApiKeyPage(): void {
    this.speakingPackController.openGroqApiKeyPage();
  }

  saveSpeakingApiKey(): void {
    void this.speakingPackController.saveApiKey(this.speakingApiKeyDraft);
  }

  getSpeakingAttempts(element: BookElement | null): BookSpeakingAttempt[] {
    return this.speakingSessionController.getSpeakingAttempts(element);
  }

  trackBySpeakingAttemptId = (_index: number, attempt: BookSpeakingAttempt): string => {
    return this.speakingSessionController.trackBySpeakingAttemptId(_index, attempt);
  };

  trackBySpeakingSessionId = (_index: number, session: SpeakingSessionSummary): string => {
    return this.speakingSessionController.trackBySpeakingSessionId(_index, session);
  };

  trackBySpeakingChatTurnId = (_index: number, turn: SpeakingChatTurn): string => {
    return this.speakingSessionController.trackBySpeakingChatTurnId(_index, turn);
  };

  getSpeakingSessions(element: BookElement | null): SpeakingSessionSummary[] {
    return this.speakingSessionController.getSpeakingSessions(element);
  }

  getFinishedSpeakingSessions(element: BookElement | null): SpeakingSessionSummary[] {
    return this.speakingSessionController.getFinishedSpeakingSessions(element);
  }

  getActiveSpeakingChatTurns(): SpeakingChatTurn[] {
    return this.speakingSessionController.getActiveSpeakingChatTurns();
  }

  formatSpeakingSession(session: SpeakingSessionSummary): string {
    return this.speakingSessionController.formatSpeakingSession(session);
  }

  getSpeakingSessionDraft(session: SpeakingSessionSummary): string {
    return this.speakingSessionController.getSpeakingSessionDraft(session);
  }

  setSpeakingSessionDraft(session: SpeakingSessionSummary, value: string): void {
    this.speakingSessionController.setSpeakingSessionDraft(session, value);
  }

  formatSpeakingSessionDefaultName(session: SpeakingSessionSummary): string {
    return this.speakingSessionController.formatSpeakingSessionDefaultName(session);
  }

  formatSpeakingAttempt(attempt: BookSpeakingAttempt): string {
    return this.speakingSessionController.formatSpeakingAttempt(attempt);
  }

  getSpeakingPrimaryActionLabel(): string {
    return this.speakingSessionController.getSpeakingPrimaryActionLabel();
  }

  getSpeakingTurnActionLabel(): string {
    return this.speakingSessionController.getSpeakingTurnActionLabel();
  }

  toggleSpeakingConversation(): void {
    if (this.speakingSessionActive) {
      void this.finishSpeakingSessionAsync();
      return;
    }
    void this.startSpeakingSession();
  }

  toggleSpeakingTurnRecording(): void {
    void this.toggleSpeakingTurnRecordingAsync();
  }

  private async toggleSpeakingTurnRecordingAsync(): Promise<void> {
    await this.speakingRecordingController.toggleSpeakingTurnRecordingAsync();
  }

  finishSpeakingSession(): void {
    void this.finishSpeakingSessionAsync();
  }

  private async finishSpeakingSessionAsync(): Promise<void> {
    await this.speakingSessionController.finishSpeakingSessionAsync();
  }

  private async startSpeakingSession(): Promise<void> {
    await this.speakingSessionController.startSpeakingSession();
  }

  getSpeakingAttemptProgress(attempt: BookSpeakingAttempt): number {
    return this.speakingSessionController.getSpeakingAttemptProgress(attempt);
  }

  setSpeakingVoiceVolume(value: number | string): void {
    this.speakingVoiceVolume = clamp(Number(value) || 0, 0, 1);
    if (this.speakingPlaybackAudio) {
      this.speakingPlaybackAudio.volume = this.speakingVoiceVolume;
    }
  }

  toggleSpeakingAttemptPlayback(attempt: BookSpeakingAttempt, source: 'student' | 'ai' = 'student'): void {
    this.speakingPlaybackController.toggleSpeakingAttemptPlayback(attempt, source);
  }

  private async replaySpeakingAttemptAiVoice(attempt: BookSpeakingAttempt): Promise<void> {
    const text = this.getSpeakingAttemptAiText(attempt);
    if (!text) {
      showAppNotification('This attempt has no speaking response yet.', 'info');
      return;
    }
    const language = this.getSpeakingAiLanguage(this.findElementById(attempt.elementId));
    await this.aiSpeakingRuntime.speak(text, language);
  }

  async exportSpeakingAttempt(attempt: BookSpeakingAttempt): Promise<void> {
    await this.speakingPlaybackController.exportSpeakingAttempt(attempt);
  }

  async exportSpeakingSession(session: SpeakingSessionSummary): Promise<void> {
    await this.speakingPlaybackController.exportSpeakingSession(session);
  }

  async toggleSpeakingSessionPlayback(session: SpeakingSessionSummary): Promise<void> {
    await this.speakingPlaybackController.toggleSpeakingSessionPlayback(session);
  }

  isSpeakingSessionPlaying(session: SpeakingSessionSummary): boolean {
    return this.speakingPlaybackController.isSpeakingSessionPlaying(session);
  }

  async deleteSpeakingAttempt(attempt: BookSpeakingAttempt): Promise<void> {
    await this.speakingPlaybackController.deleteSpeakingAttempt(attempt);
  }

  async deleteSpeakingSession(session: SpeakingSessionSummary): Promise<void> {
    await this.speakingPlaybackController.deleteSpeakingSession(session);
  }

  async renameSpeakingSession(session: SpeakingSessionSummary, value: string): Promise<void> {
    await this.speakingPlaybackController.renameSpeakingSession(session, value);
  }
  getElementAssetUrl(element: BookElement): string {
    return this.mediaController.getElementAssetUrl(element);
  }

  getElementMediaUrl(element: BookElement): string {
    return this.mediaController.getElementMediaUrl(element);
  }

  isYouTubeVideo(element: BookElement | null): boolean {
    return this.mediaController.isYouTubeVideo(element);
  }

  getYouTubeEmbedUrl(element: BookElement | null): SafeResourceUrl | null {
    return this.mediaController.getYouTubeEmbedUrl(element);
  }

  getYouTubeWatchUrl(element: BookElement | null): string {
    return this.mediaController.getYouTubeWatchUrl(element);
  }

  openVideoExternally(element: BookElement | null): void {
    this.mediaController.openVideoExternally(element);
  }

  getElementText(element: BookElement): string {
    return this.mediaController.getElementText(element);
  }

  getPagePdfUrl(page: BookPage): string {
    return this.mediaController.getPagePdfUrl(page);
  }

  onPdfPageSize(size: { width: number; height: number }): void {
    if (size.width > 0 && size.height > 0) {
      this.pageAspectRatio = `${size.width} / ${size.height}`;
      this.updateReaderSpreadWidth();
      this.resizeDrawingCanvas(size.width, size.height);
    }
    // The visible page is on screen now: this is the moment to warm the neighbours.
    this.schedulePdfPrefetch();
  }

  private pdfPrefetchTimer: number | null = null;

  // Page turns re-rasterize the target page with pdf.js, which is what makes them feel slow on
  // weaker screens (smart boards). Once the current page has settled, quietly render the next
  // and previous pages into a small cache so the turn becomes a single drawImage.
  /** Focus was switched on: start drawing this page's focus-size picture now. */
  prefetchForFocus(): void {
    this.schedulePdfPrefetch(0);
  }

  private schedulePdfPrefetch(delayMs = 300): void {
    if (this.pdfPrefetchTimer !== null) window.clearTimeout(this.pdfPrefetchTimer);
    this.zone.runOutsideAngular(() => {
      this.pdfPrefetchTimer = window.setTimeout(() => {
        this.pdfPrefetchTimer = null;
        if (this.destroyed || this.expandedFocusElement) return;
        const requests = this.getPdfPrefetchRequests();
        if (requests.length) PdfPageCanvasComponent.prefetch(requests);
      }, delayMs);
    });
  }

  private getPdfPrefetchRequests(): PdfPrefetchRequest[] {
    const requests: PdfPrefetchRequest[] = [];
    const add = (index: number, renderScale: number): void => {
      const page = this.visiblePages[index];
      if (!page || page.type !== 'pdf') return;
      const sourceUrl = this.getPagePdfUrl(page);
      if (!sourceUrl) return;
      requests.push({ sourceUrl, pageNumber: page.pdfPage || 1, renderScale, rotation: this.getPageRotation(page) });
    };
    const primary = BookReaderPageFrameComponent.PRIMARY_RENDER_SCALE;
    const companion = BookReaderPageFrameComponent.COMPANION_RENDER_SCALE;
    const current = this.currentPageIndex;
    // Focus is on and this page has focus areas: the sharper picture a focus area opens with
    // comes first, so clicking one shows it straight away instead of redrawing the page then.
    if (this.focusMode && this.currentPage?.elements.some((element) => element.type === 'focus')) {
      add(current, BookReaderPageFrameComponent.FOCUS_CROP_RENDER_SCALE);
    }
    // Forward turns are far more common than backward ones, so next goes first. In two-page
    // mode a turn also changes which page sits in the smaller companion slot.
    add(current + 1, primary);
    if (this.twoPageMode) add(current + 2, companion);
    add(current - 1, primary);
    if (this.twoPageMode) add(current, companion);
    return requests;
  }

  async canDeactivate(): Promise<boolean> {
    return this.confirmStopSpeakingForInterruption();
  }

  async close(): Promise<void> {
    if (!(await this.confirmStopSpeakingForInterruption())) return;
    this.stopGuideAudioAndReturnHome();
    this.activeSpeakingElement = null;
    this.activeSpeakingPage = null;
    this.speakingPanelExpanded = false;
    this.resetSpeakingSessionState();
    await this.router.navigate(['/topics'], { queryParams: { category: 'books' } });
  }

  async edit(): Promise<void> {
    if (!this.book) return;
    if (!(await this.confirmStopSpeakingForInterruption())) return;
    this.stopGuideAudioAndReturnHome();
    this.activeSpeakingElement = null;
    this.activeSpeakingPage = null;
    this.speakingPanelExpanded = false;
    this.resetSpeakingSessionState();
    await this.router.navigate(['/books', this.book.id, 'edit'], {
      state: {
        warmBook: this.book,
        pageSource: this.pageSource,
        pageId: this.currentPage?.id,
        workbookId: this.activeWorkbookId
      }
    });
  }

  /**
   * A PPT icon: plays the linked presentation in No-Prep's player, which comes back to this page.
   * A book shared from another computer links a presentation that isn't here; one added here
   * with the same title is used instead.
   */
  private async openPresentationElement(element: BookElement, page = this.currentPage, index = 0): Promise<void> {
    // One of the icon's presentations (the first, for an icon that holds one).
    const entry: IconLink = iconLinks(element)[index] ?? element.data;
    const returnParams = {
      returnToBookId: this.book?.id || '',
      returnToBookPageId: page?.id || this.currentPage?.id || '',
      returnToBookPageSource: this.pageSource,
      returnToWorkbookId: this.activeWorkbookId || ''
    };
    if (entry['presentationKind'] === 'link') {
      // Canva / Google Slides: plays on every device. The book carries the link, so a book shared
      // from another teacher adds it to this device's Presentations the first time.
      const linkId = String(entry['presentationId'] || '');
      let link = linkId ? await this.presentationLinks.get(linkId) : null;
      if (!link && entry['presentationUrl']) {
        link = await this.presentationLinks.add(String(entry['presentationUrl']), String(entry['presentationTitle'] || ''), linkId || undefined);
      }
      if (!link) {
        window.alert(this.languageService.translate('readerPresentationNotLinked'));
        return;
      }
      this.stopGuideAudioAndReturnHome();
      await this.router.navigate(['/presentations', 'link', link.id], { queryParams: returnParams });
      return;
    }
    if (!this.presentations.isDesktop) {
      window.alert(this.languageService.translate('presentationsDesktopOnly'));
      return;
    }
    const linkedId = String(entry['presentationId'] || '');
    const title = String(entry['presentationTitle'] || '').trim().toLowerCase();
    if (!linkedId) {
      window.alert(this.languageService.translate('readerPresentationNotLinked'));
      return;
    }
    await this.presentations.refresh();
    const items = this.presentations.items$.value;
    const item = items.find((entry) => entry.id === linkedId)
      ?? (title ? items.find((entry) => entry.title.trim().toLowerCase() === title) : undefined);
    if (!item) {
      window.alert(this.languageService.translate('readerPresentationMissing', { title: entry['presentationTitle'] || '' }));
      return;
    }
    this.stopGuideAudioAndReturnHome();
    const startSlide = Math.max(1, Number(entry['startSlide']) || 1);
    await this.router.navigate(['/presentations', item.id, 'play'], {
      queryParams: { ...returnParams, ...(startSlide > 1 ? { slide: startSlide } : {}) }
    });
  }

  private async openGameElement(element: BookElement, page = this.currentPage, index = 0): Promise<void> {
    // One of the icon's topics (the first, for an icon that holds one).
    const entry: IconLink = iconLinks(element)[index] ?? element.data;
    const topicId = await this.ensureGameTopicAvailable(element, entry, index);
    if (!Number.isFinite(topicId) || topicId <= 0) {
      window.alert(this.languageService.translate('readerChooseGameTopicFirst'));
      return;
    }

    const activityParams = this.getGameActivityQueryParams(element);
    if (element.data['activityMode'] === 'selected' && !activityParams['bookAllowedActivityIds']) {
      window.alert('No activities have been selected for this game.');
      return;
    }

    await this.router.navigate(['/topics', topicId, 'activities'], {
      queryParams: {
        returnToBookId: this.book?.id || '',
        returnToBookPageId: page?.id || this.currentPage?.id || '',
        returnToBookPageSource: this.pageSource,
        returnToWorkbookId: this.activeWorkbookId || '',
        ...activityParams
      }
    });
  }

  private getGameActivityQueryParams(element: BookElement): Record<string, string> {
    if (element.data['activityMode'] !== 'selected') return {};
    const ids = normalizeAllowedActivityIds(element.data['allowedActivityIds']).slice(0, 64);
    return {
      bookActivityMode: 'selected',
      bookAllowedActivityIds: ids.join(',')
    };
  }

  /** The topic of one of the icon's entries on this computer, made from the book's copy if needed. */
  private async ensureGameTopicAvailable(element: BookElement, entry: IconLink, index: number): Promise<number> {
    const topicId = Number(entry['topicId']);
    const bookTopicPath = String(entry['bookTopicPath'] || '');
    if (!this.book || !bookTopicPath) {
      if (Number.isFinite(topicId) && topicId > 0 && await this.db.getTopicById(topicId)) {
        return topicId;
      }
      return topicId;
    }

    try {
      const response = await fetch(this.bookLibrary.getAssetUrl(this.book.id, bookTopicPath));
      if (!response.ok) {
        return topicId;
      }
      const snapshotText = await response.text();
      if (new Blob([snapshotText]).size > MAX_BOOK_TOPIC_SNAPSHOT_BYTES) {
        return topicId;
      }
      const snapshot = JSON.parse(snapshotText);
      const name = String(snapshot?.topic?.name || entry['topicName'] || 'Book Game Topic');
      const snapshotItems = getSafeBookTopicItems(snapshot);
      if (Number.isFinite(topicId) && topicId > 0 && await this.doesTopicMatchSnapshot(topicId, name, snapshotItems)) {
        return topicId;
      }
      // Made while reading a book: at the top of the library, not in whatever folder was open last.
      const newTopicId = await this.db.createTopic(name, normalizeCefrLevel(snapshot?.topic?.level), normalizeSpeakingExam(snapshot?.topic?.exam), null);
      const items = snapshotItems
        ? await Promise.all(snapshotItems.map(async (item: any) => ({
            text: String(item?.text || ''),
            image: item?.image ? await dataUrlToBlob(String(item.image), 'image') : undefined,
            audio: item?.audio ? await dataUrlToBlob(String(item.audio), 'audio') : undefined,
            bubble: normalizeStoryBubble(item?.bubble)
          })))
        : [{ text: name, image: undefined, audio: undefined }];
      await this.db.addItems(newTopicId, items);
      if (iconLinks(element)[index]) {
        updateIconLink(element, index, { topicId: newTopicId, topicName: name });
      } else {
        element.data['topicId'] = newTopicId;
        element.data['topicName'] = name;
        element.data['label'] = name;
      }
      return newTopicId;
    } catch {
      return topicId;
    }
  }

  private async doesTopicMatchSnapshot(topicId: number, snapshotName: string, snapshotItems: any[] | null): Promise<boolean> {
    const topic = await this.db.getTopicById(topicId);
    if (!topic || String(topic.name || '') !== snapshotName) {
      return false;
    }
    if (!snapshotItems) {
      return true;
    }
    const items = await this.db.getItemsSnapshot(topicId);
    if (items.length !== snapshotItems.length) {
      return false;
    }
    return items.every((item, index) => String(item.text || '') === String(snapshotItems[index]?.text || ''));
  }

  private resizeDrawingCanvas(width: number, height: number): void {
    this.annotationController.resizeDrawingCanvas(width, height);
  }

  private resetDrawingCanvas(): void {
    this.annotationController.resetDrawingCanvas();
  }

  private getPagePointFromEvent(frame: HTMLElement | null, event: MouseEvent | PointerEvent): { x: number; y: number } | null {
    return this.annotationController.getPagePointFromEvent(frame, event);
  }

  private getPageContentRect(pageId: string): DOMRect | null {
    return this.annotationController.getPageContentRect(pageId);
  }

  private redrawDrawingCanvas(pageId?: string): void {
    this.annotationController.redrawDrawingCanvas(pageId);
  }

  private invalidateDrawingCache(pageId?: string): void {
    this.annotationController.invalidateDrawingCache(pageId);
  }

  private clearDrawingCache(): void {
    this.annotationController.clearDrawingCache();
  }

  private markVisiblePagesDirty(): void {
    this.visiblePagesDirty = true;
    this.visiblePagesCache = [];
  }

  private getPageAnnotations(pageId: string): BookPageAnnotations {
    return this.annotationController.getPageAnnotations(pageId);
  }

  private getActiveAnnotationPages(): BookPage[] {
    return this.annotationController.getActiveAnnotationPages();
  }

  private getActiveAnnotationPageIds(): string[] {
    return this.annotationController.getActiveAnnotationPageIds();
  }

  private getAllBookPages(): BookPage[] {
    if (!this.book) return [];
    return [
      ...(this.book.pages || []),
      ...(this.book.workbooks || []).flatMap((workbook) => workbook.pages || [])
    ];
  }

  private pushUndoAction(action: ReaderAnnotationAction): void {
    this.annotationController.pushUndoAction(action);
  }

  private removeStrokeById(pageId: string, strokeId: string): BookAnnotationStroke | null {
    return this.annotationController.removeStrokeById(pageId, strokeId);
  }

  private getVisiblePageById(pageId: string): BookPage | null {
    return this.visiblePages.find((page) => page.id === pageId) ?? null;
  }

  private async saveAnnotations(): Promise<void> {
    await this.annotationController.saveAnnotations();
  }

  private async flushAnnotationsNow(): Promise<void> {
    await this.annotationController.flushAnnotationsNow();
  }

  private scheduleTaskResponseSave(): void {
    if (this.taskResponseSaveTimer !== null) {
      window.clearTimeout(this.taskResponseSaveTimer);
    }
    this.taskResponseSaveTimer = window.setTimeout(() => {
      void this.flushTaskResponses();
    }, 500);
  }

  private async flushTaskResponses(): Promise<void> {
    if (this.taskResponseSaveTimer !== null) {
      window.clearTimeout(this.taskResponseSaveTimer);
      this.taskResponseSaveTimer = null;
    }
    if (!this.pendingTaskResponseIds.size) return;
    const taskIds = Array.from(this.pendingTaskResponseIds);
    const responses = taskIds
      .map((taskId) => this.taskResponses.get(taskId))
      .filter((response): response is BookTaskResponse => !!response);
    this.pendingTaskResponseIds.clear();
    try {
      await this.taskResponseService.saveMany(responses);
    } catch (error) {
      console.error('Failed to save task responses:', error);
      taskIds.forEach((taskId) => this.pendingTaskResponseIds.add(taskId));
      showAppNotification('Could not save your answers. Please try again.', 'error');
    }
  }

  private createEmptyAnnotations(bookId: string): BookAnnotations {
    return {
      version: '1.0',
      bookId,
      pages: {},
      updatedAt: new Date().toISOString()
    };
  }

  private createId(prefix: string): string {
    if (crypto.randomUUID) {
      return `${prefix}-${crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  trackByPageId(index: number, page: BookPage): string {
    return page.id || String(index);
  }

  trackByVirtualPageId(_index: number, item: { page: BookPage; index: number }): string {
    return item.page.id || String(item.index);
  }

  onReaderThumbScroll(event: Event): void {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    this.pendingReaderThumbScrollTarget = target;
    if (this.readerThumbScrollFrame) return;
    this.readerThumbScrollFrame = requestAnimationFrame(() => {
      this.readerThumbScrollFrame = 0;
      const scrollTarget = this.pendingReaderThumbScrollTarget;
      this.pendingReaderThumbScrollTarget = null;
      if (!scrollTarget) return;
      this.readerThumbScrollTop = scrollTarget.scrollTop;
      this.readerThumbViewportHeight = scrollTarget.clientHeight || this.readerThumbViewportHeight;
      const firstThumb = scrollTarget.querySelector<HTMLElement>('.reader-page-option');
      if (firstThumb?.offsetHeight) {
        this.readerThumbItemHeight = firstThumb.offsetHeight + 8;
      }
      this.cdr.detectChanges();
    });
  }

  @HostListener('window:pointerup')
  onWindowPointerUp(): void {
    this.stopDrawing();
  }

  private async refreshSpeakingRuntimeStatus(element = this.activeSpeakingElement): Promise<AiSpeakingRuntimeStatus> {
    return this.speakingPackController.refreshSpeakingRuntimeStatus(element);
  }

  private async startSpeakingConversation(): Promise<void> {
    await this.speakingRecordingController.startSpeakingConversation();
  }

  private async stopSpeakingConversation(saveAttempt: boolean): Promise<void> {
    await this.speakingRecordingController.stopSpeakingConversation(saveAttempt);
  }

  private async finalizeSpeakingRecording(key: string, mimeType: string, saveAttempt: boolean): Promise<void> {
    await this.speakingRecordingController.finalizeSpeakingRecording(key, mimeType, saveAttempt);
  }
  private async tryTranscribeSpeakingAttempt(attempt: BookSpeakingAttempt): Promise<void> {
    await this.speakingAiController.tryTranscribeSpeakingAttempt(attempt);
  }

  private buildSpeakingTaskConfig(element: BookElement): AiSpeakingTaskConfig {
    return this.speakingAiController.buildSpeakingTaskConfig(element);
  }

  private buildSpeakingDialogueHistory(currentAttempt: BookSpeakingAttempt, latestStudentText: string): AiSpeakingTurn[] {
    return this.speakingAiController.buildSpeakingDialogueHistory(currentAttempt, latestStudentText);
  }

  private getSpeakingAttemptStudentText(attempt: BookSpeakingAttempt): string {
    return this.speakingAiController.getSpeakingAttemptStudentText(attempt);
  }

  private getSpeakingAttemptAiText(attempt: BookSpeakingAttempt): string {
    return this.speakingAiController.getSpeakingAttemptAiText(attempt);
  }

  private isSpeakingAttemptProcessing(attempt: BookSpeakingAttempt): boolean {
    return this.speakingAiController.isSpeakingAttemptProcessing(attempt);
  }

  private getNextSpeakingTurnIndex(element: BookElement | null): number {
    return this.speakingAiController.getNextSpeakingTurnIndex(element);
  }

  private sortSpeakingAttemptsByTurn(attempts: BookSpeakingAttempt[]): BookSpeakingAttempt[] {
    return this.speakingAiController.sortSpeakingAttemptsByTurn(attempts);
  }

  private compareSpeakingAttemptsByTurn(a: BookSpeakingAttempt, b: BookSpeakingAttempt): number {
    return this.speakingAiController.compareSpeakingAttemptsByTurn(a, b);
  }

  private async generateSpeakingSessionFeedback(element: BookElement, sessionId: string): Promise<void> {
    await this.speakingAiController.generateSpeakingSessionFeedback(element, sessionId);
  }

  private async generateSpeakingClosingFeedback(element: BookElement, sessionId: string): Promise<void> {
    await this.speakingAiController.generateSpeakingClosingFeedback(element, sessionId);
  }

  private parseSpeakingSessionFeedback(attempts: BookSpeakingAttempt[]): AiSpeakingSessionFeedbackResult | undefined {
    for (let index = attempts.length - 1; index >= 0; index -= 1) {
      const raw = attempts[index].sessionFeedback;
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        return {
          fluency: String(parsed?.fluency || ''),
          vocabulary: String(parsed?.vocabulary || ''),
          grammar: String(parsed?.grammar || ''),
          summary: String(parsed?.summary || '')
        };
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
  private findSpeakingAttemptByKey(key: string): BookSpeakingAttempt | null {
    for (const attempts of this.speakingAttempts.values()) {
      const found = attempts.find((attempt) => attempt.key === key);
      if (found) return found;
    }
    return null;
  }

  private resetSpeakingSessionState(): void {
    this.aiSpeakingRuntime.stopSpeaking();
    this.speakingSessionActive = false;
    this.activeSpeakingSessionId = null;
    this.speakingSessionStartedAt = 0;
    this.speakingTurnIndex = 0;
  }

  private resetSpeakingRecorderState(): void {
    this.speakingRecordingController.resetSpeakingRecorderState();
  }

  private startSpeakingRecordingLevelMeter(stream: MediaStream): void {
    this.speakingRecordingController.startSpeakingRecordingLevelMeter(stream);
  }

  private updateSpeakingRecordingLevel(): void {
    this.speakingRecordingController.updateSpeakingRecordingLevel();
  }

  private stopSpeakingRecordingLevelMeter(): void {
    this.speakingRecordingController.stopSpeakingRecordingLevelMeter();
  }

  private setSpeakingRecordingVisualLevel(level: number): void {
    this.speakingRecordingController.setSpeakingRecordingVisualLevel(level);
  }

  private createSpeakingMediaRecorder(stream: MediaStream): MediaRecorder {
    return this.speakingRecordingController.createSpeakingMediaRecorder(stream);
  }
  private stopSpeakingPlayback(): void {
    this.speakingPlaybackController.stopSpeakingPlayback();
  }

  private playSpeakingAttemptAudio(attempt: BookSpeakingAttempt, source: 'student' | 'ai'): void {
    this.speakingPlaybackController.playSpeakingAttemptAudio(attempt, source);
  }

  private revokeSpeakingAttemptAudioUrls(): void {
    this.speakingPlaybackController.revokeSpeakingAttemptAudioUrls();
  }

  private playSpeakingUiSound(src: string): void {
    const audio = new Audio(src);
    audio.volume = 0.85;
    void audio.play().catch(() => undefined);
  }

  private async confirmStopSpeakingForInterruption(): Promise<boolean> {
    if (!this.speakingConversationActive && !this.speakingSessionActive) return true;
    // Electron's native window.confirm() can leave the renderer without keyboard
    // focus after it closes, which makes text inputs on the next page appear frozen.
    // The in-app confirmation modal avoids that entirely.
    const confirmed = await this.confirmationService.confirm('AI conversation is running. Stop and save it before leaving?');
    if (confirmed) {
      const feedbackElement = this.activeSpeakingElement;
      const feedbackSessionId = this.activeSpeakingSessionId;
      void this.stopSpeakingConversation(true);
      this.resetSpeakingSessionState();
      this.moveOwlToCorner();
      if (feedbackElement && feedbackSessionId) {
        void this.generateSpeakingClosingFeedback(feedbackElement, feedbackSessionId);
      }
    }
    return confirmed;
  }

  private async loadSpeakingAttempts(bookId: string): Promise<void> {
    this.speakingAttempts.clear();
    const validElementIds = new Set(this.getAllBookPages()
      .flatMap((page) => page.elements)
      .filter((element) => element.type === 'speakingAi')
      .map((element) => element.id));
    await this.speakingAttemptService.cleanupBook(bookId, validElementIds);
    const attempts = await this.speakingAttemptService.loadBook(bookId);
    for (const attempt of attempts) {
      if (!validElementIds.has(attempt.elementId)) continue;
      if (attempt.status === 'active') {
        attempt.status = 'saved';
      }
      const list = this.speakingAttempts.get(attempt.elementId) ?? [];
      list.push(attempt);
      this.speakingAttempts.set(attempt.elementId, list);
    }
  }

  private async loadPageProgress(bookId: string): Promise<void> {
    const records = await this.pageProgressService.loadBook(bookId);
    this.pageProgress = new Map(records.map((record) => [record.pageId, record]));
    for (const record of records) {
      if (record.guideDotsCompleted > 0) {
        this.guideProgress[record.pageId] = Math.max(this.guideProgress[record.pageId] ?? 0, record.guideDotsCompleted);
      }
    }
  }

  persistPageReached(page: BookPage | null): void {
    if (!page || !this.book) return;
    const bookId = this.book.id;
    const workbookId = this.pageSource === 'workbook' ? this.activeWorkbookId ?? undefined : undefined;
    void this.pageProgressService.markPageReached(bookId, page.id, workbookId).then((record) => {
      this.pageProgress.set(page.id, record);
    });
    void this.lastPositionService.save(
      bookId,
      this.pageSource,
      page.id,
      workbookId,
      undefined,
      this.lessonSession?.lessonId
    );
  }

  private findLessonById(lessonId: string): { unit: ProgressMapUnit; lesson: ProgressMapLesson } | null {
    const mapPage = this.book?.pages.find((page) => page.type === 'progressMap');
    for (const unit of mapPage?.progressUnits ?? []) {
      const lesson = unit.lessons.find((item) => item.id === lessonId);
      if (lesson) return { unit, lesson };
    }
    return null;
  }

  private restoreLessonSession(lessonId: string | undefined): void {
    this.lessonSession = null;
    if (!lessonId || !this.isProgressReaderModeActive()) return;
    const found = this.findLessonById(lessonId);
    if (!found) return;
    const mainPageIds = getLessonPageRefs(found.lesson).filter((ref) => !ref.workbookId).map((ref) => ref.pageId);
    if (!mainPageIds.length) return;
    this.lessonSession = { unitId: found.unit.id, lessonId: found.lesson.id, pageIds: mainPageIds };
  }

  private async resumeLastPosition(bookId: string): Promise<void> {
    const record = await this.lastPositionService.load(bookId);
    if (!record) return;

    this.restoreLessonSession(record.lessonId);

    if (record.pageSource === 'workbook' && record.workbookId) {
      const workbook = this.getWorkbook(record.workbookId);
      const visibleWorkbookPageIds = workbook?.pages.filter((page) => !page.hidden).map((page) => page.id) ?? [];
      const workbookPageIndex = visibleWorkbookPageIds.findIndex((id) => id === record.pageId);
      if (workbook && workbookPageIndex >= 0) {
        this.pageSource = 'workbook';
        this.activeWorkbookId = workbook.id;
        this.workbookSession = {
          mainPageId: '',
          workbookId: workbook.id,
          pageIds: visibleWorkbookPageIds
        };
        this.markVisiblePagesDirty();
        this.currentPageIndex = workbookPageIndex;
        return;
      }
    }

    this.markVisiblePagesDirty();
    const pageIndex = this.visiblePages.findIndex((page) => page.id === record.pageId);
    if (pageIndex >= 0) {
      this.currentPageIndex = pageIndex;
    }
  }

  persistGuideDotProgress(page: BookPage, count: number): void {
    if (!this.book) return;
    const bookId = this.book.id;
    const workbookId = this.pageSource === 'workbook' ? this.activeWorkbookId ?? undefined : undefined;
    void this.pageProgressService.markGuideDotsCompleted(bookId, page.id, workbookId, count).then((record) => {
      this.pageProgress.set(page.id, record);
    });
  }

  isLessonComplete(lesson: ProgressMapLesson): boolean {
    return this.progressController.isLessonComplete(lesson);
  }

  isProgressReaderModeActive(): boolean {
    const mapPage = this.book?.pages.find((page) => page.type === 'progressMap');
    return !!mapPage && getProgressNavigationMode(mapPage) === 'reader';
  }

  isLessonUnlocked(unit: ProgressMapUnit, lessonIndex: number): boolean {
    return this.progressController.isLessonUnlocked(unit, lessonIndex);
  }

  getUnitCompletionRatio(unit: ProgressMapUnit): number {
    return this.progressController.getUnitCompletionRatio(unit);
  }

  isUnitUnlocked(units: ProgressMapUnit[], unitIndex: number): boolean {
    return this.progressController.isUnitUnlocked(units, unitIndex);
  }

  getBookCompletionPercent(): number {
    return this.progressController.getBookCompletionPercent();
  }

  private findElementById(elementId: string): BookElement | null {
    return this.getAllBookPages()
      .flatMap((page) => page.elements)
      .find((element) => element.id === elementId) ?? null;
  }

  private stopGuideAudio(): void {
    this.guideController.stopGuideAudio();
  }

  private stopGuideAudioAndReturnHome(): void {
    this.guideController.stopGuideAudioAndReturnHome();
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.layoutController.onWindowResize();
  }

  // Wired up manually in ngOnInit (see pointerMoveListener), not via @HostListener.
  onDocumentPointerMove(event: PointerEvent): void {
    this.annotationController.onDocumentPointerMove(event);
    this.tracingController.onDocumentPointerMove(event);
  }

  private scheduleReaderInteractionRefresh(): void {
    if (this.readerInteractionFrame) return;
    this.readerInteractionFrame = requestAnimationFrame(() => {
      this.readerInteractionFrame = 0;
      this.zone.run(() => this.cdr.detectChanges());
    });
  }

  @HostListener('document:pointerup')
  onDocumentPointerUp(): void {
    this.annotationController.onDocumentPointerUp();
  }

  @HostListener('document:pointercancel')
  onDocumentPointerCancel(): void {
    this.annotationController.onDocumentPointerCancel();
  }

  private moveOwlToElement(element: BookElement, page = this.currentPage): void {
    const target = this.getRenderedElementScreenCenter(element, page)
      ?? this.getPageCoordinateScreenPoint(
        page,
        element.x + (element.width || 0.06) / 2,
        element.y + (element.height || 0.06) / 2
      );
    if (!target) {
      this.moveOwlToCorner();
      return;
    }

    const bounds = this.getOwlVisibleBounds(true);
    this.owlX = clamp(target.x, bounds.minX, bounds.maxX);
    this.owlY = clamp(target.y, bounds.minY, bounds.maxY);
  }

  private moveOwlToGuidePin(pin: GuideTimelinePin, page = this.currentPage): void {
    const target = this.getPageCoordinateScreenPoint(page, clamp(pin.x, 0, 1), clamp(pin.y, 0, 1));
    if (!target) {
      this.moveOwlToCorner();
      return;
    }
    const bounds = this.getOwlVisibleBounds(true);
    this.owlX = clamp(target.x, bounds.minX, bounds.maxX);
    this.owlY = clamp(target.y, bounds.minY, bounds.maxY);
  }

  private getRenderedElementScreenCenter(element: BookElement, page: BookPage | null): { x: number; y: number } | null {
    if (!element?.id || !page?.id) return null;
    const frame = this.getPageFrameForPageId(page.id);
    const renderedElement = frame?.querySelector<HTMLElement>(`.reader-element[data-element-id="${CSS.escape(element.id)}"]`);
    if (!renderedElement) return null;
    const rect = renderedElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2
    };
  }

  private getPageCoordinateScreenPoint(page: BookPage | null, x: number, y: number): { x: number; y: number } | null {
    const frame = page ? this.getPageFrameForPageId(page.id) ?? this.getPrimaryPageFrameElement() : this.getPrimaryPageFrameElement();
    if (!frame) return null;
    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    let visibleX = clamp(x, 0, 1);
    let visibleY = clamp(y, 0, 1);
    if (page && this.isFocusCropActive(page)) {
      const focus = getClampedFocusRect(this.expandedFocusElement);
      visibleX = (visibleX - focus.x) / focus.width;
      visibleY = (visibleY - focus.y) / focus.height;
    }
    visibleX = clamp(visibleX, 0, 1);
    visibleY = clamp(visibleY, 0, 1);
    return {
      x: rect.left + visibleX * rect.width,
      y: rect.top + visibleY * rect.height
    };
  }

  private moveOwlToCorner(): void {
    this.owlTeaching = false;
    this.owlImage = 'assets/gifs/owl-corner.webp';
    const bounds = this.getOwlVisibleBounds(false);
    this.owlX = bounds.maxX;
    this.owlY = bounds.maxY;
    this.forceUiRefresh();
  }

  private getPageFrameForPageId(pageId: string): HTMLElement | null {
    return this.readerStage?.nativeElement.querySelector<HTMLElement>(`.page-frame[data-page-id="${CSS.escape(pageId)}"]`) ?? null;
  }

  private getPrimaryPageFrameElement(): HTMLElement | null {
    const currentPageId = this.currentPage?.id;
    return currentPageId
      ? this.getPageFrameForPageId(currentPageId)
      : this.readerStage?.nativeElement.querySelector<HTMLElement>('.page-frame') ?? null;
  }

  private getOwlVisibleBounds(teaching: boolean): { minX: number; maxX: number; minY: number; maxY: number } {
    const owlSize = clamp(window.innerWidth * 0.09, 68, 112);
    if (teaching) {
      const inset = 12;
      return {
        minX: owlSize * 0.5 + inset,
        maxX: Math.max(owlSize * 0.5 + inset, window.innerWidth - owlSize * 0.5 - inset),
        minY: owlSize + inset,
        maxY: Math.max(owlSize + inset, window.innerHeight - inset)
      };
    }
    const sideInset = owlSize * 0.6 + 12;
    const verticalInset = owlSize * 0.55 + 12;
    return {
      minX: sideInset,
      maxX: Math.max(sideInset, window.innerWidth - sideInset),
      minY: verticalInset,
      maxY: Math.max(verticalInset, window.innerHeight - verticalInset)
    };
  }

  private syncActiveTextEditorSize(event?: Event): void {
    this.annotationController.syncActiveTextEditorSize(event);
  }

  private updateReaderSpreadWidth(afterLayout?: () => void): void {
    this.layoutController.updateReaderSpreadWidth(afterLayout);
  }

  private shouldAnchorTwoPageZoom(previousZoom: number): boolean {
    return this.layoutController.shouldAnchorTwoPageZoom(previousZoom);
  }

  private getSinglePageZoomAnchor(): { x: number; y: number } | null {
    return this.layoutController.getSinglePageZoomAnchor();
  }

  private restoreSinglePageZoomAnchor(anchor: { x: number; y: number }): void {
    this.layoutController.restoreSinglePageZoomAnchor(anchor);
  }

  private anchorTwoPageZoomToTopLeft(): void {
    this.layoutController.anchorTwoPageZoomToTopLeft();
  }

  private centerReaderZoom(): void {
    this.layoutController.centerReaderZoom();
  }

  private getPageAspectRatioNumber(page = this.currentPage): number {
    return this.layoutController.getPageAspectRatioNumber(page);
  }

  private getCurrentFrameAspectRatioNumber(): number {
    return this.layoutController.getCurrentFrameAspectRatioNumber();
  }

  private syncSelectedTextBox(pageId = this.selectedText?.pageId, textId = this.selectedText?.textId): void {
    this.annotationController.syncSelectedTextBox(pageId, textId);
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms / this.currentSpeechSpeed));
  }

  private nextFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  private forceUiRefresh(): void {
    if (this.destroyed) return;
    this.zone.run(() => {
      if (this.destroyed) return;
      this.cdr.detectChanges();
      this.scheduleSpeakingChatScrollToBottom();
      requestAnimationFrame(() => {
        if (this.destroyed) return;
        this.zone.run(() => {
          if (this.destroyed) return;
          this.cdr.detectChanges();
          this.scheduleSpeakingChatScrollToBottom();
        });
      });
    });
  }

  private scheduleSpeakingChatScrollToBottom(): void {
    if (!this.speakingSessionActive) return;
    if (this.speakingChatScrollFrame) {
      cancelAnimationFrame(this.speakingChatScrollFrame);
    }
    this.speakingChatScrollFrame = requestAnimationFrame(() => {
      this.speakingChatScrollFrame = 0;
      const chat = this.speakingPanel?.speakingAiChat?.nativeElement;
      if (!chat) return;
      chat.scrollTop = chat.scrollHeight;
    });
  }

  private getCachedAssetUrl(relativePath: string): string {
    if (!this.book || !relativePath) return '';
    const key = `${this.book.id}:${relativePath}`;
    let url = this.assetUrlCache.get(key);
    if (!url) {
      url = this.bookLibrary.getAssetUrl(this.book.id, relativePath);
      this.assetUrlCache.set(key, url);
    }
    return url;
  }

  private getCachedAssetFileUrl(relativePath: string): string {
    if (!this.book || !relativePath) return '';
    const key = `${this.book.id}:${relativePath}`;
    let url = this.assetFileUrlCache.get(key);
    if (!url) {
      url = this.bookLibrary.getAssetFileUrl(this.book.id, relativePath);
      this.assetFileUrlCache.set(key, url);
    }
    return url;
  }

  private refreshPdfUrl(): void {
    const page = this.currentPage;
    this.pageAspectRatio = '3 / 4';
    const sourcePdf = page?.sourcePdf || this.activeWorkbook?.sourcePdf || this.book?.sourcePdf;
    if (!this.book || !page || page.type !== 'pdf' || !sourcePdf) {
      this.pdfUrl = '';
      this.resizeDrawingCanvas(900, 1200);
      // A blank/non-PDF page never reports a rendered size, so kick off the neighbours here.
      this.schedulePdfPrefetch();
      return;
    }

    // Replacing a PDF in the creator reuses the same on-disk path (assets/source.pdf), so
    // this URL is otherwise identical before and after — Angular's ngOnChanges on
    // <app-pdf-page-canvas> wouldn't even see sourceUrl change, let alone refetch it.
    const baseUrl = this.bookLibrary.getAssetUrl(this.book.id, sourcePdf);
    const version = encodeURIComponent(this.book.updatedAt || '');
    this.pdfUrl = version ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}v=${version}` : baseUrl;
    this.forceUiRefresh();
  }

  private syncPageJumpValue(): void {
    this.pageJumpValue = this.pageNumberText(this.currentPageIndex);
  }

  /** The page's own number ('' for the progress map, which is not counted, like the printed book). */
  pageNumberText(index: number): string {
    const number = pageNumberAt(this.visiblePages, index);
    return number === null ? '' : String(number);
  }

  /** How many visible pages carry a number (all but the progress map). */
  get numberedPageCount(): number {
    return numberedPageCount(this.visiblePages);
  }

  /** The visible page that carries this number, or -1. */
  pageIndexForNumber(number: number): number {
    return pageIndexForNumber(this.visiblePages, number);
  }

  private appendStrokePoint(point: { x: number; y: number }): void {
    if (!this.activeStroke) return;
    const points = this.activeStroke.points;
    const previous = points.at(-1);
    if (!previous) {
      points.push(point);
      return;
    }

    const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
    const steps = Math.min(8, Math.max(1, Math.floor(distance / 0.01)));
    for (let step = 1; step <= steps; step++) {
      points.push({
        x: previous.x + (point.x - previous.x) * (step / steps),
        y: previous.y + (point.y - previous.y) * (step / steps)
      });
    }
  }

  private getWorkbook(workbookId: string): BookWorkbook | null {
    return this.book?.workbooks?.find((workbook) => workbook.id === workbookId) ?? null;
  }

  private getCurrentWorkbookLink(): WorkbookLink | null {
    const page = this.currentPage;
    if (!this.book || !page || this.pageSource !== 'main') return null;
    const links = this.book.workbookLinks?.[page.id] ?? [];
    return links.find((link) => {
      const workbook = this.getWorkbook(link.workbookId);
      return !!workbook && Array.isArray(link.pageIds) && link.pageIds.some((pageId) =>
        workbook.pages.some((workbookPage) => workbookPage.id === pageId && !workbookPage.hidden)
      );
    }) ?? null;
  }

  private applyNavigationPageState(): void {
    if (!this.book) return;
    const state = history.state || {};
    const pageId = String(state.pageId || '');
    const pageSource = state.pageSource === 'workbook' ? 'workbook' : 'main';

    if (pageSource === 'workbook') {
      const workbookId = String(state.workbookId || '');
      const workbook = this.getWorkbook(workbookId);
      const visibleWorkbookPageIds = workbook?.pages.filter((page) => !page.hidden).map((page) => page.id) ?? [];
      const workbookPageIndex = visibleWorkbookPageIds.findIndex((id) => id === pageId);
      if (workbook && workbookPageIndex >= 0) {
        this.pageSource = 'workbook';
        this.activeWorkbookId = workbook.id;
        this.workbookSession = {
          mainPageId: '',
          workbookId: workbook.id,
          pageIds: visibleWorkbookPageIds
        };
        this.markVisiblePagesDirty();
        this.currentPageIndex = workbookPageIndex;
        return;
      }
    }

    this.pageSource = 'main';
    this.activeWorkbookId = null;
    this.workbookSession = null;
    this.markVisiblePagesDirty();
    const pageIndex = this.visiblePages.findIndex((page) => page.id === pageId);
    if (pageIndex >= 0) {
      this.currentPageIndex = pageIndex;
    }
  }
}

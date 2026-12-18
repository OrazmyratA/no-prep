import { MARK_SIZE } from '../../../core/ai-topic/task-gaps';
import { iconLinks, moveIconLink, removeIconLink, setIconLinks, upsertIconLink } from '../../../core/book-icon-links';
import { BookElement, BookPage, numberedPageCount, pageIndexForNumber } from '../../../core/book.model';
import { parsePageList } from '../../../core/ai-topic/page-list';
import { normalizeAllowedActivityIds } from '../../topics/activity-select/activity-restriction';
import { PdfPageCanvasComponent } from '../pdf-page-canvas/pdf-page-canvas';

export interface AiPagesError {
  elementId: string;
  key: string;
  params: Record<string, string | number>;
}

/** Book pages rendered for the AI, or why they could not be. */
export type AiPagesResult =
  | { ok: true; pages: number[]; indexes: number[]; images: Blob[] }
  | { ok: false; key: string; params: Record<string, string | number> };

export interface GameElementLocation {
  element: BookElement;
  pageSource: 'main' | 'workbook';
  workbookId: string | null;
  pageIndex: number;
}

export class BookCreatorGameController {
  constructor(private readonly creator: any) {}

  // "Create with AI" on a game marker: the teacher types book pages, the AI builds the topic.
  /** Pages the AI the dialog will start on can read at once; null = AI not available here. */
  aiPageLimit: number | null = null;
  aiPagesError: AiPagesError | null = null;
  preparingAiPages = false;
  private readonly aiPagesText = new Map<string, string>();

  async loadAiPageLimit(): Promise<void> {
    // The book creator's AI ("Create with AI" here, and the AI lesson planner — see
    // renderAiPages below) stays desktop-only even though AiTopicService.isAvailable now also
    // covers the web "bring your own key" path (see ai-topic-web-bridge.ts) — that path isn't
    // ready for the book creator yet.
    if (!this.creator.aiTopic.isAvailable || !this.creator.platform.isElectron()) return;
    const { start } = await this.creator.aiTopic.getStartProvider();
    this.aiPageLimit = start?.maxImages ?? 3;
  }

  /** What the pages box shows: the teacher's text, or the page the marker is on. */
  getAiPagesText(element: BookElement): string {
    return this.aiPagesText.get(element.id) ?? this.creator.pageNumberText(this.creator.activePageIndex);
  }

  setAiPagesText(element: BookElement, text: string): void {
    this.aiPagesText.set(element.id, text);
    if (this.aiPagesError?.elementId === element.id) this.aiPagesError = null;
  }

  async createTopicWithAi(element: BookElement): Promise<void> {
    if (!this.creator.book || element.type !== 'game' || this.preparingAiPages || this.aiPageLimit === null) return;
    this.aiPagesError = null;
    this.preparingAiPages = true;
    const result = await this.renderAiPages(this.getAiPagesText(element), this.aiPageLimit).finally(() => {
      this.preparingAiPages = false;
    });
    if (!result.ok) {
      this.aiPagesError = { elementId: element.id, key: result.key, params: result.params };
      return;
    }
    const images = result.images;

    // Same door as "Create topic": the new topic is added to the icon's list. (To add items to a
    // topic the icon already has, its ✏️ opens the topic form, which has ✨ too.)
    this.creator.aiPageHandoff.give(images);
    const navigated = await this.createTopicForGame(element);
    if (!navigated) this.creator.aiPageHandoff.take();
  }

  /**
   * Renders the typed pages ("12-13") of the open page list as photos for the AI. Also used by
   * the AI lesson planner. Only PDF pages can be read. `signal` stops it before the next page.
   */
  async renderAiPages(text: string, maxPages: number, signal?: AbortSignal): Promise<AiPagesResult> {
    const pages: BookPage[] = this.creator.activePages;
    const count = numberedPageCount(pages);
    const parsed = parsePageList(text, count, maxPages);
    if (!parsed.ok) {
      const key = parsed.error === 'invalid' ? 'creatorAiPagesInvalid'
        : parsed.error === 'outOfRange' ? 'creatorAiPagesOutOfRange'
        : 'creatorAiPagesTooMany';
      return { ok: false, key, params: { count, max: maxPages } };
    }

    const workbook = this.creator.activePageSource === 'workbook' ? this.creator.activeWorkbook : null;
    // The typed numbers are the pages' own numbers (the progress map is not counted).
    const indexes = parsed.pages.map(number => pageIndexForNumber(pages, number));
    const sources = parsed.pages.map((number, i) => {
      const page = pages[indexes[i]];
      const url = page.type === 'pdf' ? this.creator.getPagePdfUrl(page, workbook) : '';
      return { number, page, url };
    });
    const blank = sources.find(source => !source.url);
    if (blank) return { ok: false, key: 'creatorAiPagesNotPdf', params: { page: blank.number } };

    const images: Blob[] = [];
    try {
      // One at a time: a full-size page canvas takes several MB.
      for (const source of sources) {
        if (signal?.aborted) break;
        images.push(await PdfPageCanvasComponent.renderToBlob(
          source.url, source.page.pdfPage || 1, this.creator.getPageRotation(source.page)
        ));
      }
    } catch (error) {
      console.error('Could not render book pages for AI', error);
      return { ok: false, key: 'creatorAiPagesFailed', params: {} };
    }
    return { ok: true, pages: parsed.pages, indexes, images };
  }

  addGameMarker(): void {
    this.creator.armMarkerPlacement('game', {
      label: 'Game',
      gameId: 'anagram',
      topicId: null,
      activityMode: 'all',
      allowedActivityIds: []
    }, MARK_SIZE * 1.25, MARK_SIZE * 1.25);
  }

  isGameActivityRestricted(element: BookElement): boolean {
    return element.type === 'game' && element.data['activityMode'] === 'selected';
  }

  setGameActivityRestriction(element: BookElement, restricted: boolean): void {
    if (element.type !== 'game' || restricted === this.isGameActivityRestricted(element)) return;
    this.creator.captureHistory();
    element.data['activityMode'] = restricted ? 'selected' : 'all';
    if (restricted && !this.getAllowedGameActivityIds(element).length) {
      element.data['allowedActivityIds'] = this.creator.games.map((game: { id: string }) => game.id);
    }
  }

  isGameActivityAllowed(element: BookElement, gameId: string): boolean {
    return !this.isGameActivityRestricted(element) || this.getAllowedGameActivityIds(element).includes(gameId);
  }

  canToggleGameActivity(element: BookElement, gameId: string): boolean {
    const allowed = this.getAllowedGameActivityIds(element);
    return !allowed.includes(gameId) || allowed.length > 1;
  }

  toggleGameActivity(element: BookElement, gameId: string): void {
    if (element.type !== 'game' || !this.isGameActivityRestricted(element)) return;
    const validGameIds = new Set(this.creator.games.map((game: { id: string }) => game.id));
    if (!validGameIds.has(gameId)) return;
    const allowed = new Set(this.getAllowedGameActivityIds(element));
    if (allowed.has(gameId)) {
      if (allowed.size <= 1) return;
      allowed.delete(gameId);
    } else {
      allowed.add(gameId);
    }
    this.creator.captureHistory();
    element.data['allowedActivityIds'] = this.creator.games
      .map((game: { id: string }) => game.id)
      .filter((id: string) => allowed.has(id));
  }

  getAllowedGameActivityIds(element: BookElement): string[] {
    const rawIds = Array.isArray(element.data['allowedActivityIds'])
      ? element.data['allowedActivityIds']
      : [];
    return normalizeAllowedActivityIds(rawIds);
  }

  /** Resolves to whether the topic form actually opened. */
  async createTopicForGame(element: BookElement): Promise<boolean> {
    if (!this.creator.book || element.type !== 'game') return false;
    if (!(await this.creator.confirmSaveBeforeLeaving())) return false;
    this.creator.bypassUnsavedGuard = true;
    const navigated = await this.creator.router.navigate(['/topics/new'], {
      queryParams: {
        returnToBookId: this.creator.book.id,
        bookElementId: element.id
      }
    });
    this.creator.bypassUnsavedGuard = !navigated;
    return !!navigated;
  }

  /** The icon's topics, first one first (see book-icon-links). */
  gameTopics(element: BookElement): { topicId: number; topicName: string }[] {
    return iconLinks(element).map(link => ({ topicId: Number(link['topicId']), topicName: String(link['topicName'] || '') }));
  }

  removeGameTopicAt(element: BookElement, index: number): void {
    if (element.type !== 'game') return;
    this.creator.captureHistory();
    removeIconLink(element, index);
    if (!iconLinks(element).length) {
      element.data['activityMode'] = 'all';
      element.data['allowedActivityIds'] = [];
    }
  }

  moveGameTopic(element: BookElement, index: number, delta: number): void {
    if (element.type !== 'game') return;
    this.creator.captureHistory();
    moveIconLink(element, index, delta);
  }

  /** Resolves to whether the topic form actually opened. Edits the first topic unless told which. */
  async editGameTopic(element: BookElement, topicIdValue?: number): Promise<boolean> {
    if (!this.creator.book || element.type !== 'game') return false;
    const topicId = Number(topicIdValue ?? element.data['topicId']);
    if (!Number.isFinite(topicId) || topicId <= 0) {
      return this.createTopicForGame(element);
    }
    if (!(await this.creator.confirmSaveBeforeLeaving())) return false;
    this.creator.bypassUnsavedGuard = true;
    const navigated = await this.creator.router.navigate(['/topics', topicId, 'edit'], {
      queryParams: {
        returnToBookId: this.creator.book.id,
        bookElementId: element.id
      }
    });
    this.creator.bypassUnsavedGuard = !navigated;
    return !!navigated;
  }

  async deleteGameTopic(element: BookElement): Promise<void> {
    if (element.type !== 'game') return;
    const topicId = Number(element.data['topicId']);
    const hasTopic = Number.isFinite(topicId) && topicId > 0;
    const confirmed = await this.creator.confirmationService.confirm(this.creator.languageService.translate(hasTopic
      ? 'creatorConfirmDeleteLinkedTopic'
      : 'creatorConfirmRemoveGameMarkerLink'));
    if (!confirmed) return;

    if (hasTopic) {
      await this.creator.db.deleteTopic(topicId);
    }
    this.creator.captureHistory();
    removeIconLink(element, 0);
    if (!iconLinks(element).length) {
      element.data['activityMode'] = 'all';
      element.data['allowedActivityIds'] = [];
    }
  }

  // Full-page, searchable topic picker (same LeaderboardStateService round trip as the
  // Pop Balloon gift topic), instead of a plain <select> full of every topic in the app -
  // that became unusable once a teacher had more than a handful of topics.
  /** Resolves to whether the topic picker actually opened. */
  async chooseGameTopicFromList(element: BookElement): Promise<boolean> {
    if (!this.creator.book || element.type !== 'game') return false;
    if (!(await this.creator.confirmSaveBeforeLeaving())) return false;
    this.creator.bypassUnsavedGuard = true;
    const returnUrl = this.creator.router.serializeUrl(
      this.creator.router.createUrlTree(['/books', this.creator.book.id, 'edit'], {
        queryParams: { bookElementId: element.id }
      })
    );
    this.creator.leaderboardState.beginTopicSelection(returnUrl, 'book-game-topic');
    const navigated = await this.creator.router.navigate(['/topics']);
    this.creator.bypassUnsavedGuard = !navigated;
    return !!navigated;
  }

  async onGameTopicSelected(element: BookElement, topicIdValue: unknown): Promise<void> {
    if (!this.creator.book || element.type !== 'game') return;
    const topicId = Number(topicIdValue);
    if (!Number.isFinite(topicId) || topicId <= 0) {
      this.clearGameTopicLink(element);
      return;
    }

    this.creator.captureHistory();
    await this.applyTopicToGameElement(element, topicId);
  }

  // Shared by onGameTopicSelected (a live edit, history capture belongs to the caller) and
  // the topic-picker round trip in attachReturnedTopic (a resumed navigation, not a fresh
  // edit - no history entry, matching the topic-form linkedTopicId round trip below).
  private async applyTopicToGameElement(element: BookElement, topicId: number): Promise<boolean> {
    const topic = await this.creator.db.getTopicById(topicId);
    if (!topic) return false;
    const id = topic.id || topicId;
    const known = iconLinks(element).find(link => Number(link['topicId']) === id);
    const snapshotResult = await this.saveGameTopicSnapshot(element, topicId);
    // Added to the icon's list (or refreshed, when the icon already has this topic).
    return upsertIconLink(element, {
      topicId: id,
      topicName: topic.name,
      bookTopicPath: snapshotResult?.relativePath || known?.['bookTopicPath'] || ''
    }) >= 0;
  }

  clearGameTopicLink(element: BookElement): void {
    if (element.type !== 'game') return;
    this.creator.captureHistory();
    setIconLinks(element, []);
    element.data['activityMode'] = 'all';
    element.data['allowedActivityIds'] = [];
  }

  async attachReturnedTopic(): Promise<void> {
    if (!this.creator.book) return;
    const query = this.creator.route.snapshot.queryParamMap;

    // Round trip from the full-page topic picker (chooseGameTopicFromList): bookElementId is
    // always present on return (picked or cancelled, since it rides on the returnUrl itself),
    // so its presence alone marks this as that flow and means the stray query param always
    // gets cleaned up below - the picked topic id rides along separately as
    // pickedTopicId/pickedTopicSource, same as the Pop Balloon gift topic flow.
    const returnedElementId = query.get('bookElementId');
    if (returnedElementId) {
      const topicId = Number(query.get('pickedTopicId'));
      const location = this.findGameElement(returnedElementId);
      const picked = query.get('pickedTopicSource') === 'book-game-topic' && Number.isFinite(topicId) && topicId > 0;
      if (location && picked && await this.applyTopicToGameElement(location.element, topicId)) {
        await this.jumpToGameElement(location);
      } else {
        await this.creator.router.navigate(['/books', this.creator.book.id, 'edit'], { replaceUrl: true });
      }
      return;
    }

    // Also used for a plain "return to where I was" with no topic change (Edit Topic's back
    // button, not Save) - linkedElementId alone, with no linkedTopicId, just jumps.
    const elementId = query.get('linkedElementId');
    if (!elementId) return;

    const location = this.findGameElement(elementId);
    if (!location) return;

    const topicId = Number(query.get('linkedTopicId'));
    if (Number.isFinite(topicId) && topicId > 0) {
      // A new topic joins the icon's list; an edited one is updated where it is.
      upsertIconLink(location.element, {
        topicId,
        topicName: query.get('linkedTopicTitle') || 'Topic',
        // Empty when the book can't keep topic files here: the path it had stays.
        ...(query.get('bookTopicPath') ? { bookTopicPath: query.get('bookTopicPath') } : {})
      });
    }
    await this.jumpToGameElement(location);
  }

  findGameElement(elementId: string, type: BookElement['type'] = 'game'): GameElementLocation | null {
    for (const [index, page] of this.creator.book.pages.entries()) {
      const element = page.elements.find((item: BookElement) => item.id === elementId && item.type === type);
      if (element) return { element, pageSource: 'main', workbookId: null, pageIndex: index };
    }

    for (const workbook of this.creator.book.workbooks ?? []) {
      for (const [index, page] of (workbook.pages ?? []).entries()) {
        const element = page.elements.find((item: BookElement) => item.id === elementId && item.type === type);
        if (element) return { element, pageSource: 'workbook', workbookId: workbook.id, pageIndex: index };
      }
    }

    return null;
  }

  async jumpToGameElement(location: GameElementLocation): Promise<void> {
    this.creator.activePageSource = location.pageSource;
    this.creator.activeWorkbookId = location.workbookId;
    if (location.pageSource === 'main') {
      this.creator.selectedPageIndex = location.pageIndex;
    } else {
      this.creator.selectedWorkbookPageIndex = location.pageIndex;
    }
    this.creator.refreshSelectedPageRender();
    this.creator.selectedElementId = location.element.id;
    await this.creator.save();
    await this.creator.router.navigate(['/books', this.creator.book.id, 'edit'], { replaceUrl: true });
  }

  async saveGameTopicSnapshot(element: BookElement, topicId: number) {
    if (!this.creator.book || !this.creator.bookLibrary.isAvailable) {
      return null;
    }

    const topic = await this.creator.db.getTopicById(topicId);
    const items = await this.creator.db.getItemsSnapshot(topicId);
    if (!topic) {
      return null;
    }

    const snapshot = {
      version: '1.0',
      topic: {
        id: topic.id,
        name: topic.name,
        createdAt: topic.createdAt,
        updatedAt: topic.updatedAt
      },
      items: await Promise.all(items.map(async (item: any) => ({
        text: item.text || '',
        image: item.image ? await this.creator.blobToDataUrl(item.image) : null,
        audio: item.audio ? await this.creator.blobToDataUrl(item.audio) : null,
        order: item.order
      })))
    };

    return this.creator.bookLibrary.saveTopicSnapshot(this.creator.book.id, element.id, snapshot, topic.name);
  }
}

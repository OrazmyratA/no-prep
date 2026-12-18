import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { DbService } from '../core/db';
import { Item, Topic } from '../core/db.model';
import { FabZone, LeaderboardStateService } from '../core/leaderboard-state';
import { LanguageService } from '../core/language';
import { LicenseService } from '../core/license';
import { showAppNotification } from '../core/notification';
import { PlatformFileService } from '../core/platform-file';
import { ConfirmationService } from './confirmation';
import { renderLeaderboardImage } from './leaderboard-share-image';
import { LeaderboardEntry } from './leaderboard.model';
import { Team } from './leaderboard-team.model';
import { TimerPhase } from './leaderboard-timer';
import { LeaderboardWheelComponent } from './leaderboard-wheel';

const ACTIVE_TOPIC_STORAGE_KEY = 'leaderboardActiveTopicId';

@Component({
  selector: 'app-random-picker',
  standalone: false,
  templateUrl: './random-picker.html',
  styleUrls: ['./random-picker.css']
})
export class RandomPickerComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('fabButton') fabButtonRef?: ElementRef<HTMLButtonElement>;
  @ViewChild(LeaderboardWheelComponent) wheelRef?: LeaderboardWheelComponent;

  topics: Topic[] = [];
  private overlayOpenValue = false;
  get overlayOpen(): boolean {
    return this.overlayOpenValue;
  }
  set overlayOpen(open: boolean) {
    this.overlayOpenValue = open;
    if (this.leaderboardState.overlayOpen$.value !== open) this.leaderboardState.overlayOpen$.next(open);
  }
  loadingTopic = false;
  selectedTopicId: number | null = null;
  roster: Item[] = [];
  scores = new Map<number, number>();

  // Populated only while a "today's session" is running (see toggleScoreSession) — each entry's
  // pre-session total, kept around purely to render faded on the row as a reminder of what gets
  // added back when the session ends. Its emptiness IS the "is a session active" signal.
  private baselinePoints = new Map<number, number>();

  showReveal = false;
  revealVisible = false;
  selectedEntry: LeaderboardEntry | null = null;

  rankedUpItemIds: number[] = [];
  hammerHitItemId: number | null = null;

  // Which row's Absent/point-control popover is open, if any — only one at a time. Set by
  // toggleRowControls() (a row's own click), cleared by closeRowControls() (a click elsewhere,
  // via the ranking-list's background click) or on topic load.
  openControlsItemId: number | null = null;

  // Wheel and timer share the same slide-in-from-right drawer, off by default (ranking list
  // expands to use the freed-up width while it's hidden) — mutually exclusive, opening one
  // closes the other (see toggleWheel/toggleTimer).
  showWheel = false;
  showTimer = false;

  // The countdown itself lives here rather than on app-leaderboard-timer (a plain presentational
  // child of the overlay panel, which *ngIf="overlayOpen" destroys whenever the teacher closes the
  // leaderboard window) — RandomPickerComponent is mounted once at the app root (see app.html) and
  // never destroyed, so keeping the interval/sounds here is what lets a countdown survive the
  // teacher closing the overlay or switching away to the wheel. The FAB (rp-fab, always visible
  // regardless of overlayOpen) reflects this state as a live ring + glow — see timerBgIndicatorVisible.
  timerPhase: TimerPhase = 'setup';
  timerHours = 0;
  timerMinutes = 1;
  timerSeconds = 0;
  timerRemainingSeconds = 0;
  timerTotalSeconds = 0;
  timerMuted = false;
  timerPaused = false;
  private timerIntervalId: ReturnType<typeof setInterval> | null = null;
  private timerTickSound: HTMLAudioElement | null = null;
  private timerUrgentSound: HTMLAudioElement | null = null;

  // Teacher-controlled column count for the ranking list, cycled 1/2/3 by the grid.png header
  // button. Forced to 1 while the wheel is open (not enough width for multiple columns).
  gridColumns = 1;

  // True while a long-press drag reorder is in progress — disables the ranking.png commit
  // button so a full score-based re-sort can't land mid-drag.
  dragActive = false;

  // ===== Team mode =====
  // Teams are a session-only grouping (no DB table, reset on topic change or app restart) used
  // purely to tint students by color and drive the wheel — scoring itself is fully unified with
  // individual mode: every student's points are always their own persisted LeaderboardScore row.
  // A wheel "Correct" in team mode credits only the student the wheel actually landed on, same
  // as individual mode — never the rest of their team.
  mode: 'individual' | 'team' = 'individual';
  teams: Team[] = [];
  showTeamSetup = false;

  fabPosition: { left: number; top: number } | null = null;
  dragging = false;

  private readonly fabPositionStorageKey = 'randomPickerFabPosition';
  private readonly fabZoneStorageKey = 'randomPickerFabPosition:presentation';
  private readonly fabFallbackSize = 54;
  private fabResizeObserver?: ResizeObserver;
  private fabWidth = 0;
  private readonly fabDragThreshold = 4;
  private dragPointerId: number | null = null;
  private dragStartClientX = 0;
  private dragStartClientY = 0;
  private dragOriginLeft = 0;
  private dragOriginTop = 0;
  private dragMoved = false;

  private topicsSubscription?: Subscription;
  private topicPickedSubscription?: Subscription;
  private openRequestSubscription?: Subscription;
  private fabZoneSubscription?: Subscription;
  /** A strip the button must stay in (the presentation player's toolbar), or null. */
  private fabZone: FabZone | null = null;
  /** Where the button was before it was moved into a zone, to put it back afterwards. */
  private positionBeforeZone: { left: number; top: number } | null = null;
  private readonly pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private destroyed = false;
  private readonly imageUrls = new Map<number, string>();
  private readonly objectUrls: string[] = [];
  private collectSound: HTMLAudioElement | null = null;
  private hammerSound: HTMLAudioElement | null = null;
  private powerUpSound: HTMLAudioElement | null = null;
  private buzzSound: HTMLAudioElement | null = null;
  private achieveSound: HTMLAudioElement | null = null;

  // Students who already had a wheel turn this round; excluded from spins until everyone
  // has gone once, at which point the pool auto-resets (classic no-repeat picker).
  private usedWheelItemIds = new Set<number>();

  // Random display order for the wheel's wedges, independent of roster/team order — without
  // this, teammates entered consecutively in the roster (or grouped during team setup) would
  // cluster together as adjacent wedges instead of being spread around the wheel. Regenerated
  // whenever the pool is freshly filled (topic load, explicit/auto wheel reset), not on every
  // render, so wedge positions stay put mid-round instead of jumping around on unrelated clicks.
  private wheelOrder: number[] = [];

  // ===== Team-mode wheel turn rotation =====
  // Every wedge stays on the wheel (the spin still looks/feels the same), but in Team mode the
  // winner is restricted to whichever team/group is "up" — so two spins in a row can't both land
  // on the same team purely by chance. Students not yet placed on a team count as their own group
  // (UNASSIGNED_WHEEL_GROUP) so nobody is silently skipped just for lacking a team. Regenerated
  // in lockstep with wheelOrder (see reshuffleWheelOrder) — a fresh shuffled turn order each time
  // the pool is freshly filled, not every render.
  private static readonly UNASSIGNED_WHEEL_GROUP = -1;
  private wheelTeamRotation: number[] = [];
  private wheelTeamPointer = 0;

  // Session-only, like teams — resets on topic reload/app restart. An absent student is fully
  // locked out of scoring and the wheel (enforced in awardPoint/deductPoint/wheelEntries below).
  absentItemIds = new Set<number>();

  // Last few point/absent-changing actions, most-recent last, so the teacher can walk back
  // several accidental taps in a row rather than just the very last one. Each undo() call pops
  // exactly one entry. Cleared on topic switch — undo history belongs to the current class list.
  private readonly maxUndoDepth = 5;
  /** groupItemIds: one Undo for a whole-class or whole-team star (every listed student got scoreDelta). */
  undoStack: Array<{ itemId: number; scoreDelta: number; prevAbsent?: boolean; groupItemIds?: number[] }> = [];

  // Roster ids in teacher-entry order (roster is already `order`-sorted by db.ts), captured once
  // per loadTopic — the list's default/reset state, and what toggleRanking() restores on a second tap.
  private initialOrder: number[] = [];

  // Column buckets are the single source of truth for both order AND column membership. Never
  // auto-recomputed on a score change — only toggleRanking() (the ranking.png button), a manual
  // drag, cycleGridColumns(), or toggleAbsent() touches them, so the teacher controls exactly when
  // and how the list reshuffles. Individual and team mode keep separate buckets since they're
  // different entry pools (team mode tints by team color but scores are still per-student).
  private columnsIndividual: number[][] = [[]];
  private columnsTeam: number[][] = [[]];

  // True only while the current mode's list is actually sorted by score (medals shown). A manual
  // drag or a grid-column change never sets this — only toggleRanking()'s "apply" branch does.
  private rankingAppliedIndividual = false;
  private rankingAppliedTeam = false;

  constructor(
    private dbService: DbService,
    private cdr: ChangeDetectorRef,
    private router: Router,
    private leaderboardState: LeaderboardStateService,
    private confirmationService: ConfirmationService,
    private langService: LanguageService,
    private licenseService: LicenseService,
    private platformFile: PlatformFileService
  ) {}

  async ngOnInit() {
    this.topicsSubscription = this.dbService.topics$.subscribe(topics => {
      this.topics = topics;
      this.cdr.detectChanges();
    });
    this.topicPickedSubscription = this.leaderboardState.topicSelected$.subscribe(result => {
      if (result.source !== 'leaderboard-roster') return;
      void this.onTopicPicked(result.topicId);
    });
    this.openRequestSubscription = this.leaderboardState.openRequest$.subscribe(() => this.openPicker());
    this.fabZoneSubscription = this.leaderboardState.fabZone$.subscribe(zone => this.applyFabZone(zone));

    this.collectSound = new Audio('assets/sound/collect.mp3');
    this.collectSound.load();
    this.hammerSound = new Audio('assets/sound/hammer.mp3');
    this.hammerSound.load();
    this.powerUpSound = new Audio('assets/sound/power-up.mp3');
    this.powerUpSound.load();
    this.buzzSound = new Audio('assets/sound/buzz.mp3');
    this.buzzSound.load();
    this.achieveSound = new Audio('assets/sound/achieve.mp3');
    this.achieveSound.load();
    this.timerTickSound = new Audio('assets/sound/timer.mp3');
    this.timerTickSound.loop = true;
    this.timerTickSound.load();
    this.timerUrgentSound = new Audio('assets/sound/10sec.mp3');
    this.timerUrgentSound.load();

    this.loadFabPosition();

    const cachedTopicId = this.readCachedTopicId();
    if (cachedTopicId != null) {
      await this.loadTopic(cachedTopicId);
    }
  }

  // The button widens into a timer while a countdown runs: it grows towards the middle of the
  // screen (on the right half its right edge stays put), so it never runs off the edge and comes
  // back to exactly the same spot when the timer ends.
  ngAfterViewInit() {
    const fab = this.fabButtonRef?.nativeElement;
    if (!fab || typeof ResizeObserver === 'undefined') return;
    this.fabWidth = fab.offsetWidth;
    this.fabResizeObserver = new ResizeObserver(() => this.onFabResized());
    this.fabResizeObserver.observe(fab);
  }

  private onFabResized() {
    const fab = this.fabButtonRef?.nativeElement;
    if (!fab) return;
    const width = fab.offsetWidth;
    const grown = width - this.fabWidth;
    this.fabWidth = width;
    if (!grown || !this.fabPosition || this.dragging || this.destroyed) return;
    const oldCentre = this.fabPosition.left + (width - grown) / 2;
    const left = oldCentre > window.innerWidth / 2 ? this.fabPosition.left - grown : this.fabPosition.left;
    this.fabPosition = this.clampPosition(left, this.fabPosition.top);
    this.cdr.detectChanges();
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.fabResizeObserver?.disconnect();
    this.topicsSubscription?.unsubscribe();
    this.topicPickedSubscription?.unsubscribe();
    this.openRequestSubscription?.unsubscribe();
    this.fabZoneSubscription?.unsubscribe();
    this.clearPendingTimers();
    this.objectUrls.forEach(url => URL.revokeObjectURL(url));
    [this.collectSound, this.hammerSound, this.powerUpSound, this.buzzSound, this.achieveSound].forEach(s => s?.pause());
    this.stopTimerInterval();
    this.timerTickSound?.pause();
    this.timerUrgentSound?.pause();
  }

  get selectedTopicName(): string {
    return this.topics.find(t => t.id === this.selectedTopicId)?.name ?? '';
  }

  private teamColorFor(itemId: number): string | undefined {
    return this.teams.find(t => t.memberItemIds.includes(itemId))?.color;
  }

  // Keeps each entry's object identity stable across getter calls when nothing about it
  // actually changed, so OnPush row/star components (which compare @Input by reference) can
  // skip re-rendering rows unaffected by a given score/hammer/wheel event instead of every row
  // re-diffing on every detectChanges() in the app. Shared by both modes, keyed by itemId —
  // an item is only ever rendered by one mode's entries at a time, so a single cache is safe.
  private readonly entryCache = new Map<number, LeaderboardEntry>();

  private getCachedEntry(item: Item, color?: string): LeaderboardEntry {
    const points = this.scores.get(item.id!) ?? 0;
    const absent = this.absentItemIds.has(item.id!);
    const baselinePoints = this.baselinePoints.get(item.id!);
    const cached = this.entryCache.get(item.id!);
    if (cached && cached.text === (item.text ?? '') && cached.image === item.image
        && cached.points === points && cached.color === color && cached.absent === absent
        && cached.baselinePoints === baselinePoints) {
      return cached;
    }
    const entry: LeaderboardEntry = { itemId: item.id!, text: item.text ?? '', image: item.image, points, color, absent, baselinePoints };
    this.entryCache.set(item.id!, entry);
    return entry;
  }

  // Every roster entry, current-scored and (in team mode) color-tinted — order doesn't matter
  // here, this is the raw pool that activeColumns/wheelEntries/score-ranking draw from.
  private get allActiveEntries(): LeaderboardEntry[] {
    return this.roster
      .filter(item => item.id != null)
      .map(item => this.getCachedEntry(item, this.mode === 'team' ? this.teamColorFor(item.id!) : undefined));
  }

  get activeEntries(): LeaderboardEntry[] {
    return this.allActiveEntries;
  }

  // True whenever the right-hand drawer (wheel or timer) is taking up width — the ranking list
  // forces itself to a single column at render time without discarding the teacher's stored
  // bucket arrangement, which reappears exactly as left once the drawer closes.
  get drawerOpen(): boolean {
    return this.showWheel || this.showTimer;
  }

  // Drives the FAB's live mini ring + glow — true any time a countdown is running or has just
  // finished, full stop. The FAB sits outside the overlay entirely (see app.html/random-picker.html),
  // so this is the one place that's always on screen to reflect a background timer.
  get timerBgIndicatorVisible(): boolean {
    return this.timerPhase === 'running' || this.timerPhase === 'finished';
  }

  get timerBgUrgent(): boolean {
    return this.timerPhase === 'running' && this.timerRemainingSeconds > 0 && this.timerRemainingSeconds <= 10;
  }

  get timerBgDone(): boolean {
    return this.timerPhase === 'finished';
  }

  // A paused countdown isn't actually advancing — freezes the FAB's pulsing glow instead of
  // letting it keep beating over a number that isn't counting down (see .lb-timer-bg-paused).
  get timerBgPaused(): boolean {
    return this.timerPhase === 'running' && this.timerPaused;
  }

  /** Time left on the floating button, the same way the timer panel shows it (M:SS or H:MM:SS). */
  get fabTimerText(): string {
    const left = this.timerPhase === 'finished' ? 0 : Math.max(0, this.timerRemainingSeconds);
    const h = Math.floor(left / 3600);
    const m = Math.floor((left % 3600) / 60);
    const sec = left % 60;
    if (this.timerHours > 0 || h > 0) return `${h}:${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  }

  get timerBgProgress(): number {
    if (this.timerPhase === 'finished') return 1;
    if (this.timerTotalSeconds <= 0) return 0;
    return this.timerRemainingSeconds / this.timerTotalSeconds;
  }

  // activeColumns / columnLabels both derive from this — a single builder guarantees the two stay
  // aligned 1:1 by index (see the mismatch risk called out below) instead of two separately
  // recomputed pieces of logic drifting apart.
  //
  // Absent students are pulled out of whatever column they're actually sitting in (their normal
  // individual column, or their team's column) into one shared trailing column, regardless of
  // mode — dimmed rows scattered through the middle of a column were distracting and sometimes
  // sat right where a name would otherwise be. Their real column/team membership in
  // columnsIndividual/columnsTeam is untouched; this is purely a display-time filter.
  // Cache keyed by a cheap signature of everything that determines which student sits in which
  // column/position — NOT the entries' own live data (points etc.), which is refreshed in place
  // on every call regardless (see below). Without this, buildDisplayColumns() would hand out
  // brand-new array instances on every single change-detection pass (including the timer's
  // once-a-second tick), and leaderboard-ranking-list.html's [cdkDropListData] is bound directly
  // to those arrays — if that reference gets swapped out from under CDK mid-drag (finger still
  // down when an unrelated tick fires), the drop's moveItemInArray/transferArrayItem mutates an
  // array Angular has already orphaned, so the drag visually completes wherever it was released
  // but the student never actually lands in that column/row. Keeping the same array instances
  // across structurally-unchanged renders closes that race.
  private displayColumnsSignature: string | null = null;
  private displayColumnsResult: {
    columns: LeaderboardEntry[][];
    labels: ({ name: string; color?: string; teamId?: number; isUnassigned?: boolean; isAbsent?: boolean } | null)[];
  } | null = null;

  private buildDisplayColumns(): {
    columns: LeaderboardEntry[][];
    labels: ({ name: string; color?: string; teamId?: number; isUnassigned?: boolean; isAbsent?: boolean } | null)[];
  } {
    const buckets = this.mode === 'team' ? this.columnsTeam : this.columnsIndividual;
    const signature = this.displayColumnsSignatureFor(buckets);
    const byId = new Map(this.allActiveEntries.map(e => [e.itemId, e]));
    if (this.displayColumnsResult && this.displayColumnsSignature === signature) {
      // Structure (who's in which column) hasn't changed, but a student's own data (points,
      // absent flag, baseline) may have — refresh each slot's entry object in place rather than
      // rebuilding the arrays, so the outer column array references CDK is tracking stay put.
      this.refreshDisplayColumnsContent(this.displayColumnsResult.columns, byId);
      return this.displayColumnsResult;
    }
    const result = this.computeDisplayColumns(buckets, byId);
    this.displayColumnsSignature = signature;
    this.displayColumnsResult = result;
    return result;
  }

  private refreshDisplayColumnsContent(columns: LeaderboardEntry[][], byId: Map<number, LeaderboardEntry>) {
    for (const column of columns) {
      for (let i = 0; i < column.length; i++) {
        const fresh = byId.get(column[i].itemId);
        if (fresh && fresh !== column[i]) column[i] = fresh;
      }
    }
  }

  private displayColumnsSignatureFor(buckets: number[][]): string {
    const bucketsKey = buckets.map(col => col.join(',')).join('|');
    const absentKey = Array.from(this.absentItemIds).sort((a, b) => a - b).join(',');
    const teamsKey = this.teams.map(t => `${t.id}:${t.name}:${t.color}`).join(',');
    return `${this.mode}|${bucketsKey}|${absentKey}|${teamsKey}|${this.drawerOpen}|${this.rankingAppliedTeam}`;
  }

  private computeDisplayColumns(buckets: number[][], byId: Map<number, LeaderboardEntry>): {
    columns: LeaderboardEntry[][];
    labels: ({ name: string; color?: string; teamId?: number; isUnassigned?: boolean; isAbsent?: boolean } | null)[];
  } {
    const entryBuckets = buckets.map(col => col.map(id => byId.get(id)).filter((e): e is LeaderboardEntry => !!e));

    // Ranked-flat team view (see applyScoreRanking) isn't grouped by team, so it gets no labels,
    // same as individual mode — matches the drawer-open, single-column case too.
    const showTeamLabels = this.mode === 'team' && !this.rankingAppliedTeam && !this.drawerOpen;
    let teamColumns: LeaderboardEntry[][];
    let unassignedEntries: LeaderboardEntry[];
    let labels: ({ name: string; color?: string; teamId?: number } | null)[];

    if (this.drawerOpen) {
      teamColumns = [entryBuckets.flat()];
      unassignedEntries = [];
      labels = [null];
    } else if (showTeamLabels) {
      // chunkByTeam() appends exactly one trailing bucket when entryBuckets has more entries than
      // teams — students not yet on any team. Pulled into its own scrollable trailing column
      // (same treatment as Absent below) instead of rendering it as a same-width team column,
      // since reassigning it happens in Team Setup, not by scrolling past it in the main list.
      teamColumns = entryBuckets.slice(0, this.teams.length);
      unassignedEntries = entryBuckets.slice(this.teams.length).flat();
      // teamId lets the header know which team a tap should dock a point from (see
      // decrementTeamScores and leaderboard-ranking-list.ts's teamHeaderClick).
      labels = this.teams.map(t => ({ name: t.name, color: t.color, teamId: t.id }));
    } else {
      teamColumns = entryBuckets;
      unassignedEntries = [];
      labels = entryBuckets.map(() => null);
    }

    const present = teamColumns.map(col => col.filter(e => !e.absent));
    const absent = [...teamColumns.flat().filter(e => e.absent), ...unassignedEntries.filter(e => e.absent)];
    const unassignedPresent = unassignedEntries.filter(e => !e.absent);

    const columns = [...present];
    const outLabels: ({ name: string; color?: string; teamId?: number; isUnassigned?: boolean; isAbsent?: boolean } | null)[] = [...labels];
    if (unassignedPresent.length) {
      columns.push(unassignedPresent);
      outLabels.push({ name: '', isUnassigned: true });
    }
    if (absent.length) {
      columns.push(absent);
      outLabels.push({ name: '', isAbsent: true });
    }
    return { columns, labels: outLabels };
  }

  get activeColumns(): LeaderboardEntry[][] {
    return this.buildDisplayColumns().columns;
  }

  // One label per activeColumns entry (team name, "Unassigned", "Absent", or null for an
  // unlabeled column) — null wholesale when nothing in the current view needs a header at all
  // (plain individual mode with nobody absent), matching the original no-headers look.
  get columnLabels(): ({ name: string; color?: string; teamId?: number; isUnassigned?: boolean; isAbsent?: boolean } | null)[] | null {
    const { labels } = this.buildDisplayColumns();
    return labels.some(label => label != null) ? labels : null;
  }

  // Column-major reading order (col0 top-to-bottom, then col1, ...) mapped to a 1-based rank —
  // drives both the row number and, gated by rankingApplied, which three rows show medals.
  //
  // While rankingApplied, activeColumns is already sorted by score descending (applyScoreRanking
  // chunks the sorted list into columns, and column-major traversal over that reproduces the same
  // global order), so students tied on points get the SAME rank instead of being spread across
  // consecutive positions — dense ranking (1, 1, 2, ...), the rank only advancing when the score
  // actually changes. Same algorithm as reveal-game.ts's showWinnerNotification() team ranking.
  // Outside rankingApplied the numbers are just teacher-entered list position, not a real
  // ranking (medals are hidden then anyway), so ties don't apply — every row gets its own number.
  get rankByItemId(): Map<number, number> {
    const map = new Map<number, number>();
    if (!this.rankingApplied) {
      let position = 1;
      for (const column of this.activeColumns) {
        for (const entry of column) map.set(entry.itemId, position++);
      }
      return map;
    }
    let rank = 0;
    let previousPoints: number | null = null;
    for (const column of this.activeColumns) {
      for (const entry of column) {
        if (previousPoints === null || entry.points !== previousPoints) {
          rank++;
          previousPoints = entry.points;
        }
        map.set(entry.itemId, rank);
      }
    }
    return map;
  }

  get rankingApplied(): boolean {
    return this.mode === 'team' ? this.rankingAppliedTeam : this.rankingAppliedIndividual;
  }

  get sessionActive(): boolean {
    return this.baselinePoints.size > 0;
  }

  private chunkIntoColumns(order: number[], columns: number): number[][] {
    if (columns <= 1) return [order];
    const size = Math.ceil(order.length / columns);
    return Array.from({ length: columns }, (_, i) => order.slice(i * size, (i + 1) * size));
  }

  // One column per team (in team order), each keeping its members' relative order from `order` —
  // teammates render adjacent to each other instead of interleaved by individual score. Anyone not
  // on any team (mid-setup, or before teams exist at all) lands in a trailing column so nobody
  // silently disappears from the list.
  private chunkByTeam(order: number[]): number[][] {
    const buckets = this.teams.map(team => order.filter(id => team.memberItemIds.includes(id)));
    const assigned = new Set(this.teams.flatMap(t => t.memberItemIds));
    const unassigned = order.filter(id => !assigned.has(id));
    return unassigned.length ? [...buckets, unassigned] : buckets;
  }

  private flattenColumns(buckets: number[][]): number[] {
    return buckets.flat();
  }

  // The ranking.png button toggles between "score-ranked, medals on" and "teacher-entered order,
  // plain numbers" — it never leaves the list in some third, partially-sorted state.
  toggleRanking() {
    // Ranking acts on the list, which is hidden behind whichever other view (team setup, wheel,
    // timer) currently occupies the same space — so tapping it always brings the list to front.
    this.showTeamSetup = false;
    this.showWheel = false;
    this.showTimer = false;
    this.rankingApplied ? this.revertToInitialOrder() : this.applyScoreRanking();
  }

  private applyScoreRanking() {
    const before = this.flattenColumns(this.mode === 'team' ? this.columnsTeam : this.columnsIndividual);
    const after = [...this.allActiveEntries]
      .sort((a, b) => b.points - a.points || a.text.localeCompare(b.text))
      .map(e => e.itemId);

    // Ranked view is a flat, individual-style split across the whole roster even in team mode —
    // each row keeps its own team color (LeaderboardEntry.color), it just isn't grouped into
    // team columns while ranked. Toggling ranking off (revertToInitialOrder) is what brings the
    // team-grouped columns back.
    const buckets = this.chunkIntoColumns(after, this.gridColumns);
    if (this.mode === 'team') { this.columnsTeam = buckets; this.rankingAppliedTeam = true; }
    else { this.columnsIndividual = buckets; this.rankingAppliedIndividual = true; }

    const movers = this.rankUpMovers(before, after);
    if (movers.length) this.celebrate(movers, after[0]);
    else this.cdr.detectChanges();
  }

  // Reverting is an administrative reset, not a scoring event — no confetti/power-up/flip-sound,
  // just the list snapping back to how the teacher entered it.
  private revertToInitialOrder() {
    if (this.mode === 'team') {
      this.columnsTeam = this.chunkByTeam(this.initialOrder);
      this.rankingAppliedTeam = false;
    } else {
      this.columnsIndividual = this.chunkIntoColumns(this.initialOrder, this.gridColumns);
      this.rankingAppliedIndividual = false;
    }
    this.rankedUpItemIds = [];
    this.cdr.detectChanges();
  }

  // Toggling ON moves the student to the end of their own current column immediately (a direct
  // teacher action) and locks them out of scoring/the wheel (enforced in
  // awardPoint/deductPoint/wheelEntries). Toggling OFF leaves them wherever they ended up — no
  // attempt to restore their old spot. Never touches other columns' membership.
  toggleAbsent(itemId: number) {
    const wasAbsent = this.absentItemIds.has(itemId);
    const nowAbsent = !wasAbsent;
    if (nowAbsent) {
      this.absentItemIds.add(itemId);
      this.columnsIndividual = this.moveToEndOfOwnColumn(this.columnsIndividual, itemId);
      this.columnsTeam = this.moveToEndOfOwnColumn(this.columnsTeam, itemId);
    } else {
      this.absentItemIds.delete(itemId);
    }
    this.pushUndo({ itemId, scoreDelta: 0, prevAbsent: wasAbsent });
    // Flipping the toggle is a complete, deliberate action on its own — close the controls panel
    // right after instead of leaving it sitting open waiting for a second click elsewhere.
    if (this.openControlsItemId === itemId) this.openControlsItemId = null;
    this.cdr.detectChanges();
  }

  private moveToEndOfOwnColumn(buckets: number[][], itemId: number): number[][] {
    return buckets.map(col => col.includes(itemId) ? [...col.filter(id => id !== itemId), itemId] : col);
  }

  // ===== Row popover: Absent toggle + point stepper =====
  // A row's own click toggles just that row's popover; a click anywhere else in the list closes
  // whatever's open (leaderboard-ranking-list.ts's background click, since rows stop their own
  // click from bubbling that far).

  toggleRowControls(itemId: number) {
    this.openControlsItemId = this.openControlsItemId === itemId ? null : itemId;
    this.cdr.detectChanges();
  }

  closeRowControls() {
    if (this.openControlsItemId == null) return;
    this.openControlsItemId = null;
    this.cdr.detectChanges();
  }

  // The stepper's +/- buttons are just alternate triggers for the exact same action as tapping
  // the star or dropping the hammer — same sound, same visual feedback, one shared code path.
  async onStepperIncrement(itemId: number) {
    await this.onStarClick(itemId);
  }

  async onStepperDecrement(itemId: number) {
    await this.onHammerHit(itemId);
  }

  // Direct-entry ("type the exact value") has no ±1 precedent to reuse, so it computes its own
  // delta and applies the same score-changed feedback awardPoint/deductPoint use.
  async onStepperSetPoints(event: { itemId: number; value: number }) {
    if (this.selectedTopicId == null || this.absentItemIds.has(event.itemId)) return;
    const current = this.scores.get(event.itemId) ?? 0;
    const delta = event.value - current;
    if (delta === 0) return;
    const total = await this.dbService.adjustLeaderboardScore(this.selectedTopicId, event.itemId, delta);
    if (this.destroyed) return;
    this.scores.set(event.itemId, total);
    this.pushUndo({ itemId: event.itemId, scoreDelta: delta });
    if (delta > 0) this.finishAward(current, total);
    else this.playSound(this.hammerSound, 0.6);
    this.cdr.detectChanges();
  }

  // Pops and reverts the single most recent point/absent-changing action (star/hammer/stepper/
  // absent toggle all funnel through pushUndo). Callable repeatedly to walk further back through
  // the last few actions, not just the last one.
  async undoLastAction() {
    const entry = this.undoStack.pop();
    if (!entry) return;
    if (entry.groupItemIds && this.selectedTopicId != null) {
      for (const itemId of entry.groupItemIds) {
        const total = await this.dbService.adjustLeaderboardScore(this.selectedTopicId, itemId, -entry.scoreDelta);
        if (this.destroyed) return;
        this.scores.set(itemId, total);
      }
    } else if (entry.scoreDelta !== 0 && this.selectedTopicId != null) {
      const total = await this.dbService.adjustLeaderboardScore(this.selectedTopicId, entry.itemId, -entry.scoreDelta);
      if (this.destroyed) return;
      this.scores.set(entry.itemId, total);
    }
    if (entry.prevAbsent !== undefined) {
      if (entry.prevAbsent) this.absentItemIds.add(entry.itemId);
      else this.absentItemIds.delete(entry.itemId);
    }
    this.cdr.detectChanges();
  }

  private pushUndo(entry: { itemId: number; scoreDelta: number; prevAbsent?: boolean; groupItemIds?: number[] }) {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxUndoDepth) this.undoStack.shift();
  }

  // Wheel spins over whatever hasn't gone yet this round; falls back to the full pool
  // if the "used" set is momentarily empty/stale so the wheel is never left with 0 segments.
  // Absent students are excluded entirely, even from that fallback. Wedge order follows the
  // shuffled wheelOrder (falling back to roster order for any id not yet in it, e.g. a student
  // added mid-session before the next reshuffle), not roster/team order.
  get wheelEntries(): LeaderboardEntry[] {
    const pool = this.activeEntries.filter(e => !e.absent);
    const byId = new Map(pool.map(e => [e.itemId, e]));
    const shuffledPool = this.wheelOrder.map(id => byId.get(id)).filter((e): e is LeaderboardEntry => !!e);
    const shuffledIds = new Set(shuffledPool.map(e => e.itemId));
    const orderedPool = [...shuffledPool, ...pool.filter(e => !shuffledIds.has(e.itemId))];
    const available = orderedPool.filter(e => !this.usedWheelItemIds.has(e.itemId));
    return available.length ? available : orderedPool;
  }

  // Restricts which wedge the wheel is allowed to actually land on, without touching which
  // wedges are shown (leaderboard-wheel.ts's `entries` stays the full wheelEntries list either
  // way) — individual mode, or a team-mode topic with no teams defined yet, returns null (no
  // restriction, spins freely over everyone, same as before this feature existed). In Team mode
  // this walks the shuffled group rotation starting at wheelTeamPointer and returns the first
  // group that still has someone available this round, so a group that's already fully used just
  // gets stepped over instead of blocking the spin.
  get wheelEligibleItemIds(): number[] | null {
    if (this.mode !== 'team' || !this.teams.length || !this.wheelTeamRotation.length) return null;
    const available = new Set(this.wheelEntries.map(e => e.itemId));
    for (let step = 0; step < this.wheelTeamRotation.length; step++) {
      const groupId = this.wheelTeamRotation[(this.wheelTeamPointer + step) % this.wheelTeamRotation.length];
      const eligible = this.wheelGroupMemberIds(groupId).filter(id => available.has(id));
      if (eligible.length) return eligible;
    }
    return null;
  }

  private wheelGroupIdForItem(itemId: number): number {
    const team = this.teams.find(t => t.memberItemIds.includes(itemId));
    return team ? team.id : RandomPickerComponent.UNASSIGNED_WHEEL_GROUP;
  }

  private wheelGroupMemberIds(groupId: number): number[] {
    if (groupId === RandomPickerComponent.UNASSIGNED_WHEEL_GROUP) {
      const assigned = new Set(this.teams.flatMap(t => t.memberItemIds));
      return this.roster.filter(i => i.id != null && !assigned.has(i.id!)).map(i => i.id!);
    }
    return this.teams.find(t => t.id === groupId)?.memberItemIds ?? [];
  }

  // One rotation slot per non-empty team, plus one for anyone not yet on a team — recomputed
  // alongside wheelOrder (see reshuffleWheelOrder) so a fresh shuffled turn order starts whenever
  // the wheel's pool is freshly filled (topic load, team changes, or a round fully using up).
  private computeWheelGroupIds(): number[] {
    const groups = this.teams.filter(t => t.memberItemIds.length > 0).map(t => t.id);
    const assigned = new Set(this.teams.flatMap(t => t.memberItemIds));
    const hasUnassigned = this.roster.some(i => i.id != null && !assigned.has(i.id!));
    return hasUnassigned ? [...groups, RandomPickerComponent.UNASSIGNED_WHEEL_GROUP] : groups;
  }

  private shuffle<T>(items: T[]): T[] {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  // ===== Overlay open/close =====

  openPicker() {
    this.overlayOpen = true;
    this.cdr.detectChanges();
  }

  closeOverlay(event?: MouseEvent) {
    event?.stopPropagation();
    // Closing the modal only hides it — a pending wheel result (showReveal/selectedEntry) is
    // left untouched, so reopening picks up right where they left off instead of forcing a
    // re-spin. It only gets cleared by resolving Correct/Oops or by loading a different topic.
    this.overlayOpen = false;
    this.cdr.detectChanges();
  }

  /**
   * Speaking Check is not finished (docs/speaking-check.md, steps 3–6): its Exam button stays
   * hidden until it is. Set to true to show it.
   */
  readonly speakingCheckReady = false;

  /** The Exam button: this class's speaking test, marked in the Speaking Check window. */
  openSpeakingCheck(): void {
    if (this.selectedTopicId == null) return;
    const classId = this.selectedTopicId;
    this.closeOverlay();
    void this.router.navigate(['/speaking-check'], { queryParams: { classId } });
  }

  @HostListener('window:keydown.escape')
  onEscape() {
    if (this.overlayOpen) this.closeOverlay();
  }

  // A student row stops its own click before it reaches here, so anything arriving at the panel
  // is a click outside every row — header, gaps, empty space — and dismisses an open controls panel.
  onPanelClick(event: MouseEvent) {
    event.stopPropagation();
    this.closeRowControls();
  }

  // ===== Class list selection round-trip =====

  chooseList() {
    this.leaderboardState.beginTopicSelection(this.router.url, 'leaderboard-roster');
    this.overlayOpen = false;
    this.cdr.detectChanges();
    this.router.navigate(['/topics']);
  }

  // Leaves the leaderboard to edit the CURRENT topic's roster (add a latecoming student), then
  // returns straight back here with the refreshed roster via the same round-trip chooseList()
  // uses. The license check happens before beginTopicSelection() so a bounce never leaves
  // isSelecting dangling.
  addStudent() {
    if (!this.licenseService.fullAccess) {
      this.licenseService.requestReopen();
      return;
    }
    if (this.selectedTopicId == null) return;
    this.leaderboardState.beginTopicSelection(this.router.url, 'leaderboard-roster');
    this.overlayOpen = false;
    this.cdr.detectChanges();
    this.router.navigate(['/topics', this.selectedTopicId, 'edit']);
  }

  private async onTopicPicked(topicId: number) {
    await this.loadTopic(topicId);
    this.overlayOpen = true;
    this.cdr.detectChanges();
  }

  private async loadTopic(topicId: number) {
    this.loadingTopic = true;
    this.cdr.detectChanges();
    const [items, scoreRows, savedTeams] = await Promise.all([
      this.dbService.getItemsSnapshot(topicId),
      this.dbService.getLeaderboardScores(topicId),
      this.dbService.getLeaderboardTeams(topicId)
    ]);
    if (this.destroyed) return;

    this.roster = items;
    this.scores = new Map(scoreRows.map(row => [row.itemId, row.points]));
    // Restores a session in progress across an app close/reload — the baseline lives on the DB
    // row itself (see db.ts's startScoreSession/endScoreSession), not just in memory.
    this.baselinePoints = new Map(
      scoreRows.filter(row => row.baselinePoints != null).map(row => [row.itemId, row.baselinePoints!])
    );
    this.usedWheelItemIds = new Set();
    // A pending wheel result belongs to the old roster — a new class list invalidates it.
    this.showReveal = false;
    this.revealVisible = false;
    this.selectedEntry = null;
    // Restores this class list's own saved teams (see db.ts's LeaderboardTeamSetup) — a genuinely
    // different class list naturally gets [] here since it never had any saved, same as before.
    // Must happen before reshuffleWheelOrder()/chunkByTeam() below, which both read this.teams.
    this.teams = savedTeams?.teams ?? [];
    this.reshuffleWheelOrder();
    this.absentItemIds = new Set();
    this.undoStack = [];
    this.entryCache.clear();
    this.displayColumnsSignature = null;
    this.displayColumnsResult = null;
    // items is already `order`-sorted by db.ts — this is exactly the teacher's entry order, and
    // the list's default render state (plain numbers, no medals) until toggleRanking() is tapped.
    this.initialOrder = items.filter(i => i.id != null).map(i => i.id!);
    this.columnsIndividual = [[...this.initialOrder]];
    this.columnsTeam = this.chunkByTeam(this.initialOrder);
    this.rankingAppliedIndividual = false;
    this.rankingAppliedTeam = false;
    this.mode = savedTeams?.mode ?? 'individual';
    this.showTeamSetup = false;
    this.showWheel = false;
    this.showTimer = false;
    // A background countdown belongs to the class list it was started for — a new list stops it
    // outright.
    this.resetTimer();
    this.gridColumns = 1;
    this.openControlsItemId = null;
    this.selectedTopicId = topicId;
    this.loadingTopic = false;
    this.saveCachedTopicId(topicId);
    this.cdr.detectChanges();
  }

  toggleWheel() {
    // Wheel/timer act on the same drawer, which team setup currently occupies if it's open —
    // tapping the wheel is a clear "leave team setup" signal, same as tapping the ranking list.
    this.showTeamSetup = false;
    this.showWheel = !this.showWheel;
    if (this.showWheel) this.showTimer = false;
    this.cdr.detectChanges();
  }

  // Timer lives in the same drawer as the wheel (see drawerOpen) — opening one closes the
  // other. Closing it (either via this button, switching to the wheel, or closing the whole
  // overlay) only hides/destroys the *view* — the countdown itself is owned by this component
  // (see timerPhase and friends above), not by app-leaderboard-timer, so it keeps running
  // regardless.
  toggleTimer() {
    this.showTeamSetup = false;
    this.showTimer = !this.showTimer;
    if (this.showTimer) this.showWheel = false;
    this.cdr.detectChanges();
  }

  setTimerHours(value: string) {
    this.timerHours = Math.max(0, Math.min(23, Math.floor(Number(value)) || 0));
    this.cdr.detectChanges();
  }

  setTimerMinutes(value: string) {
    this.timerMinutes = Math.max(0, Math.min(99, Math.floor(Number(value)) || 0));
    this.cdr.detectChanges();
  }

  setTimerSeconds(value: string) {
    this.timerSeconds = Math.max(0, Math.min(59, Math.floor(Number(value)) || 0));
    this.cdr.detectChanges();
  }

  startTimer() {
    if (this.timerHours * 3600 + this.timerMinutes * 60 + this.timerSeconds <= 0) return;
    this.timerTotalSeconds = this.timerHours * 3600 + this.timerMinutes * 60 + this.timerSeconds;
    this.timerRemainingSeconds = this.timerTotalSeconds;
    this.timerPhase = 'running';
    this.timerPaused = false;
    this.beginTicking();
    this.cdr.detectChanges();
  }

  // Cancels a running (or paused) countdown back to the entry screen with sounds/interval fully
  // stopped (finishing naturally instead goes through finishTimer()'s own brief auto-revert).
  resetTimer() {
    this.stopTimerInterval();
    this.timerTickSound?.pause();
    this.timerUrgentSound?.pause();
    this.timerPhase = 'setup';
    this.timerPaused = false;
    this.cdr.detectChanges();
  }

  togglePauseTimer() {
    if (this.timerPhase !== 'running') return;
    this.timerPaused = !this.timerPaused;
    if (this.timerPaused) {
      this.stopTimerInterval();
      this.timerTickSound?.pause();
      this.timerUrgentSound?.pause();
    } else {
      this.beginTicking();
    }
    this.cdr.detectChanges();
  }

  toggleTimerMute() {
    this.timerMuted = !this.timerMuted;
    if (this.timerMuted) {
      this.timerTickSound?.pause();
      this.timerUrgentSound?.pause();
    } else if (this.timerPhase === 'running' && !this.timerPaused) {
      // Resume whichever cue fits the time actually left, rather than always the ticking sound.
      if (this.timerRemainingSeconds <= 10) this.playTimerSound(this.timerUrgentSound);
      else this.playTimerSound(this.timerTickSound);
    }
    this.cdr.detectChanges();
  }

  // Shared by startTimer() and resuming from a pause — both just want the interval running again
  // and whichever sound cue fits the time actually left.
  private beginTicking() {
    this.timerIntervalId = setInterval(() => this.tickTimer(), 1000);
    if (this.timerRemainingSeconds <= 10) this.playTimerSound(this.timerUrgentSound);
    else this.playTimerSound(this.timerTickSound);
  }

  private playTimerSound(sound: HTMLAudioElement | null) {
    if (this.timerMuted) return;
    this.playSound(sound);
  }

  private tickTimer() {
    this.timerRemainingSeconds--;
    if (this.timerRemainingSeconds === 10) {
      this.timerTickSound?.pause();
      this.playTimerSound(this.timerUrgentSound);
    }
    if (this.timerRemainingSeconds <= 0) {
      this.finishTimer();
      return;
    }
    this.cdr.detectChanges();
  }

  private finishTimer() {
    this.stopTimerInterval();
    this.timerPhase = 'finished';
    this.cdr.detectChanges();
    // Briefly pulses the ring/FAB green (see .lb-timer-done / timerBgDone) then drops straight
    // back to the setup screen on its own — no icon/status text/button needed, and no click
    // required before the teacher can queue the next timer.
    this.setGameTimeout(() => {
      this.timerPhase = 'setup';
      this.cdr.detectChanges();
    }, 1600);
  }

  private stopTimerInterval() {
    if (this.timerIntervalId != null) {
      clearInterval(this.timerIntervalId);
      this.timerIntervalId = null;
    }
  }

  // Changing the column count necessarily changes the number of buckets, so it re-splits the
  // current flattened reading order evenly across the new count. Doesn't touch rankingApplied —
  // this is a layout action, not a re-ranking or a manual-arrangement action. Also brings the list
  // to front (closing team setup/wheel/timer) so the new layout is actually visible right away.
  // Team mode ignores this entirely — its columns are always one-per-team (see chunkByTeam), not a
  // manual count (the header button is hidden in team mode too, see random-picker.html).
  cycleGridColumns() {
    if (this.mode === 'team') return;
    this.showTeamSetup = false;
    this.showWheel = false;
    this.showTimer = false;
    this.gridColumns = this.gridColumns >= 3 ? 1 : this.gridColumns + 1;
    this.columnsIndividual = this.chunkIntoColumns(this.flattenColumns(this.columnsIndividual), this.gridColumns);
    this.cdr.detectChanges();
  }

  // Long-press drag reorder — within a column only in team mode (cross-column dragging is locked
  // there, see lockColumnMembership on the ranking-list, since a column IS a team and reassigning
  // teams belongs in Team Setup, not a drag). Individual mode still allows free cross-column
  // moves. A manual reorder turns rankingApplied off for the current mode either way — the list
  // is no longer "sorted by score," so medals revert to plain numbers, matching toggleRanking().
  onColumnsChange(newBuckets: number[][]) {
    if (this.mode === 'team') { this.columnsTeam = newBuckets; this.rankingAppliedTeam = false; }
    else { this.columnsIndividual = newBuckets; this.rankingAppliedIndividual = false; }
    this.cdr.detectChanges();
  }

  onDragActiveChange(active: boolean) {
    this.dragActive = active;
    this.cdr.detectChanges();
  }

  // ===== Team mode: setup round trip =====

  setMode(next: 'individual' | 'team') {
    if (this.showReveal) return;
    // Clicking Individual while the team setup screen is open backs out of it exactly like
    // its own Cancel button, instead of silently flipping `mode` under a screen that's still showing.
    if (this.showTeamSetup && next === 'individual') {
      this.showTeamSetup = false;
    }
    this.rankedUpItemIds = [];
    this.hammerHitItemId = null;
    if (next === 'team' && this.teams.length === 0) {
      this.showTeamSetup = true;
    }
    this.mode = next;
    this.persistTeamSetup();
    this.cdr.detectChanges();
  }

  // Saves this class list's teams + which mode the teacher was on, so leaving the leaderboard
  // (e.g. Add student bouncing out to the topic editor) and coming back restores it instead of
  // making them divide students into teams again — see db.ts's LeaderboardTeamSetup.
  private persistTeamSetup() {
    if (this.selectedTopicId != null) void this.dbService.saveLeaderboardTeams(this.selectedTopicId, this.teams, this.mode);
  }

  openTeamSetup() {
    if (this.showReveal) return;
    this.showTeamSetup = true;
    this.cdr.detectChanges();
  }

  onTeamsSetupDone(teams: Team[]) {
    this.teams = teams;
    // Re-groups columnsTeam's existing flattened reading order (teacher order, or score order if
    // rankingAppliedTeam was on) under the new team membership — preserves order, not just membership.
    this.columnsTeam = this.chunkByTeam(this.flattenColumns(this.columnsTeam));
    this.showTeamSetup = false;
    this.mode = 'team';
    this.persistTeamSetup();
    // Team composition just changed — the wheel's spread-out-by-team order was computed against
    // the old teams (or no teams at all) and no longer reflects who's actually on which side.
    this.reshuffleWheelOrder();
    this.cdr.detectChanges();
  }

  onTeamsSetupCancelled() {
    this.showTeamSetup = false;
    if (!this.teams.length) this.mode = 'individual';
    this.cdr.detectChanges();
  }

  // ===== Reset scores =====

  async resetScores() {
    if (this.selectedTopicId == null) return;
    const confirmed = await this.confirmationService.confirm(this.langService.translate('leaderboardResetConfirm'));
    if (!confirmed) return;
    await this.dbService.resetLeaderboardScores(this.selectedTopicId);
    if (this.destroyed) return;
    this.scores = new Map();
    this.baselinePoints = new Map();
    // Fresh scores start a fresh round: everyone back on the wheel, in a new order.
    this.refillWheel();
  }

  // Docks a point from a whole group in one tap — tapping the class name (the title next to the
  // ranking button) docks everyone, tapping a team's header in Team mode docks just that team
  // (see leaderboard-ranking-list.ts's teamHeaderClick). Confirmed and NOT routed through
  // pushUndo/undoStack, same treatment as resetScores() above: a class of 30 would blow past
  // maxUndoDepth instantly and still take 30 separate taps of Undo to walk back, so this is a
  // deliberate, confirmed action instead, like Reset scores.
  async decrementAllScores() {
    if (this.selectedTopicId == null) return;
    const confirmed = await this.confirmationService.confirm(this.langService.translate('leaderboardDecrementAllConfirm'));
    if (!confirmed) return;
    const itemIds = this.roster.filter(i => i.id != null && !this.absentItemIds.has(i.id!)).map(i => i.id!);
    await this.bulkDecrement(itemIds);
  }

  async decrementTeamScores(teamId: number) {
    if (this.selectedTopicId == null) return;
    const team = this.teams.find(t => t.id === teamId);
    if (!team) return;
    const confirmed = await this.confirmationService.confirm(this.langService.translate('leaderboardDecrementTeamConfirm'));
    if (!confirmed) return;
    const itemIds = team.memberItemIds.filter(id => !this.absentItemIds.has(id));
    await this.bulkDecrement(itemIds);
  }

  private async bulkDecrement(itemIds: number[]) {
    if (this.selectedTopicId == null || !itemIds.length) return;
    for (const itemId of itemIds) {
      const total = await this.dbService.adjustLeaderboardScore(this.selectedTopicId, itemId, -1);
      if (this.destroyed) return;
      this.scores.set(itemId, total);
    }
    this.playSound(this.hammerSound, 0.6);
    this.cdr.detectChanges();
  }

  // ===== Today's session =====
  // Lets a teacher separate "today's collected points" from the running total without losing
  // it: starting stashes each student's current total (baselinePoints, persisted on the DB row —
  // see db.ts) and zeroes their visible score; ending adds the session's points back onto that
  // stash and clears it. A toggle, same shape as toggleRanking() — one button, two states.
  sharingResults = false;

  // Renders the whole class as one ranked list (absent students at the bottom) and hands it to
  // PlatformFileService, which downloads it in a browser/Electron, saves to Downloads on Android,
  // and opens the share sheet on other native platforms.
  async shareResults() {
    if (this.sharingResults || !this.roster.length) return;
    this.sharingResults = true;
    this.cdr.detectChanges();
    try {
      const blob = await renderLeaderboardImage(this.allActiveEntries, this.selectedTopicName, {
        title: this.langService.translate('leaderboardShareTitle'),
        absent: this.langService.translate('leaderboardAbsent'),
        attendance: this.langService.translate('leaderboardShareAttendance')
      });
      const date = new Date().toISOString().slice(0, 10);
      const name = `${this.selectedTopicName || 'class'}-results-${date}.png`;
      await this.platformFile.saveBlobToDownloads(blob, name);
      showAppNotification(this.langService.translate('leaderboardShareDone'), 'success');
    } catch (error) {
      console.error('Failed to share leaderboard results', error);
      showAppNotification(this.langService.translate('leaderboardShareFailed'), 'error');
    } finally {
      this.sharingResults = false;
      if (!this.destroyed) this.cdr.detectChanges();
    }
  }

  async toggleScoreSession() {
    if (this.selectedTopicId == null) return;
    if (this.sessionActive) {
      await this.dbService.endScoreSession(this.selectedTopicId);
    } else {
      const confirmed = await this.confirmationService.confirm(this.langService.translate('leaderboardSessionStartConfirm'));
      if (!confirmed) return;
      await this.dbService.startScoreSession(this.selectedTopicId);
    }
    if (this.destroyed || this.selectedTopicId == null) return;
    const scoreRows = await this.dbService.getLeaderboardScores(this.selectedTopicId);
    this.scores = new Map(scoreRows.map(row => [row.itemId, row.points]));
    this.baselinePoints = new Map(
      scoreRows.filter(row => row.baselinePoints != null).map(row => [row.itemId, row.baselinePoints!])
    );
    this.cdr.detectChanges();
  }

  // ===== Scoring =====
  // Every student's score is always their own persisted LeaderboardScore row, in both modes —
  // a wheel "Correct" and a manual star/hammer click always affect just the one student, team
  // mode included. Reordering never happens here — only toggleRanking() (the ranking.png button) does.

  async onStarClick(itemId: number) {
    await this.awardPoint(itemId);
  }

  private async awardPoint(itemId: number) {
    if (this.selectedTopicId == null || this.absentItemIds.has(itemId)) return;
    const beforePoints = this.scores.get(itemId) ?? 0;
    const total = await this.dbService.adjustLeaderboardScore(this.selectedTopicId, itemId, 1);
    if (this.destroyed) return;
    this.scores.set(itemId, total);
    this.pushUndo({ itemId, scoreDelta: 1 });
    this.finishAward(beforePoints, total);
  }

  // The star dropped on the class name (everyone present) or on a team header (that team's
  // present students). No question asked: giving is harmless, and one Undo takes it all back.
  async awardAllPoints() {
    const itemIds = this.roster.filter(i => i.id != null && !this.absentItemIds.has(i.id!)).map(i => i.id!);
    await this.awardGroupPoints(itemIds);
  }

  async awardTeamPoints(teamId: number) {
    const team = this.teams.find(t => t.id === teamId);
    if (!team) return;
    await this.awardGroupPoints(team.memberItemIds.filter(id => !this.absentItemIds.has(id)));
  }

  private async awardGroupPoints(itemIds: number[]) {
    if (this.selectedTopicId == null || !itemIds.length) return;
    let filledStar = false;
    for (const itemId of itemIds) {
      const before = this.scores.get(itemId) ?? 0;
      const total = await this.dbService.adjustLeaderboardScore(this.selectedTopicId, itemId, 1);
      if (this.destroyed) return;
      this.scores.set(itemId, total);
      if (before < 6 && total >= 6) filledStar = true;
    }
    this.pushUndo({ itemId: itemIds[0], scoreDelta: 1, groupItemIds: itemIds });
    this.playSound(filledStar ? this.achieveSound : this.collectSound);
    this.cdr.detectChanges();
  }

  private finishAward(beforePoints: number, total: number) {
    const justFilledStar = beforePoints < 6 && total >= 6;
    this.playSound(justFilledStar ? this.achieveSound : this.collectSound);
    this.cdr.detectChanges();
  }

  async onHammerHit(itemId: number) {
    await this.deductPoint(itemId);
  }

  private async deductPoint(itemId: number) {
    if (this.selectedTopicId == null || this.absentItemIds.has(itemId)) return;
    const total = await this.dbService.adjustLeaderboardScore(this.selectedTopicId, itemId, -1);
    if (this.destroyed) return;
    this.scores.set(itemId, total);
    this.pushUndo({ itemId, scoreDelta: -1 });
    this.finishHammerHit(itemId);
  }

  private finishHammerHit(id: number) {
    this.playSound(this.hammerSound);
    this.hammerHitItemId = id;
    this.cdr.detectChanges();

    // A hit is strictly a decrease — it never legitimately ranks anyone up, and the row never
    // reorders from it anyway (only toggleRanking() reorders). Just clear the hit-bounce state
    // once the star widget's score-decrease crossfade has had time to play.
    this.setGameTimeout(() => {
      this.hammerHitItemId = null;
      this.cdr.detectChanges();
    }, 600);
  }

  private rankUpMovers(before: number[], after: number[]): number[] {
    return after
      .map((id, newIndex) => ({ id, newIndex, oldIndex: before.indexOf(id) }))
      .filter(entry => entry.oldIndex !== -1 && entry.newIndex < entry.oldIndex)
      .map(entry => entry.id);
  }

  private celebrate(movers: number[], topItemId: number | undefined) {
    // power-up.mp3 is reserved for taking over 1st place, not every rank-up — otherwise it
    // fires constantly in a lively class and loses its impact. Confetti/flip still play for
    // any rank-up (handled in leaderboard-ranking-list.ts via rankedUpItemIds).
    if (topItemId != null && movers.includes(topItemId)) {
      this.playSound(this.powerUpSound);
    }
    this.rankedUpItemIds = movers;
    this.cdr.detectChanges();
    this.setGameTimeout(() => {
      this.rankedUpItemIds = [];
      this.cdr.detectChanges();
    }, 1200);
  }

  // ===== Wheel =====

  onWheelLanded(entry: LeaderboardEntry) {
    this.selectedEntry = entry;
    this.cdr.detectChanges();
    this.setGameTimeout(() => {
      this.showReveal = true;
      this.cdr.detectChanges();
      this.setGameTimeout(() => {
        this.revealVisible = true;
        this.cdr.detectChanges();
      }, 20);
    }, 400);
  }

  async confirmCorrect() {
    if (!this.selectedEntry) return;
    const itemId = this.selectedEntry.itemId;
    this.markWheelUsed(itemId);
    this.hideReveal(() => {
      void this.awardPoint(itemId);
    });
  }

  confirmOops() {
    if (this.selectedEntry) this.markWheelUsed(this.selectedEntry.itemId);
    this.playSound(this.buzzSound, 0.5);
    this.hideReveal();
  }

  private markWheelUsed(id: number) {
    this.usedWheelItemIds.add(id);
    // Whoever's turn just finished, the NEXT spin should prefer a different group — advance past
    // wherever that student's group sits in the rotation, regardless of whether this spin used
    // the group wheelTeamPointer was already on or one it skipped ahead to (see
    // wheelEligibleItemIds). A correct vs. "oops" answer doesn't matter here — a turn was taken.
    if (this.mode === 'team' && this.wheelTeamRotation.length) {
      const groupId = this.wheelGroupIdForItem(id);
      const idx = this.wheelTeamRotation.indexOf(groupId);
      if (idx !== -1) this.wheelTeamPointer = (idx + 1) % this.wheelTeamRotation.length;
    }
    // Absent students never get a turn, so the round ends without waiting for them.
    const everyoneWent = this.roster.every(
      i => i.id == null || this.absentItemIds.has(i.id) || this.usedWheelItemIds.has(i.id)
    );
    if (everyoneWent) {
      this.usedWheelItemIds.clear();
      this.reshuffleWheelOrder();
    }
  }

  // Manually brings everyone back onto the wheel — e.g. after switching mode leaves a few
  // students still marked "used" from the other mode's round, and the teacher wants a full
  // pool again without waiting for it to exhaust and auto-reset.
  resetWheelPool() {
    // The wheel is already on its way to a student — let that turn finish first.
    if (this.wheelRef?.spinning || this.wheelRef?.shuffling) return;
    this.refillWheel();
  }

  private refillWheel() {
    this.usedWheelItemIds.clear();
    this.reshuffleWheelOrder();
    this.cdr.detectChanges();
    this.wheelRef?.playShuffle();
    this.cdr.detectChanges();
  }

  private reshuffleWheelOrder() {
    // In a small class a shuffle can come out in the old order, which looks like nothing happened.
    const previous = this.wheelOrder.join();
    for (let attempt = 0; attempt < 10; attempt++) {
      this.wheelOrder = this.computeInterleavedWheelOrder();
      if (this.wheelOrder.join() !== previous) break;
    }
    this.wheelTeamRotation = this.shuffle(this.computeWheelGroupIds());
    this.wheelTeamPointer = 0;
  }

  // Round-robins through each team (plus one bucket for anyone not on a team) instead of a flat
  // shuffle, so consecutive wedges are as likely as possible to belong to opposing teams — a
  // plain shuffle can still land two teammates side by side purely by chance, especially with few
  // teams. Individual mode / no-teams topics have exactly one group, which reduces to a full
  // shuffle, same as before. Some same-team adjacency is unavoidable once every other group is
  // exhausted (e.g. one team outnumbers the rest combined) — the round-robin just minimizes it.
  private computeInterleavedWheelOrder(): number[] {
    const rosterIds = this.roster.filter(i => i.id != null).map(i => i.id!);
    if (!this.teams.length) return this.shuffle(rosterIds);

    const rosterIdSet = new Set(rosterIds);
    const assigned = new Set<number>();
    const groups: number[][] = [];
    for (const team of this.teams) {
      const members = team.memberItemIds.filter(id => rosterIdSet.has(id));
      members.forEach(id => assigned.add(id));
      if (members.length) groups.push(this.shuffle(members));
    }
    const unassigned = rosterIds.filter(id => !assigned.has(id));
    if (unassigned.length) groups.push(this.shuffle(unassigned));

    const shuffledGroups = this.shuffle(groups);
    const result: number[] = [];
    for (let round = 0; result.length < rosterIds.length; round++) {
      for (const group of shuffledGroups) {
        if (round < group.length) result.push(group[round]);
      }
    }
    return result;
  }

  private hideReveal(after?: () => void) {
    this.revealVisible = false;
    this.setGameTimeout(() => {
      this.showReveal = false;
      this.selectedEntry = null;
      this.cdr.detectChanges();
      after?.();
    }, 250);
  }

  // ===== FAB drag (unchanged) =====

  @HostListener('window:resize')
  onWindowResize() {
    if (this.fabPosition) {
      this.fabPosition = this.clampPosition(this.fabPosition.left, this.fabPosition.top);
    }
  }

  onFabPointerDown(event: PointerEvent) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const fab = event.currentTarget as HTMLElement;
    const rect = fab.getBoundingClientRect();
    this.dragPointerId = event.pointerId;
    this.dragStartClientX = event.clientX;
    this.dragStartClientY = event.clientY;
    this.dragOriginLeft = rect.left;
    this.dragOriginTop = rect.top;
    this.dragMoved = false;
    fab.setPointerCapture(event.pointerId);
  }

  onFabPointerMove(event: PointerEvent) {
    if (this.dragPointerId !== event.pointerId) return;
    const dx = event.clientX - this.dragStartClientX;
    const dy = event.clientY - this.dragStartClientY;
    if (!this.dragMoved && Math.hypot(dx, dy) < this.fabDragThreshold) return;
    this.dragMoved = true;
    this.dragging = true;
    this.fabPosition = this.clampPosition(this.dragOriginLeft + dx, this.dragOriginTop + dy);
    this.cdr.detectChanges();
  }

  /**
   * Keeps the button inside a zone (or lets it go again). In a zone it remembers its own spot,
   * separately from the teacher's usual one, and goes back to the usual one afterwards.
   */
  private applyFabZone(zone: FabZone | null) {
    const entering = !!zone && !this.fabZone;
    const leaving = !zone && !!this.fabZone;
    if (entering) this.positionBeforeZone = this.fabPosition;
    this.fabZone = zone;
    if (zone) {
      const saved = entering ? this.loadZonePosition() : this.fabPosition;
      // First time: the right end of the strip.
      this.fabPosition = this.clampPosition(saved?.left ?? zone.left + zone.width, zone.top);
    } else if (leaving) {
      this.fabPosition = this.positionBeforeZone;
      this.positionBeforeZone = null;
    }
    this.cdr.detectChanges();
  }

  private loadZonePosition(): { left: number; top: number } | null {
    try {
      const parsed = JSON.parse(localStorage.getItem(this.fabZoneStorageKey) || 'null');
      return typeof parsed?.left === 'number' ? { left: parsed.left, top: 0 } : null;
    } catch {
      return null;
    }
  }

  onFabPointerUp(event: PointerEvent) {
    if (this.dragPointerId !== event.pointerId) return;
    const fab = event.currentTarget as HTMLElement;
    if (fab.hasPointerCapture(event.pointerId)) fab.releasePointerCapture(event.pointerId);
    this.dragPointerId = null;
    this.dragging = false;
    if (this.dragMoved && this.fabPosition) {
      if (this.fabZone) {
        try { localStorage.setItem(this.fabZoneStorageKey, JSON.stringify(this.fabPosition)); } catch { /* this session only */ }
      } else {
        this.saveFabPosition(this.fabPosition);
      }
    }
    this.cdr.detectChanges();
  }

  onFabPointerCancel(event: PointerEvent) {
    if (this.dragPointerId !== event.pointerId) return;
    this.dragPointerId = null;
    this.dragging = false;
    this.cdr.detectChanges();
  }

  onFabClick() {
    if (this.dragMoved) {
      this.dragMoved = false;
      return;
    }
    this.openPicker();
  }

  private loadFabPosition() {
    try {
      const raw = localStorage.getItem(this.fabPositionStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed?.left === 'number' && typeof parsed?.top === 'number') {
        this.fabPosition = this.clampPosition(parsed.left, parsed.top);
      }
    } catch {
      // Ignore corrupt or unavailable storage; fall back to the default edge position.
    }
  }

  private saveFabPosition(position: { left: number; top: number }) {
    try {
      localStorage.setItem(this.fabPositionStorageKey, JSON.stringify(position));
    } catch {
      // Storage may be unavailable (e.g. private browsing); dragging still works for this session.
    }
  }

  private clampPosition(left: number, top: number): { left: number; top: number } {
    const fab = this.fabButtonRef?.nativeElement;
    const width = fab?.offsetWidth || this.fabFallbackSize;
    const height = fab?.offsetHeight || this.fabFallbackSize;
    const zone = this.fabZone;
    if (zone) {
      // Slides along the strip only, centred on it: it never reaches the slideshow below.
      const maxLeft = Math.max(zone.left, zone.left + zone.width - width);
      return {
        left: Math.min(Math.max(left, zone.left), maxLeft),
        top: zone.top + (zone.height - height) / 2
      };
    }
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const maxTop = Math.max(margin, window.innerHeight - height - margin);
    return {
      left: Math.min(Math.max(left, margin), maxLeft),
      top: Math.min(Math.max(top, margin), maxTop)
    };
  }

  // ===== Helpers =====

  imageUrl(blob: Blob, itemId: number): string {
    if (!this.imageUrls.has(itemId)) {
      const url = URL.createObjectURL(blob);
      this.imageUrls.set(itemId, url);
      this.objectUrls.push(url);
    }
    return this.imageUrls.get(itemId)!;
  }

  private readCachedTopicId(): number | null {
    try {
      const raw = localStorage.getItem(ACTIVE_TOPIC_STORAGE_KEY);
      const id = raw ? Number(raw) : NaN;
      return Number.isFinite(id) ? id : null;
    } catch {
      return null;
    }
  }

  private saveCachedTopicId(topicId: number) {
    try {
      localStorage.setItem(ACTIVE_TOPIC_STORAGE_KEY, String(topicId));
    } catch {
      // Storage may be unavailable; the topic just won't be remembered next launch.
    }
  }

  private playSound(sound: HTMLAudioElement | null, volume = 1.0) {
    if (!sound) return;
    sound.volume = volume;
    sound.currentTime = 0;
    sound.play().catch(e => console.debug('Sound error:', e));
  }

  private setGameTimeout(callback: () => void, delay: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.pendingTimers.delete(timer);
      if (!this.destroyed) callback();
    }, delay);
    this.pendingTimers.add(timer);
    return timer;
  }

  private clearPendingTimers() {
    this.pendingTimers.forEach(timer => clearTimeout(timer));
    this.pendingTimers.clear();
  }
}

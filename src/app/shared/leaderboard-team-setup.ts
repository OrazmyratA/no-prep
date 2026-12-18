import { ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild } from '@angular/core';
import { Item } from '../core/db.model';
import { Team } from './leaderboard-team.model';
import { ThemeService } from '../core/theme';
import { ConfirmationService } from './confirmation';
import { LanguageService } from '../core/language';
import confetti from 'canvas-confetti';
import { gameSound, playGameSound } from '../core/game-sound';
import { shuffled } from '../features/games/game-utils';
import { LeaderboardTeamTreeComponent } from './leaderboard-team-tree';
import { BasketArt, apples, basketArt } from './leaderboard-tree-painter';

/** The last fruits take their time, for the drumroll. */
const LAST_SHAKE_MS = 1700;

@Component({
  selector: 'app-leaderboard-team-setup',
  standalone: false,
  templateUrl: './leaderboard-team-setup.html',
  styleUrls: ['./leaderboard-team-setup.css']
})
export class LeaderboardTeamSetupComponent implements OnInit, OnDestroy {
  @Input() roster: Item[] = [];
  @Input() teams: Team[] = [];
  /** Dealt last by dealRandomly(), so the students who are here today are split evenly. */
  @Input() absentItemIds: ReadonlySet<number> = new Set();
  @Output() teamsChange = new EventEmitter<Team[]>();
  @Output() done = new EventEmitter<Team[]>();
  @Output() cancelled = new EventEmitter<void>();

  unassigned: Item[] = [];
  workingTeams: Team[] = [];

  @ViewChild(LeaderboardTeamTreeComponent) tree?: LeaderboardTeamTreeComponent;

  // ===== Tree =====
  // A falling student is already in their team in workingTeams, so saving or deleting a team halfway
  // can't lose anyone. This set only keeps the fruit on screen, and out of the basket, until it lands.
  private readonly fallingIds = new Set<number>();
  // Places on the tree, kept while others fall.
  treeOrder: number[] = [];
  private treeWasEmpty = true;
  /** The empty tree stays up for a moment to celebrate. */
  celebrating = false;
  /** Who just landed in a team, shown large in its basket. A list of one: *ngFor makes a new element
   *  for the next name, so its animation starts again when the fruit falls fast. */
  readonly landedNames = new Map<number, [string]>();
  readonly avatarOf = (item: Item) => this.avatarUrl(item);
  private readonly shakeSound = gameSound('assets/sound/tree-shake.wav');
  private readonly popSound = gameSound('assets/sound/pop.mp3');
  private readonly drumroll = gameSound('assets/sound/drumroll.wav');
  private readonly cheerSound = gameSound('assets/sound/achieve.mp3');
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  // The "armed" team — tap a team to arm it, then tap students to send them there. Tapping a
  // student already in the armed team sends them back to unassigned instead (toggle). This
  // replaces drag-and-drop entirely: two taps per student beats a drag gesture per student once
  // a class has more than a handful of names.
  selectedTeamId: number | null = null;

  // Students the teacher put somewhere by hand while this window is open: mixing again leaves them.
  private readonly handPlacedIds = new Set<number>();
  private nextLocalTeamId = 1;
  private readonly avatarUrls = new Map<number, string>();

  constructor(
    public themeService: ThemeService,
    private confirmationService: ConfirmationService,
    private langService: LanguageService,
    private cdr: ChangeDetectorRef,
    private host: ElementRef<HTMLElement>
  ) {}

  ngOnInit() {
    this.workingTeams = this.teams.map(t => ({ ...t, memberItemIds: [...t.memberItemIds] }));
    this.nextLocalTeamId = this.workingTeams.reduce((max, t) => Math.max(max, t.id + 1), 1);
    // Fewer than two teams can't be saved, so a new class starts with two empty baskets.
    if (!this.workingTeams.length) this.ensureTwoTeams();
    this.recomputeUnassigned();
  }

  ngOnDestroy() {
    this.timers.forEach(clearTimeout);
    this.drumroll.pause();
    this.avatarUrls.forEach(url => URL.revokeObjectURL(url));
  }

  avatarUrl(item: Item): string | null {
    if (!item.image || item.id == null) return null;
    if (!this.avatarUrls.has(item.id)) {
      this.avatarUrls.set(item.id, URL.createObjectURL(item.image));
    }
    return this.avatarUrls.get(item.id)!;
  }

  initial(item: Item): string {
    return (item.text || '?').charAt(0).toUpperCase();
  }

  basketOf(team: Team): BasketArt {
    return basketArt(team.color);
  }

  /** The same apple the student had on the tree. */
  appleOf(item: Item): string {
    const pictures = apples();
    return pictures[item.id! % pictures.length];
  }

  get canStart(): boolean {
    return this.workingTeams.length >= 2 && this.workingTeams.every(t => t.memberItemIds.length >= 1);
  }

  get selectedTeam(): Team | null {
    return this.workingTeams.find(t => t.id === this.selectedTeamId) ?? null;
  }

  membersOf(team: Team): Item[] {
    return team.memberItemIds
      .map(id => this.roster.find(item => item.id === id))
      .filter((item): item is Item => item != null);
  }

  /** Without the ones still in the air. */
  landedMembersOf(team: Team): Item[] {
    return this.membersOf(team).filter(item => !this.fallingIds.has(item.id!));
  }

  /** Present students without a team. Absent ones never hang on the tree; they join at the end. */
  get waiting(): Item[] {
    return this.unassigned.filter(item => !this.absentItemIds.has(item.id!));
  }

  get treeStudents(): Item[] {
    const waiting = new Set(this.waiting);
    return this.roster.filter(item => waiting.has(item) || this.fallingIds.has(item.id!));
  }

  get treeOpen(): boolean {
    return this.celebrating || this.fallingIds.size > 0 || this.waiting.length > 0;
  }

  get hintKey(): string {
    if (this.selectedTeam) return 'leaderboardTeamPickStudentsHint';
    if (this.treeOpen) return 'leaderboardTreeHint';
    if (!this.canStart) return 'leaderboardTeamMinRequired';
    return this.unassigned.length ? 'leaderboardTeamPickTeamHint' : 'leaderboardTeamRandomDone';
  }

  trackByItemId(_index: number, item: Item): number {
    return item.id!;
  }

  trackByTeamId(_index: number, team: Team): number {
    return team.id;
  }

  private appendTeam(): Team {
    // First free colour and number, so a team added after deleting another never looks like one
    // that's still there.
    const palette = this.themeService.colorThemes.map(c => c.swatch);
    const usedColors = new Set(this.workingTeams.map(t => t.color));
    const color = palette.find(c => !usedColors.has(c)) ?? palette[this.workingTeams.length % palette.length];
    const base = this.langService.translate('leaderboardTeamDefaultName');
    const usedNames = new Set(this.workingTeams.map(t => t.name));
    let number = this.workingTeams.length + 1;
    while (usedNames.has(`${base} ${number}`)) number++;
    const team: Team = { id: this.nextLocalTeamId++, name: `${base} ${number}`, color, memberItemIds: [] };
    this.workingTeams = [...this.workingTeams, team];
    return team;
  }

  private ensureTwoTeams() {
    while (this.workingTeams.length < 2) this.appendTeam();
  }

  addTeam() {
    // Not armed: a tapped fruit should go to the next team in turn unless the teacher picks one.
    this.appendTeam();
    this.emitChange();
    this.cdr.detectChanges();
  }

  /** One pull of the sign: as many random students fall as there are teams, one into each. */
  hitTree() {
    const waiting = this.waiting.map(item => item.id!);
    if (!waiting.length) return;
    this.ensureTwoTeams();
    const ids = shuffled(waiting).slice(0, this.workingTeams.length);
    const last = ids.length === waiting.length;
    playGameSound(this.shakeSound);
    if (last) playGameSound(this.drumroll);
    this.tree?.shake(last ? LAST_SHAKE_MS : 600);
    this.assign(ids);
    this.startFalling(ids, { delay: last ? LAST_SHAKE_MS : 350, gap: 130, showNames: true });
  }

  /** A tapped fruit goes to the team the teacher picked, otherwise to the next one in turn. */
  pickFruit(student: Item) {
    const id = student.id!;
    if (!this.waiting.includes(student)) return; // already falling
    this.ensureTwoTeams();
    const target = this.selectedTeam;
    if (target) {
      target.memberItemIds = [...target.memberItemIds, id];
      this.handPlacedIds.add(id);
      this.assign([]);
    } else {
      this.assign([id]);
    }
    this.startFalling([id], { delay: 0, gap: 0, showNames: true });
  }

  /**
   * One tap fills the teams: everything left on the tree comes down at once. When everyone already
   * has a team it mixes them again, leaving the ones the teacher placed by hand (unless that is
   * everybody).
   */
  dealRandomly() {
    if (!this.roster.length || this.mixingBlocked) return;
    this.ensureTwoTeams();
    // No team stays armed: a stray tap on a name must not move anyone right after dealing.
    this.selectedTeamId = null;

    const waiting = this.waiting.map(item => item.id!);
    if (waiting.length) {
      playGameSound(this.shakeSound);
      this.tree?.shake(900);
      this.assign(waiting);
      this.startFalling(shuffled(waiting), { delay: 350, gap: Math.min(90, 1000 / waiting.length), showNames: false });
      return;
    }
    if (!this.unassigned.length) {
      const everyone = this.roster.filter(item => item.id != null).map(item => item.id!);
      let pool = everyone.filter(id => !this.handPlacedIds.has(id));
      if (!pool.length) {
        pool = everyone;
        this.handPlacedIds.clear();
      }
      const mixing = new Set(pool);
      this.workingTeams = this.workingTeams.map(t => ({ ...t, memberItemIds: t.memberItemIds.filter(id => !mixing.has(id)) }));
      this.assign(pool);
    } else {
      this.assign([]);
    }
    this.cdr.detectChanges();
  }

  /** The last ones are still in the air (or being celebrated). */
  get mixingBlocked(): boolean {
    return this.treeOpen && !this.waiting.length;
  }

  /** Empties the teams, to play the tree again. */
  backToTree() {
    this.workingTeams = this.workingTeams.map(t => ({ ...t, memberItemIds: [] }));
    this.handPlacedIds.clear();
    this.selectedTeamId = null;
    this.recomputeUnassigned();
    this.emitChange();
    this.cdr.detectChanges();
  }

  /**
   * Puts students in teams at random, always in the smallest one, so sizes stay even. Present
   * students are counted on their own; once they all have a team, the absent ones are added.
   */
  private assign(ids: number[]) {
    const onRoster = new Set(this.roster.map(item => item.id));
    const teams = this.workingTeams.map(t => ({
      ...t,
      // Also drops students who have since been removed from the class list: they'd count unseen.
      memberItemIds: t.memberItemIds.filter(id => onRoster.has(id))
    }));
    const deal = (dealt: number[], size: (team: Team) => number) => {
      for (const id of shuffled(dealt)) {
        // Shuffled first, so the extra student of an uneven class isn't always in the first team.
        const target = shuffled(teams).reduce((a, b) => (size(b) < size(a) ? b : a));
        target.memberItemIds.push(id);
      }
    };
    deal(ids.filter(id => !this.absentItemIds.has(id)), t => t.memberItemIds.filter(id => !this.absentItemIds.has(id)).length);
    this.workingTeams = teams;
    this.recomputeUnassigned();
    const everyoneHereHasATeam = !this.waiting.length;
    const absent = new Set([...ids.filter(id => this.absentItemIds.has(id)), ...(everyoneHereHasATeam ? this.unassigned.map(i => i.id!) : [])]);
    deal([...absent], t => t.memberItemIds.length);
    this.recomputeUnassigned();
    this.emitChange();
  }

  private startFalling(ids: number[], { delay, gap, showNames }: { delay: number; gap: number; showNames: boolean }) {
    ids.forEach(id => this.fallingIds.add(id));
    this.cdr.detectChanges();
    ids.forEach((id, i) =>
      this.later(delay + i * gap, () => {
        const team = this.workingTeams.find(t => t.memberItemIds.includes(id));
        const basket = team && this.host.nativeElement.querySelector(`[data-basket="${team.id}"]`);
        this.tree?.drop(id, basket?.getBoundingClientRect() ?? null);
        this.later(LeaderboardTeamTreeComponent.FALL_MS, () => this.land(id, showNames));
      })
    );
  }

  private land(id: number, showName: boolean) {
    this.fallingIds.delete(id);
    playGameSound(this.popSound);
    const team = this.workingTeams.find(t => t.memberItemIds.includes(id));
    const name = this.roster.find(item => item.id === id)?.text;
    if (team && name && showName) {
      const landed: [string] = [name];
      this.landedNames.set(team.id, landed);
      this.later(1500, () => {
        if (this.landedNames.get(team.id) === landed) this.landedNames.delete(team.id);
        this.cdr.detectChanges();
      });
    }
    if (!this.fallingIds.size && !this.waiting.length) this.celebrate();
    this.cdr.detectChanges();
    this.tree?.settle(id);
    // The basket gives under the weight.
    if (team) {
      this.host.nativeElement.querySelector(`[data-basket="${team.id}"]`)?.animate?.(
        [{ transform: 'none' }, { transform: 'scale(1.04, 0.93)' }, { transform: 'scale(0.985, 1.03)' }, { transform: 'none' }],
        { duration: 340, easing: 'ease-out' }
      );
    }
  }

  private celebrate() {
    this.celebrating = true;
    playGameSound(this.cheerSound);
    void confetti({ particleCount: 120, spread: 100, origin: { y: 0.45 }, zIndex: 9999 });
    this.later(1600, () => {
      this.celebrating = false;
      this.cdr.detectChanges();
    });
  }

  private later(ms: number, action: () => void) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      action();
    }, ms);
    this.timers.add(timer);
  }

  renameTeam(team: Team, name: string) {
    const trimmed = name.trim();
    if (trimmed) team.name = trimmed;
    this.emitChange();
    this.cdr.detectChanges();
  }

  setTeamColor(team: Team, color: string) {
    team.color = color;
    this.emitChange();
    this.cdr.detectChanges();
  }

  async deleteTeam(team: Team) {
    if (team.memberItemIds.length) {
      const confirmed = await this.confirmationService.confirm(this.langService.translate('leaderboardTeamDeleteConfirm'));
      if (!confirmed) return;
    }
    this.workingTeams = this.workingTeams.filter(t => t.id !== team.id);
    team.memberItemIds.forEach(id => this.handPlacedIds.delete(id));
    if (this.selectedTeamId === team.id) this.selectedTeamId = null;
    this.recomputeUnassigned();
    this.emitChange();
    this.cdr.detectChanges();
  }

  selectTeam(team: Team) {
    this.selectedTeamId = this.selectedTeamId === team.id ? null : team.id;
    this.cdr.detectChanges();
  }

  // Clicking the name always arms the team rather than toggling it like selectTeam() does —
  // renaming a team needs multiple clicks inside the same input (focus, then reposition the
  // cursor), and a toggle would deselect it again on that second click, right as the teacher is
  // trying to assign members to it.
  armTeam(team: Team) {
    if (this.selectedTeamId === team.id) return;
    this.selectedTeamId = team.id;
    this.cdr.detectChanges();
  }

  // currentTeam is null when the student is tapped from the unassigned list. With no team armed, a
  // tap on a team member sends them back to the tree.
  onChipClick(student: Item, currentTeam: Team | null) {
    const target = this.selectedTeam ?? currentTeam;
    if (!target || student.id == null) return;
    if (currentTeam?.id === target.id) {
      // Tapping a student already in the armed team sends them back to unassigned.
      target.memberItemIds = target.memberItemIds.filter(id => id !== student.id);
      this.handPlacedIds.delete(student.id);
    } else {
      if (currentTeam) currentTeam.memberItemIds = currentTeam.memberItemIds.filter(id => id !== student.id);
      target.memberItemIds = [...target.memberItemIds, student.id];
      this.handPlacedIds.add(student.id);
    }
    this.recomputeUnassigned();
    this.emitChange();
    this.cdr.detectChanges();
  }

  start() {
    if (!this.canStart) return;
    this.done.emit(this.workingTeams.map(t => ({ ...t, memberItemIds: [...t.memberItemIds] })));
  }

  cancel() {
    this.cancelled.emit();
  }

  private recomputeUnassigned() {
    const assigned = new Set(this.workingTeams.flatMap(t => t.memberItemIds));
    this.unassigned = this.roster.filter(item => item.id != null && !assigned.has(item.id!));

    const waiting = this.waiting.map(item => item.id!);
    if (!waiting.length) {
      // The last ones are about to fall from their places.
    } else if (this.treeWasEmpty && !this.fallingIds.size) {
      this.treeOrder = shuffled(waiting);
    } else {
      // Others keep their place; only someone who never hung here needs a new one.
      const missing = waiting.filter(id => !this.treeOrder.includes(id));
      if (missing.length) this.treeOrder = [...this.treeOrder, ...missing];
    }
    this.treeWasEmpty = !waiting.length;
  }

  private emitChange() {
    this.teamsChange.emit(this.workingTeams.map(t => ({ ...t, memberItemIds: [...t.memberItemIds] })));
  }
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));
import { LeaderboardTeamSetupComponent } from './leaderboard-team-setup';
import { layoutFruits } from './leaderboard-team-tree';

describe('LeaderboardTeamSetupComponent random teams', () => {
  let setup: LeaderboardTeamSetupComponent;
  const confirm = vi.fn().mockResolvedValue(true);
  const sizes = () => setup.workingTeams.map(t => t.memberItemIds.length).sort();
  const placed = () => setup.workingTeams.flatMap(t => t.memberItemIds).sort((a, b) => a - b);
  const student = (id: number) => setup.roster.find(i => i.id === id)!;
  const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  const finish = () => vi.advanceTimersByTime(10000);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Audio', class { volume = 1; muted = false; currentTime = 0; src = ''; pause() {} play() { return Promise.resolve(); } });
    setup = new LeaderboardTeamSetupComponent(
      { colorThemes: ['#111111', '#222222', '#333333', '#444444'].map(swatch => ({ swatch })) } as any,
      { confirm } as any,
      { translate: () => 'Team' } as any,
      { detectChanges: vi.fn() } as any,
      { nativeElement: document.createElement('div') } as any
    );
    setup.roster = ids(30).map(id => ({ id, text: `S${id}` })) as any;
    setup.ngOnInit();
  });

  afterEach(() => {
    setup.ngOnDestroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('deals the whole class evenly, each student once', () => {
    for (let i = 0; i < 2; i++) setup.addTeam();
    setup.dealRandomly();
    expect(sizes()).toEqual([7, 7, 8, 8]);
    expect(placed()).toEqual(ids(30));
    expect(setup.unassigned).toEqual([]);
    expect(setup.selectedTeam).toBeNull();
    expect(setup.canStart).toBe(true);
  });

  it('starts a new class with two empty teams', () => {
    expect(setup.workingTeams).toHaveLength(2);
    setup.dealRandomly();
    expect(sizes()).toEqual([15, 15]);
  });

  it('fills up around students placed by hand, and mixing again keeps them', () => {
    const last = setup.workingTeams[1].id;
    setup.selectTeam(setup.workingTeams[1]);
    [1, 2, 3].forEach(id => setup.pickFruit(student(id)));
    setup.dealRandomly();
    finish();
    const before = setup.workingTeams[0].memberItemIds.join();
    for (let i = 0; i < 10; i++) {
      setup.dealRandomly();
      expect(sizes()).toEqual([15, 15]);
      expect(setup.workingTeams.find(t => t.id === last)!.memberItemIds).toEqual(expect.arrayContaining([1, 2, 3]));
    }
    expect(setup.workingTeams[0].memberItemIds.join()).not.toBe(before);
  });

  it('spreads into a team added after dealing', () => {
    setup.dealRandomly();
    finish();
    setup.addTeam();
    setup.dealRandomly();
    expect(sizes()).toEqual([10, 10, 10]);
  });

  it('splits the present students evenly when some are absent', () => {
    setup.absentItemIds = new Set([1, 2, 3, 4, 5, 6]);
    setup.dealRandomly();
    const present = setup.workingTeams.map(t => t.memberItemIds.filter(id => id > 6).length);
    expect(present).toEqual([12, 12]);
    expect(sizes()).toEqual([15, 15]);
  });

  it('gives a new team a free name and colour after one was deleted', async () => {
    setup.addTeam();
    await setup.deleteTeam(setup.workingTeams[0]);
    setup.addTeam();
    expect(new Set(setup.workingTeams.map(t => t.name)).size).toBe(3);
    expect(new Set(setup.workingTeams.map(t => t.color)).size).toBe(3);
  });

  it('drops one student into each team per hit, and is done when the tree is empty', () => {
    setup.addTeam();
    setup.addTeam();
    setup.hitTree();
    expect(sizes()).toEqual([1, 1, 1, 1]);
    expect(setup.waiting).toHaveLength(26);
    // Still in the air: on the tree picture, not in the basket yet.
    expect(setup.treeStudents).toHaveLength(30);
    expect(setup.workingTeams.flatMap(t => setup.landedMembersOf(t))).toHaveLength(0);
    finish();
    expect(setup.treeStudents).toHaveLength(26);
    expect(setup.workingTeams.flatMap(t => setup.landedMembersOf(t))).toHaveLength(4);

    for (let i = 0; i < 7; i++) setup.hitTree(); // no need to wait between hits
    expect(setup.treeOpen).toBe(true);
    finish();
    expect(setup.treeOpen).toBe(false);
    expect(sizes()).toEqual([7, 7, 8, 8]);
    expect(placed()).toEqual(ids(30));
  });

  it('sends a tapped fruit to the smallest team, or to the team the teacher picked', () => {
    setup.pickFruit(student(5));
    setup.pickFruit(student(5)); // a second tap while it falls does nothing
    setup.pickFruit(student(6));
    expect(sizes()).toEqual([1, 1]);
    setup.selectTeam(setup.workingTeams[0]);
    setup.pickFruit(student(7));
    setup.pickFruit(student(8));
    expect(setup.workingTeams[0].memberItemIds).toEqual(expect.arrayContaining([7, 8]));
    expect(setup.workingTeams[0].memberItemIds).toHaveLength(3);
  });

  it('puts a tapped team member back on the tree, in the same place', () => {
    const order = [...setup.treeOrder];
    setup.pickFruit(student(5));
    finish();
    setup.onChipClick(student(5), setup.workingTeams.find(t => t.memberItemIds.includes(5))!);
    expect(setup.waiting).toHaveLength(30);
    expect(setup.treeOrder).toEqual(order);
  });

  it('keeps absent students off the tree and adds them at the end', () => {
    setup.absentItemIds = new Set([1, 2]);
    expect(setup.treeStudents).toHaveLength(28);
    for (let i = 0; i < 13; i++) setup.hitTree();
    expect(setup.unassigned).toHaveLength(4);
    setup.hitTree();
    expect(setup.unassigned).toHaveLength(0);
    expect(sizes()).toEqual([15, 15]);
  });

  it('loses nobody when a team is deleted while its student is falling', async () => {
    setup.addTeam();
    setup.hitTree();
    await setup.deleteTeam(setup.workingTeams[0]);
    finish();
    expect(setup.waiting).toHaveLength(28);
    expect(setup.treeStudents).toHaveLength(28);
  });

  it('keeps the places on the tree while the last ones fall', () => {
    const order = [...setup.treeOrder];
    setup.dealRandomly();
    expect(setup.treeOrder).toEqual(order);
    expect(setup.treeStudents).toHaveLength(30);
    finish();
    expect(setup.treeStudents).toHaveLength(0);
  });

  it('can put everyone back on the tree', () => {
    setup.dealRandomly();
    finish();
    setup.backToTree();
    expect(setup.waiting).toHaveLength(30);
    expect(sizes()).toEqual([0, 0]);
  });
});

describe('layoutFruits', () => {
  it('gives every fruit its own place inside the tree, for any class size', () => {
    for (const count of [1, 2, 7, 15, 30, 45, 60]) {
      for (const [width, height] of [[1200, 290], [1600, 560], [300, 290]]) {
        const { size, cell, slots } = layoutFruits(count, width, height);
        expect(slots).toHaveLength(count);
        expect(size).toBeGreaterThan(0);
        for (const [i, a] of slots.entries()) {
          expect(Math.abs(a.x - 50) / 100 * width + cell / 2).toBeLessThanOrEqual(width / 2 + 1);
          for (const b of slots.slice(i + 1)) {
            const apart = Math.abs(a.x - b.x) / 100 * width >= size - 1 || Math.abs(a.y - b.y) / 100 * height >= size - 1;
            expect(apart).toBe(true);
          }
        }
      }
    }
  });
});

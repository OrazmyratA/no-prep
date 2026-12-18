import { vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TopicsListComponent, combinedTopicName } from './topics-list';

describe('TopicsListComponent', () => {
  let component: TopicsListComponent;
  let fixture: ComponentFixture<TopicsListComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      declarations: [TopicsListComponent]
    })
    .compileComponents();

    fixture = TestBed.createComponent(TopicsListComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('keeps a combined name short enough for a file name', () => {
    expect(combinedTopicName(['Animals', 'Food'])).toBe('Animals + Food');
    const long = combinedTopicName(Array.from({ length: 12 }, (_, i) => 'A topic name ' + (i + 1)));
    expect(long).toBe('A topic name 1 + A topic name 2 + A topic name 3 + A topic name 4 + 8');
    expect(combinedTopicName(['x'.repeat(300), 'Food']).length).toBeLessThanOrEqual(80);
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('combines the ticked topics while picking for a game icon, and picks the new topic once', async () => {
    const c = component as any;
    c.setLibraryCategory('topics');
    vi.spyOn(c.licenseService, 'fullAccess', 'get').mockReturnValue(true);
    vi.spyOn(c.db, 'getTopicById').mockImplementation(async (id: any) => ({ id, name: 'T' + id }));
    vi.spyOn(c.db, 'getItemsSnapshot').mockImplementation(async (id: any) => [{ text: 'item ' + id }]);
    const create = vi.spyOn(c.db, 'createTopic').mockResolvedValue(99);
    const add = vi.spyOn(c.db, 'addItems').mockResolvedValue(undefined);
    const complete = vi.spyOn(c.leaderboardState, 'completeTopicSelection').mockResolvedValue(undefined);

    expect(component.canCombineWhilePicking).toBe(false);
    c.leaderboardState.beginTopicSelection('/books/b1/edit', 'book-game-topic');
    expect(component.canCombineWhilePicking).toBe(true);

    component.toggleTopicSelection(7, true);
    component.toggleTopicSelection(3, true);
    await Promise.all([component.combineAndPick(), component.combineAndPick()]);
    expect(create.mock.calls).toEqual([['T7 + T3']]);
    expect((add.mock.calls[0][1] as any[]).map(item => item.text)).toEqual(['item 7', 'item 3']);
    expect(complete.mock.calls).toEqual([[99]]);
    expect(component.combiningPick).toBe(false);
  });
});

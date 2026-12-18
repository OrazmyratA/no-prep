import { vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { db } from '../core/db.model';
import { FolderService } from '../core/folders';
import { LibraryFoldersComponent } from './library-folders';

describe('LibraryFoldersComponent: a new folder while moving', () => {
  let folders: FolderService;
  let fixture: ComponentFixture<LibraryFoldersComponent>;
  let bar: LibraryFoldersComponent;

  const openMove = async (kind: 'ppt' | 'folder', ids: string[]) => {
    folders.requestMove(kind, ids);
    await vi.waitFor(() => expect(bar.moving).not.toBeNull());
  };

  beforeEach(async () => {
    // Not in the test DOM.
    Element.prototype.scrollIntoView ??= () => {};
    await db.folders.clear();
    await db.folderPlacements.clear();
    folders = TestBed.inject(FolderService);
    await folders.load(true);
    folders.open(null);
    fixture = TestBed.createComponent(LibraryFoldersComponent);
    bar = fixture.componentInstance;
    fixture.componentRef.setInput('kind', 'ppt');
    fixture.detectChanges();
  });

  it('makes the folder in the one being looked at and moves everything into it, once', async () => {
    const grade = await folders.create('Grade 3', null);
    folders.open(grade.id);
    const moved = vi.fn();
    bar.moved.subscribe(moved);
    await openMove('ppt', ['a', 'b']);

    bar.startNewHere();
    bar.newInMove!.name = ' Unit 1 ';
    await Promise.all([bar.createAndMove(), bar.createAndMove()]);

    const made = folders.children(grade.id);
    expect(made.map((f) => f.name)).toEqual(['Unit 1']);
    expect(folders.placementOf('ppt', 'a')).toBe(made[0].id);
    expect(folders.placementOf('ppt', 'b')).toBe(made[0].id);
    expect(moved).toHaveBeenCalledTimes(1);
    expect(bar.moving).toBeNull();
  });

  it('the ＋ beside a folder makes it inside that one, also where the things are now', async () => {
    const grade = await folders.create('Grade 3', null);
    await folders.move('ppt', ['a'], grade.id);
    await openMove('ppt', ['a']);
    expect(bar.moving!.rows.map((row) => [row.allowed, row.canHold])).toEqual([[true, true], [false, true]]);

    bar.startNewInMove(grade.id);
    bar.newInMove!.name = 'Songs';
    await bar.createAndMove();
    expect(folders.pathLabel(folders.placementOf('ppt', 'a'))).toBe('Grade 3 › Songs');
  });

  it('an empty name makes nothing, and a folder being moved cannot hold the new one', async () => {
    const grade = await folders.create('Grade 3', null);
    await openMove('folder', [grade.id]);
    expect(bar.moving!.rows.map((row) => row.canHold)).toEqual([true, false]);
    bar.startNewHere();
    bar.newInMove!.name = '   ';
    await bar.createAndMove();
    expect(await db.folders.count()).toBe(1);
    expect(bar.moving).not.toBeNull();
  });
});

import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { BookCoversService } from './book-covers';
import { BookLibraryService } from './book-library';

describe('BookLibraryService list', () => {
  let answers: ((books: any[]) => void)[];
  let library: BookLibraryService;
  const book = (id: string, coverPath?: string) => ({ id, title: id, folderPath: 'D:/' + id, pageCount: 1, coverPath, createdAt: '', updatedAt: '' });

  beforeEach(() => {
    answers = [];
    vi.spyOn(BookLibraryService.prototype, 'isDesktopAvailable', 'get').mockReturnValue(true);
    (window as any).electronAPI = {
      getBookRegistry: () => new Promise((resolve) => answers.push((result) => resolve({ ok: true, result }))),
      saveBookCover: vi.fn(async ({ bookId }: any) => ({ ok: true, result: book(bookId, 'cover.jpg') }))
    };
    library = TestBed.inject(BookLibraryService);
  });

  afterEach(() => {
    delete (window as any).electronAPI;
    vi.restoreAllMocks();
  });

  it('reads the list again after an import that finished while a slow read was running', async () => {
    // answers[0] is the read the app starts with
    const afterImport = library.refresh();
    expect(answers.length).toBe(1);
    answers[0]([book('a')]);
    await vi.waitFor(() => expect(answers.length).toBe(2));
    answers[1]([book('a'), book('b')]);
    await afterImport;
    expect(library.books.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('says when the storage folder cannot be reached', async () => {
    answers[0]([book('a')]);
    await vi.waitFor(() => expect(library.books.length).toBe(1));
    (window as any).electronAPI.getBookRegistry = async () => ({ ok: false, error: 'STORAGE_UNAVAILABLE' });
    await library.refresh();
    expect(library.storageMissing).toBe(true);
    expect(library.books).toEqual([]);
  });

  it('tries each missing cover once and stops when the page is left', async () => {
    const firstPdfUrl = vi.spyOn(library, 'firstPdfUrl').mockResolvedValue(null);
    const covers = TestBed.inject(BookCoversService);
    const books = [book('a'), book('b', 'cover.png'), book('c')];
    await covers.fill(() => books, () => false);
    expect(firstPdfUrl).not.toHaveBeenCalled();
    await covers.fill(() => books, () => true);
    await covers.fill(() => books, () => true);
    expect(firstPdfUrl.mock.calls).toEqual([['a'], ['c']]);
  });
});

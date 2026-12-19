// node --test electron/main   (npm run test:electron)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { pathExists, getDirectorySize, writeFileAtomic } = require('./fs-utils');
const { createBookRegistryService } = require('./book-registry-service');
const { createBookLibrarySync } = require('./book-library-sync');
const { createBookService } = require('./book-service');
const { createId } = require('./value-utils');

function setup({ isDefaultRoot = () => false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'noprep-books-'));
  const state = { root: path.join(base, 'My books'), running: false, repair: null };
  fs.mkdirSync(state.root);
  const getBooksRoot = () => state.root;
  const registryFile = () => path.join(state.root, 'book-registry.json');
  const registry = createBookRegistryService({ fsp, path, writeFileAtomic, getBooksRoot, getRegistryPath: registryFile });
  const books = createBookService({
    fs, fsp, path, nativeImage: null, pathExists, getDirectorySize, createId,
    upsertRegistryItem: registry.upsertRegistryItem,
    constants: { BOOK_JSON_FILE: 'book.json', BOOK_ANNOTATIONS_FILE: 'student-annotations.json' }
  });
  const sync = createBookLibrarySync({
    fsp, path, pathExists, getBooksRoot, isDefaultRoot,
    isOperationRunning: () => state.running,
    readRegistry: registry.readRegistry,
    updateRegistry: registry.updateRegistry,
    readBookJson: books.readBookJson,
    makeRegistryItem: books.makeRegistryItem,
    getDirectorySize,
    repairBookRegistryItems: async (items) => {
      await state.repair?.();
      return books.repairBookRegistryItems(items);
    },
    bookJsonFile: 'book.json'
  });
  const addFolder = (name, book = {}) => {
    const folder = path.join(state.root, name);
    fs.mkdirSync(path.join(folder, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'assets', 'source.pdf'), '%PDF');
    fs.writeFileSync(path.join(folder, 'book.json'), JSON.stringify({
      version: '1.0', id: name, title: name, sourcePdf: 'assets/source.pdf', pages: [{ id: 'p', type: 'pdf', pdfPage: 1 }],
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...book
    }));
    return folder;
  };
  const register = async (folder) => registry.upsertRegistryItem(books.makeRegistryItem(await books.readBookJson(folder), folder, 1));
  const titles = async () => (await sync.loadLibrary()).map((item) => item.title).sort();
  return { base, state, registry, books, sync, addFolder, register, titles, registryFile };
}

test('books in the chosen folder are shown without importing them', async () => {
  const t = setup();
  t.addFolder('book-1');
  t.addFolder('book-2');
  fs.mkdirSync(path.join(t.state.root, 'holiday photos'));
  t.addFolder('book-3-importing');
  t.addFolder('broken', { pages: [] });
  t.addFolder('no-pdf', { sourcePdf: 'assets/missing.pdf' });
  assert.deepEqual(await t.titles(), ['book-1', 'book-2']);
  assert.equal((await t.registry.readRegistry()).length, 2);
});

test('a damaged list finds its books again, also after the next import', async () => {
  const t = setup();
  t.addFolder('book-1');
  fs.writeFileSync(t.registryFile(), '[{"id":"book-1","ti');
  await t.register(t.addFolder('book-2'));
  assert.deepEqual(await t.titles(), ['book-1', 'book-2']);
});

test('a book imported while the list is being checked stays in the list', async () => {
  const t = setup();
  await t.register(t.addFolder('book-1'));
  // The title on disk differs from the list, so the check has something to write back.
  t.addFolder('book-1', { title: 'New title' });
  t.state.repair = () => t.register(t.addFolder('book-2'));
  await t.sync.loadLibrary();
  t.state.repair = null;
  assert.deepEqual(await t.titles(), ['New title', 'book-2']);
});

test('many changes at the same moment all arrive', async () => {
  const t = setup();
  const folders = Array.from({ length: 12 }, (_, i) => t.addFolder('book-' + i));
  await Promise.all(folders.map((folder) => t.register(folder)));
  assert.equal((await t.registry.readRegistry()).length, 12);
});

test('a folder moved to another place, list included, opens from its new place', async () => {
  const t = setup();
  await t.register(t.addFolder('book-1'));
  const next = path.join(t.base, 'USB', 'Books');
  fs.mkdirSync(path.dirname(next));
  fs.renameSync(t.state.root, next);
  t.state.root = next;
  const [book] = await t.sync.loadLibrary();
  assert.equal(book.id, 'book-1');
  assert.equal(book.folderPath, path.join(next, 'book-1'));
});

test('a book deleted in Explorer leaves the list and comes back with its folder', async () => {
  const t = setup();
  const folder = t.addFolder('book-1');
  await t.register(folder);
  fs.renameSync(folder, path.join(t.base, 'bin'));
  assert.deepEqual(await t.titles(), []);
  fs.renameSync(path.join(t.base, 'bin'), folder);
  assert.deepEqual(await t.titles(), ['book-1']);
});

test('books that live outside the folder stay listed', async () => {
  const t = setup();
  const away = path.join(t.base, 'elsewhere');
  fs.renameSync(t.addFolder('book-1'), away);
  await t.registry.upsertRegistryItem({ id: 'book-1', title: 'Away', folderPath: away, pageCount: 1 });
  await t.registry.upsertRegistryItem({ id: 'book-9', title: 'On an unplugged drive', folderPath: 'Q:\\books\\book-9', pageCount: 1 });
  assert.equal((await t.sync.loadLibrary()).length, 2);
});

test('a half-copied book is not added, and one folder is one book', async () => {
  const t = setup();
  const folder = t.addFolder('book-new', { id: 'old-id' });
  t.state.running = true;
  assert.deepEqual(await t.titles(), []);
  t.state.running = false;
  assert.equal((await t.sync.loadLibrary())[0].id, 'old-id');
  t.addFolder('book-new', { id: 'book-new' });
  await t.register(folder);
  assert.deepEqual((await t.registry.readRegistry()).map((item) => item.id), ['book-new']);
});

test('a missing chosen folder is reported, not silently made', async () => {
  const t = setup();
  t.state.root = path.join(t.base, 'unplugged');
  await assert.rejects(t.sync.loadLibrary(), { code: 'STORAGE_UNAVAILABLE' });
  assert.equal(fs.existsSync(t.state.root), false);
  const first = setup({ isDefaultRoot: () => true });
  first.state.root = path.join(first.base, 'new');
  assert.deepEqual(await first.sync.loadLibrary(), []);
});

test('a book whose cover file is gone still opens and asks for a new cover', async () => {
  const t = setup();
  const folder = t.addFolder('book-1', { cover: 'cover.png' });
  await t.register(folder);
  const [book] = await t.sync.loadLibrary();
  assert.equal(book.coverPath, undefined);
  await t.books.validateBookFolder(folder);
});

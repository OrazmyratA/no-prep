// Makes the Books page show what is really in the book storage folder. The list is kept in
// book-registry.json; this compares it with the folders on the disk, so a book is also shown when
// the list was lost or damaged, when the teacher copied book folders in by hand (or brought them
// from another laptop), or when the storage folder got another drive letter.
function createBookLibrarySync({
  fsp,
  path,
  pathExists,
  getBooksRoot,
  isDefaultRoot,
  isOperationRunning,
  readRegistry,
  updateRegistry,
  readBookJson,
  makeRegistryItem,
  getDirectorySize,
  repairBookRegistryItems,
  bookJsonFile
}) {
  const key = (value) => path.resolve(String(value || '')).toLowerCase();
  const hasBook = (folder) => pathExists(path.join(folder, bookJsonFile));

  async function loadLibrary() {
    const root = getBooksRoot();
    if (!(await pathExists(root))) {
      if (isDefaultRoot()) return [];
      throw Object.assign(new Error('The book storage folder is not available.'), { code: 'STORAGE_UNAVAILABLE' });
    }

    let items = await readRegistry();
    // A book that is being copied in is not a whole book yet.
    if (!isOperationRunning()) items = await matchFolder(root, items);

    const repaired = await repairBookRegistryItems(items);
    if (!repaired.changed) return repaired.items;
    const before = new Map(items.map((item, index) => [JSON.stringify(item), repaired.items[index]]));
    // Only entries that are still as they were when the check began.
    return updateRegistry((current) => current.map((item) => before.get(JSON.stringify(item)) || item));
  }

  async function matchFolder(root, items) {
    const folders = (await fsp.readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.endsWith('-importing'))
      .map((entry) => entry.name);
    const onDisk = new Set(folders.map((name) => key(path.join(root, name))));

    const moved = new Map(); // where the list says the book is → where it really is
    const gone = new Set();
    const known = new Set();
    const ids = new Set();
    for (const item of items) {
      const listed = key(item.folderPath);
      if (path.dirname(listed) === key(root)) {
        if (!onDisk.has(listed)) {
          gone.add(listed);
          continue;
        }
      } else if (!item.folderPath || !(await hasBook(item.folderPath))) {
        const here = path.join(root, path.basename(String(item.folderPath || '')));
        if (onDisk.has(key(here)) && (await hasBook(here))) {
          moved.set(listed, here);
          known.add(key(here));
          ids.add(item.id);
          continue;
        }
      }
      known.add(listed);
      ids.add(item.id);
    }

    const found = [];
    for (const name of folders) {
      const folder = path.join(root, name);
      if (known.has(key(folder)) || !(await hasBook(folder))) continue;
      try {
        const book = await readBookJson(folder);
        // The second copy of a book that is already shown, or a half-copied folder, is left alone.
        if (!book?.id || ids.has(book.id) || !Array.isArray(book.pages) || !book.pages.length) continue;
        if (book.sourcePdf && !(await pathExists(path.join(folder, book.sourcePdf)))) continue;
        ids.add(book.id);
        found.push(makeRegistryItem(book, folder, await getDirectorySize(folder)));
      } catch (error) {
        console.warn('Book folder skipped:', folder, error?.message || error);
      }
    }

    if ((!moved.size && !gone.size && !found.length) || isOperationRunning()) return items;
    return updateRegistry((current) => {
      const kept = current
        .filter((item) => !gone.has(key(item.folderPath)))
        .map((item) => (moved.has(key(item.folderPath)) ? { ...item, folderPath: moved.get(key(item.folderPath)) } : item));
      const taken = new Set(kept.flatMap((item) => [item.id, key(item.folderPath)]));
      return [...kept, ...found.filter((item) => !taken.has(item.id) && !taken.has(key(item.folderPath)))];
    });
  }

  return { loadLibrary };
}

module.exports = { createBookLibrarySync };

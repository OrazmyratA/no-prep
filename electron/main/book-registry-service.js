// The list of books the app shows (book-registry.json in the book storage folder).
// Every change is read → change → write in one queue: two changes at the same moment (a book being
// imported while the list is being checked) used to overwrite each other, and the new book vanished.
function createBookRegistryService({
  fsp,
  path,
  writeFileAtomic,
  getBooksRoot,
  getRegistryPath
}) {
  let queue = Promise.resolve();

  async function readRegistry() {
    const registryPath = getRegistryPath();
    let content = '';
    for (let attempt = 0; ; attempt++) {
      try {
        content = await fsp.readFile(registryPath, 'utf8');
        break;
      } catch (error) {
        if (error?.code === 'ENOENT') return [];
        // Held by an antivirus or OneDrive for a moment. Never treated as "no books": the next
        // change would then save a list without them.
        if (attempt >= 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
    try {
      const parsed = JSON.parse(content.replace(/^\uFEFF/, ''));
      return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry === 'object') : [];
    } catch {
      // A damaged list (the PC lost power while saving): book-library-sync.js finds the books again.
      return [];
    }
  }

  /** Changes the list: `change` gets the current items and returns the new ones (or null for no change). */
  function updateRegistry(change) {
    const run = queue.then(async () => {
      const items = await readRegistry();
      const next = change(items);
      if (!next) return items;
      await fsp.mkdir(getBooksRoot(), { recursive: true });
      await writeFileAtomic(getRegistryPath(), JSON.stringify(next, null, 2));
      return next;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function upsertRegistryItem(item) {
    await updateRegistry((items) => {
      const index = items.findIndex((entry) => entry.id === item?.id);
      // One folder is one book, whatever id it had while it was being copied in.
      const others = items.filter((entry, i) => i === index || !samePath(entry.folderPath, item?.folderPath));
      if (index < 0) return [...others, item];
      return others.map((entry) => (entry.id === item.id ? item : entry));
    });
    return item;
  }

  function samePath(a, b) {
    return !!a && !!b && path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();
  }

  function removeRegistryItem(bookId) {
    return updateRegistry((items) => items.filter((entry) => entry.id !== bookId));
  }

  return {
    readRegistry,
    updateRegistry,
    upsertRegistryItem,
    removeRegistryItem
  };
}

module.exports = { createBookRegistryService };

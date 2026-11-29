// Topic files (.noprep) the teacher double-clicked: Windows starts the app with the file's path
// (or, when it is already open, hands the path to the running copy via 'second-instance'). The
// paths wait here until the page asks for them, so a file opened during start-up is not lost.
const fsp = require('fs').promises;
const path = require('path');

const TOPIC_FILE_EXTENSION = '.noprep';
const MAX_OPENED_FILE_BYTES = 250 * 1024 * 1024;

const pending = [];

/** The .noprep paths among a command line's arguments. */
function topicFilePaths(argv) {
  return (Array.isArray(argv) ? argv : [])
    .filter((arg) => typeof arg === 'string' && arg.toLowerCase().endsWith(TOPIC_FILE_EXTENSION));
}

/** Remembers them; true when there was something new. */
function addOpenedFiles(paths) {
  let added = false;
  for (const filePath of paths) {
    const full = path.resolve(filePath);
    if (!pending.includes(full)) {
      pending.push(full);
      added = true;
    }
  }
  return added;
}

/** Hands the waiting files over (read), and forgets them. */
async function takeOpenedFiles() {
  const paths = pending.splice(0);
  const files = [];
  for (const filePath of paths) {
    const name = path.basename(filePath);
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile() || stat.size > MAX_OPENED_FILE_BYTES) {
        files.push({ name, error: 'TOO_LARGE' });
        continue;
      }
      files.push({ name, text: await fsp.readFile(filePath, 'utf8') });
    } catch {
      files.push({ name, error: 'READ_FAILED' });
    }
  }
  return files;
}

function registerOpenedFilesIpc(ipcMain) {
  ipcMain.handle('app:take-opened-files', () => takeOpenedFiles());
}

module.exports = {
  TOPIC_FILE_EXTENSION,
  topicFilePaths,
  addOpenedFiles,
  takeOpenedFiles,
  registerOpenedFilesIpc
};

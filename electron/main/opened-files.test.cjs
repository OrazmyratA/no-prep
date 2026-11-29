// node --test electron/main   (npm run test:electron)
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fsp = require('fs').promises;
const { topicFilePaths, addOpenedFiles, takeOpenedFiles } = require('./opened-files');

test('only .noprep files on the command line count as opened topics', () => {
  const argv = ['C:\\Apps\\No-Prep.exe', '--allow-file-access', 'D:\\Shared\\Weather.noprep', 'D:\\notes.json', 'D:\\Big.NOPREP'];
  assert.deepEqual(topicFilePaths(argv), ['D:\\Shared\\Weather.noprep', 'D:\\Big.NOPREP']);
  assert.deepEqual(topicFilePaths(undefined), []);
});

test('opened files wait until taken, once each, and a missing one says so', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'noprep-opened-'));
  const file = path.join(dir, 'Weather.noprep');
  await fsp.writeFile(file, '{"version":"1.0"}', 'utf8');
  try {
    assert.equal(addOpenedFiles([file, file]), true);
    assert.equal(addOpenedFiles([file]), false);
    addOpenedFiles([path.join(dir, 'Gone.noprep')]);

    const taken = await takeOpenedFiles();
    assert.deepEqual(taken, [
      { name: 'Weather.noprep', text: '{"version":"1.0"}' },
      { name: 'Gone.noprep', error: 'READ_FAILED' }
    ]);
    assert.deepEqual(await takeOpenedFiles(), []);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

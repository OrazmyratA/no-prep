const { app, BrowserWindow, ipcMain, shell, Menu, dialog, protocol, net, nativeImage, safeStorage } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { pathToFileURL } = require('url');

app.setName('No-Prep');

// One copy of the installed app at a time. A second launch (an impatient double click on a slow
// PC) used to start another app on the same data: its page waited ~6 s for the storage lock held by
// the first, and could not save settings. Now it just brings the open window forward. Runs from
// source are left alone, so a dev launch still works next to the installed app.
const isPrimaryInstance = !app.isPackaged || app.requestSingleInstanceLock();
const { topicFilePaths, addOpenedFiles, registerOpenedFilesIpc } = require('./main/opened-files');
// A double-clicked topic file (.noprep) that started the app.
addOpenedFiles(topicFilePaths(process.argv.slice(1)));
/** The page picks up waiting topic files (it also asks by itself once it has started). */
function announceOpenedFiles() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:files-opened');
}
if (!isPrimaryInstance) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // A topic file double-clicked while the app is open comes to this copy.
    if (addOpenedFiles(topicFilePaths(argv))) announceOpenedFiles();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

Menu.setApplicationMenu(null);
protocol.registerSchemesAsPrivileged([
  {
    // HTML presentations: each added .html file plays from its own origin (html-presentation-host).
    scheme: 'noprep-html',
    privileges: {
      standard: true,
      secure: true,
      stream: true
    }
  },
  {
    scheme: 'noprep-book',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

const {
  BOOK_JSON_FILE,
  BOOK_ANNOTATIONS_FILE,
  BOOK_PACKAGE_EXTENSION,
  MAX_INLINE_IMAGE_BYTES,
  MAX_AUDIO_RECORDING_BYTES,
  MAX_TOPIC_SNAPSHOT_BYTES,
  AI_PROXY_URL
} = require('./main/constants');
const { getValidLicense } = require('./license-service');
const { operationResult, operationError } = require('./main/operation-result');
const {
  createId,
  sanitizeName,
  extensionForMimeType,
  decodeBase64DataUrl
} = require('./main/value-utils');
const { createPathHelpers } = require('./main/paths');
const {
  pathExists,
  writeFileAtomic,
  getDirectorySize,
  getAvailableBytes,
  firstExistingPath,
  ensureEnoughSpace,
  formatBytesForDialog,
  execFileText
} = require('./main/fs-utils');
const { createArchiveUtils } = require('./main/archive-utils');
const { createBookAssetProtocol } = require('./main/book-asset-protocol');
const { createHtmlPresentationHost } = require('./main/html-presentation-host');
const { createBookRegistryService } = require('./main/book-registry-service');
const { createBookLibrarySync } = require('./main/book-library-sync');
const { createBookService } = require('./main/book-service');
const { createBookStorageService } = require('./main/book-storage-service');
const { createGroqService } = require('./main/ai-groq-service');
const { createEdgeTtsService } = require('./main/ai-edge-tts-service');
const { createCloudTtsService } = require('./main/cloud-tts-service');
const { createWindowsTtsService } = require('./main/windows-tts-service');
const { createSpeechService } = require('./main/speech-service');
const { registerAppIpc } = require('./main/app-ipc');
const { registerAiIpc } = require('./main/ai-ipc');
const { createAiTopicService, AI_TOPIC_PROVIDERS } = require('./main/ai-topic-service');
const { registerAiTopicIpc } = require('./main/ai-topic-ipc');
const { createGoogleDriveService } = require('./main/google-drive-service');
const { registerGoogleDriveIpc } = require('./main/google-drive-ipc');
const { registerBookDataIpc } = require('./main/book-data-ipc');
const { registerBookManagementIpc } = require('./main/book-management-ipc');
const { registerBookStorageIpc } = require('./main/book-storage-ipc');
const { registerLicenseIpc } = require('./main/license-ipc');
const { registerSecureFeatureIpc } = require('./main/secure-feature-ipc');
const { createUpdateService } = require('./main/update-service');
const { registerUpdateIpc } = require('./main/update-ipc');

let mainWindow;
let lastBookProgressAt = 0;
const updateService = createUpdateService({ getMainWindow: () => mainWindow });
const bookStorage = createBookStorageService({
  app,
  fs,
  fsp,
  path,
  dialog,
  shell,
  pathExists,
  writeFileAtomic,
  getAvailableBytes,
  operationResult,
  operationError,
  getMainWindow: () => mainWindow
});
const {
  getBooksRoot,
  getFfmpegPath,
  getRegistryPath
} = createPathHelpers(app, { getBooksRoot: bookStorage.getBooksRoot });
const {
  copyFileWithProgress,
  copyFile,
  copyDirectoryWithProgress,
  createZipPackageWithProgress,
  extractZipPackage,
  getZipUncompressedSize
} = createArchiveUtils({ sendProgress: sendBookProgress });
const {
  readRegistry,
  updateRegistry,
  upsertRegistryItem,
  removeRegistryItem
} = createBookRegistryService({
  fsp,
  path,
  writeFileAtomic,
  getBooksRoot,
  getRegistryPath
});
const {
  getPdfInfo,
  generateFirstPageCover,
  readBookJson,
  writeBookJson,
  createBlankBookPage,
  createProgressMapPage,
  createPdfPages,
  normalizeBookRelativePath,
  collectBookAssetReferences,
  pruneUnusedBookAssets,
  validateBookFolder,
  validateBookData,
  readBookAnnotations,
  writeBookAnnotations,
  makeRegistryItem,
  getCachedSizeBytes,
  hasRemovedBookAssetReferences,
  updateRegistrySizeByDelta,
  repairBookRegistryItems,
  rewriteRelativeAssetPaths
} = createBookService({
  fs,
  fsp,
  path,
  nativeImage,
  pathExists,
  getDirectorySize,
  createId,
  upsertRegistryItem,
  constants: {
    BOOK_JSON_FILE,
    BOOK_ANNOTATIONS_FILE
  }
});
const {
  encodeBookAssetUrl,
  resolveBookAssetPath,
  registerBookAssetProtocol
} = createBookAssetProtocol({
  fs,
  path,
  net,
  pathToFileURL,
  getRegistryPath,
  normalizeBookRelativePath,
  protocol
});
const { loadLibrary } = createBookLibrarySync({
  fsp,
  path,
  pathExists,
  getBooksRoot,
  isDefaultRoot: bookStorage.isDefaultRoot,
  // A minute without news from an operation means it is waiting for the teacher, or stopped.
  isOperationRunning: () => Date.now() - lastBookProgressAt < 60000,
  readRegistry,
  updateRegistry,
  readBookJson,
  makeRegistryItem,
  getDirectorySize,
  repairBookRegistryItems,
  bookJsonFile: BOOK_JSON_FILE
});
function getUserAiConfigPath() {
  return path.join(app.getPath('userData'), 'ai-config.json');
}
function readGroqApiKeyFromFile(configPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return String(parsed?.groqApiKey || '').trim();
  } catch {
    return '';
  }
}
function getGroqApiKey() {
  if (process.env.NOPREP_GROQ_API_KEY) {
    return process.env.NOPREP_GROQ_API_KEY;
  }
  const userKey = readGroqApiKeyFromFile(getUserAiConfigPath());
  if (userKey) {
    return userKey;
  }
  // Developer-only fallback for running from source; never present in a packaged build.
  return readGroqApiKeyFromFile(path.join(__dirname, 'ai-config.json'));
}
async function saveUserGroqApiKey(apiKey) {
  const configPath = getUserAiConfigPath();
  await fsp.mkdir(path.dirname(configPath), { recursive: true });
  await fsp.writeFile(configPath, JSON.stringify({ groqApiKey: apiKey }, null, 2), 'utf8');
}
async function clearUserGroqApiKey() {
  await fsp.rm(getUserAiConfigPath(), { force: true });
}
const aiService = createGroqService({ getApiKey: getGroqApiKey });
// Edge's free voices, then the teacher's OpenAI/Gemini key, then Windows' own voices.
const ttsService = createSpeechService({
  edge: createEdgeTtsService(),
  cloud: createCloudTtsService({ getApiKey: (provider) => getAiTopicApiKey(provider) }),
  windows: createWindowsTtsService()
});

// Keys teachers link for the AI topic generator. Groq shares the AI Speaking key; the others are
// stored encrypted with the OS keychain (safeStorage) when it is available.
function getAiTopicKeysPath() {
  return path.join(app.getPath('userData'), 'ai-topic-keys.json');
}
function readAiTopicKeys() {
  try {
    const parsed = JSON.parse(fs.readFileSync(getAiTopicKeysPath(), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
function getAiTopicApiKey(provider) {
  if (provider === 'groq') {
    return getGroqApiKey();
  }
  const entry = readAiTopicKeys()[provider];
  if (!entry?.value) {
    return '';
  }
  try {
    return entry.encrypted
      ? safeStorage.decryptString(Buffer.from(entry.value, 'base64'))
      : String(entry.value);
  } catch {
    return '';
  }
}
async function writeAiTopicKeys(keys) {
  const keysPath = getAiTopicKeysPath();
  await fsp.mkdir(path.dirname(keysPath), { recursive: true });
  await fsp.writeFile(keysPath, JSON.stringify(keys, null, 2), 'utf8');
}
async function saveAiTopicApiKey(provider, apiKey) {
  if (provider === 'groq') {
    await saveUserGroqApiKey(apiKey);
    return;
  }
  const encrypted = safeStorage.isEncryptionAvailable();
  const keys = readAiTopicKeys();
  keys[provider] = {
    encrypted,
    value: encrypted ? safeStorage.encryptString(apiKey).toString('base64') : apiKey
  };
  await writeAiTopicKeys(keys);
}
async function clearAiTopicApiKey(provider) {
  if (provider === 'groq') {
    await clearUserGroqApiKey();
    return;
  }
  const keys = readAiTopicKeys();
  delete keys[provider];
  await writeAiTopicKeys(keys);
}
const aiTopicService = createAiTopicService({
  getApiKey: getAiTopicApiKey,
  getLicense: getValidLicense,
  proxyUrl: AI_PROXY_URL
});

async function ensureBooksRoot() {
  await fsp.mkdir(getBooksRoot(), { recursive: true });
}

async function findBook(bookId) {
  const registry = await readRegistry();
  return registry.find((item) => item.id === bookId) || null;
}

function sendBookProgress(progress) {
  lastBookProgressAt = progress ? Date.now() : 0;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('books:progress', progress);
}

function makeBookProgress(operationId, type, phase, transferredBytes = 0, totalBytes = 0) {
  return {
    operationId,
    type,
    phase,
    transferredBytes,
    totalBytes
  };
}

async function confirmBookFileOperation(actionLabel, totalBytes, destination) {
  const available = await getAvailableBytes(destination);
  if (available !== null && available < totalBytes) {
    throw new Error(
      `Not enough disk space. Required: ${formatBytesForDialog(totalBytes)}. Available: ${formatBytesForDialog(available)}.`
    );
  }

  const detail = available === null
    ? `Size: ${formatBytesForDialog(totalBytes)}`
    : `Size: ${formatBytesForDialog(totalBytes)}\nAvailable disk space: ${formatBytesForDialog(available)}`;
  const response = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    buttons: ['Continue', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    title: actionLabel,
    message: `${actionLabel}?`,
    detail
  });
  return response.response === 0;
}

function resetRendererZoom() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.setZoomFactor(1);
    mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  } catch {
    // Zoom reset is best-effort and must not block startup.
  }
}

function isTrustedAppPermissionUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || mainWindow?.webContents?.getURL?.() || ''));
    if (parsed.protocol === 'file:') {
      return true;
    }
    const devUrl = process.env.ELECTRON_START_URL ? new URL(process.env.ELECTRON_START_URL) : null;
    if (devUrl && parsed.protocol === devUrl.protocol && parsed.port === devUrl.port) {
      return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname);
    }
  } catch {
    return false;
  }
  return false;
}

function isTrustedMediaPermissionRequest(webContents, permission, details) {
  const mediaTypes = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
  const wantsAudio = permission === 'media' || permission === 'microphone' || mediaTypes.includes('audio');
  if (!wantsAudio || webContents !== mainWindow?.webContents) {
    return false;
  }
  return isTrustedAppPermissionUrl(details?.requestingUrl || details?.securityOrigin || details?.embeddingOrigin);
}

// Copying text (e.g. "Copy link" for a shared Drive folder) from the app's own page. Writing only:
// reading the clipboard stays refused.
function isTrustedClipboardWrite(webContents, permission, details) {
  if (permission !== 'clipboard-sanitized-write' || webContents !== mainWindow?.webContents) {
    return false;
  }
  return isTrustedAppPermissionUrl(details?.requestingUrl || details?.securityOrigin || details?.embeddingOrigin);
}

function notifyRendererLayoutChanged() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  resetRendererZoom();
  mainWindow.webContents.send('layout-changed');
}

function createWindow() {
  const preloadPath = path.join(__dirname, 'preload.js');
  const isDev = !!process.env.ELECTRON_START_URL;
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    // Stay hidden until the page has painted its first frame (the splash in index.html), so the
    // teacher never sees an empty white window while the app loads. Same colour as the splash.
    show: false,
    backgroundColor: '#eef2ff',
    fullscreenable: true,
    webPreferences: {
      allowRunningInsecureContent: false,
      nodeIntegration: false,
      contextIsolation: true,
      devTools: true,
      webSecurity: true,
      preload: preloadPath
    },
  });

  // Show on first paint; the timer is a safety net so a page that never paints can't leave the
  // app running invisibly.
  const showFallbackTimer = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
  }, 6000);
  mainWindow.once('ready-to-show', () => {
    clearTimeout(showFallbackTimer);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    resetRendererZoom();
    notifyRendererLayoutChanged();
  });
  mainWindow.webContents.on('zoom-changed', (event) => {
    event.preventDefault();
    resetRendererZoom();
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if ((input.control || input.meta) && ['+', '-', '=', '0'].includes(input.key)) {
      event.preventDefault();
      resetRendererZoom();
    }
    if (input.type === 'keyDown' && input.key === 'F12') {
      event.preventDefault();
      mainWindow.webContents.toggleDevTools();
    }
  });
  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(isTrustedMediaPermissionRequest(webContents, permission, details) || isTrustedClipboardWrite(webContents, permission, details));
  });
  mainWindow.webContents.session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const withUrl = { ...(details || {}), requestingUrl: details?.requestingUrl || requestingOrigin };
    return isTrustedMediaPermissionRequest(webContents, permission, withUrl) || isTrustedClipboardWrite(webContents, permission, withUrl);
  });
  mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
    {
      urls: [
        '*://*.youtube.com/*',
        '*://*.youtube-nocookie.com/*',
        '*://*.googlevideo.com/*',
        '*://*.ytimg.com/*'
      ]
    },
    (details, callback) => {
      const requestHeaders = { ...details.requestHeaders };
      requestHeaders.Referer = 'https://www.youtube.com/';
      callback({ requestHeaders });
    }
  );

  // Web pages shown in a frame (Canva, Google Slides, Wordwall or any site a teacher added as a
  // presentation, YouTube) keep their own rules: No-Prep's would break their scripts. Only the
  // "may not be shown inside another page" parts are dropped, because the app itself is a
  // file:// page those rules don't name. The frame stays sandboxed on the site's own origin,
  // so the page still cannot reach the app.
  const FRAMED_PAGE = /^https:\/\//i;
  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.startsWith('noprep-html:')) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    if (details.resourceType === 'subFrame' && FRAMED_PAGE.test(details.url)) {
      const responseHeaders = {};
      for (const [name, value] of Object.entries(details.responseHeaders || {})) {
        const lower = name.toLowerCase();
        if (lower === 'x-frame-options') continue;
        if (lower === 'content-security-policy') {
          responseHeaders[name] = [].concat(value).map((policy) => String(policy).replace(/(^|;)\s*frame-ancestors[^;]*/gi, '$1'));
          continue;
        }
        responseHeaders[name] = value;
      }
      callback({ responseHeaders });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self' noprep-book:; " +
          // wasm-unsafe-eval: video subtitles run the speech model as WebAssembly (no eval).
          "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; " +
          // Picture compression runs in a blob worker that loads the app's own copy of the
          // library (assets/vendor, see image-compression.ts), so weak PCs don't freeze.
          "worker-src 'self' blob:; " +
          "style-src 'self' 'unsafe-inline'; " +
          "img-src 'self' noprep-book: data: blob: https://i.ytimg.com https://*.ytimg.com https://pixabay.com https://cdn.pixabay.com; " +
          "media-src 'self' noprep-book: blob: data:; " +
          // https: covers YouTube, Canva, Google Slides and any web page a teacher added as a
          // presentation (shown in a sandboxed frame); noprep-html: their added .html files.
          "frame-src https: noprep-html:; " +
          // Pixabay: image search (API + downloads) for the image uploader and AI topics.
          // GitHub API: release notes for the notification bell's "What's new" (app-notifications.ts).
          // Hugging Face: the speech model for video subtitles (downloaded once, then kept).
          "connect-src 'self' noprep-book: blob: https://pixabay.com https://cdn.pixabay.com https://api.github.com https://huggingface.co https://*.huggingface.co https://*.hf.co; " +
          "font-src 'self' data:; " +
          "object-src 'none';"
        ]
      }
    });
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const isDev = !!process.env.ELECTRON_START_URL;
    if (!isDev && !url.startsWith('file://')) {
      event.preventDefault();
    }
  });

  if (isDev) {
    mainWindow.loadURL(process.env.ELECTRON_START_URL);
  } else {
    // Correct path: from electron/index.js go up one level to dist/no-prep/browser/index.html
    mainWindow.loadFile(path.join(__dirname, '../dist/no-prep/browser/index.html'));
  }

  ['resize', 'resized', 'maximize', 'unmaximize', 'restore', 'show', 'focus'].forEach((eventName) => {
    mainWindow.on(eventName, notifyRendererLayoutChanged);
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  if (!isPrimaryInstance) return;
  registerBookAssetProtocol();
  createHtmlPresentationHost({ app, fsp, path }).register(protocol, ipcMain, { operationResult, operationError });
  createWindow();

  // Running from source has no packaged update metadata, so skip the check there entirely
  // rather than let it fire (and get swallowed as an error) on every dev launch.
  if (!process.env.ELECTRON_START_URL) {
    const ONE_HOUR_MS = 60 * 60 * 1000;
    setTimeout(() => updateService.checkForUpdates(), 10000);
    setInterval(() => updateService.checkForUpdates(), ONE_HOUR_MS);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});

// IPC Handlers
registerAppIpc({
  ipcMain,
  shell,
  app,
  BrowserWindow,
  dialog,
  fsp,
  path,
  getMainWindow: () => mainWindow,
  notifyRendererLayoutChanged,
  sanitizeName,
  operationResult,
  operationError
});
registerAiIpc({
  ipcMain,
  operationResult,
  operationError,
  aiService,
  ttsService,
  saveUserGroqApiKey,
  clearUserGroqApiKey
});
registerAiTopicIpc({
  ipcMain,
  operationResult,
  operationError,
  aiTopicService,
  saveApiKey: saveAiTopicApiKey,
  clearApiKey: clearAiTopicApiKey,
  providers: AI_TOPIC_PROVIDERS
});
// Google Drive backup of the topics; its OAuth client is a git-ignored file (see the docs).
registerGoogleDriveIpc({
  ipcMain,
  operationResult,
  operationError,
  googleDriveService: createGoogleDriveService({
    fsp,
    path,
    getUserDataPath: () => app.getPath('userData'),
    safeStorage,
    openExternal: (url) => shell.openExternal(url),
    loadClient: () => {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(__dirname, 'main', 'google-oauth.local.json'), 'utf8'));
        // Either { clientId, clientSecret } or the file as Google downloads it ({ installed: { client_id, ... } }).
        const google = parsed?.installed;
        return google ? { clientId: google.client_id, clientSecret: google.client_secret } : parsed;
      } catch {
        return null;
      }
    }
  }),
  focusWindow: () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});
registerBookDataIpc({
  ipcMain,
  dialog,
  fsp,
  path,
  pathToFileURL,
  getMainWindow: () => mainWindow,
  getFfmpegPath,
  firstExistingPath,
  execFileText,
  loadLibrary,
  findBook,
  validateBookFolder,
  readBookJson,
  validateBookData,
  writeBookJson,
  readBookAnnotations,
  writeBookAnnotations,
  pruneUnusedBookAssets,
  getDirectorySize,
  getCachedSizeBytes,
  hasRemovedBookAssetReferences,
  upsertRegistryItem,
  makeRegistryItem,
  copyFile,
  pathExists,
  updateRegistrySizeByDelta,
  sanitizeName,
  decodeBase64DataUrl,
  extensionForMimeType,
  encodeBookAssetUrl,
  resolveBookAssetPath,
  operationResult,
  operationError,
  constants: {
    MAX_INLINE_IMAGE_BYTES,
    MAX_AUDIO_RECORDING_BYTES,
    MAX_TOPIC_SNAPSHOT_BYTES
  }
});
registerBookStorageIpc({
  ipcMain,
  bookStorage,
  operationResult,
  operationError
});
registerBookManagementIpc({
  ipcMain,
  app,
  dialog,
  shell,
  fsp,
  path,
  getMainWindow: () => mainWindow,
  getBooksRoot,
  createId,
  sanitizeName,
  operationResult,
  operationError,
  sendBookProgress,
  makeBookProgress,
  confirmBookFileOperation,
  ensureEnoughSpace,
  getDirectorySize,
  pathExists,
  copyFile,
  copyFileWithProgress,
  copyDirectoryWithProgress,
  createZipPackageWithProgress,
  extractZipPackage,
  getZipUncompressedSize,
  createBlankBookPage,
  createProgressMapPage,
  createPdfPages,
  getPdfInfo,
  generateFirstPageCover,
  readRegistry,
  upsertRegistryItem,
  removeRegistryItem,
  findBook,
  makeRegistryItem,
  readBookJson,
  writeBookJson,
  validateBookFolder,
  validateBookData,
  pruneUnusedBookAssets,
  rewriteRelativeAssetPaths,
  // Made further down (it needs PowerPoint); only used once the app runs.
  getPresentations: () => presentationService,
  constants: {
    BOOK_JSON_FILE,
    BOOK_PACKAGE_EXTENSION
  }
});
registerLicenseIpc(ipcMain);
registerOpenedFilesIpc(ipcMain);
// macOS hands files over with an event instead of the command line.
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (addOpenedFiles(topicFilePaths([filePath]))) announceOpenedFiles();
});
registerSecureFeatureIpc(ipcMain);
registerUpdateIpc({ ipcMain, updateService });

// Presentations: the teacher's PowerPoint files, played and edited through Microsoft PowerPoint.
const { spawn } = require('child_process');
const { createPowerPointService } = require('./main/powerpoint-service');
const { createPresentationService } = require('./main/presentation-service');
const { registerPresentationIpc } = require('./main/presentation-ipc');
const powerPoint = createPowerPointService({ app, fsp, path, spawn, execFileText });
const presentationService = createPresentationService({ app, fsp, path, pathExists, createId, sanitizeName, powerPoint });
const presentationIpc = registerPresentationIpc({
  ipcMain,
  dialog,
  fsp,
  path,
  app,
  getMainWindow: () => mainWindow,
  presentations: presentationService,
  powerPoint,
  operationResult,
  operationError
});
// Never leave a slideshow attached to a window that is closing.
let presentationsShutDown = false;
app.on('before-quit', (event) => {
  if (presentationsShutDown) return;
  event.preventDefault();
  presentationsShutDown = true;
  Promise.resolve()
    .then(() => presentationIpc.stop())
    .then(() => powerPoint.shutdown())
    .catch(() => undefined)
    .finally(() => app.quit());
});
app.on('browser-window-created', (_event, win) => {
  win.on('close', (event) => {
    if (win !== mainWindow || !presentationIpc.isPlaying()) return;
    event.preventDefault();
    presentationIpc.stop().catch(() => undefined).finally(() => {
      if (!win.isDestroyed()) win.close();
    });
  });
});

const { contextBridge, ipcRenderer, webFrame } = require('electron');

try {
  webFrame.setZoomFactor(1);
  webFrame.setVisualZoomLevelLimits(1, 1);
} catch {
  // Keep preload resilient if Electron changes zoom APIs.
}

window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && ['+', '-', '=', '0'].includes(event.key)) {
    event.preventDefault();
  }
}, { capture: true });

window.addEventListener('wheel', (event) => {
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
  }
}, { passive: false, capture: true });

contextBridge.exposeInMainWorld('electronAPI', {
  getLicenseStatus: () => ipcRenderer.invoke('get-license-status'),
  requestLicense: () => ipcRenderer.invoke('request-license'),
  enterLicenseContent: (content) => ipcRenderer.invoke('enter-license-content', String(content ?? '')),
  runSecureFeature: (featureName, input) => ipcRenderer.invoke('run-secure-feature', String(featureName ?? ''), input ?? {}),
  openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', String(url ?? '')),
  openExternalLink: (url) => ipcRenderer.invoke('open-external-link', String(url ?? '')),
  toggleAppFullscreen: () => ipcRenderer.invoke('app:toggle-fullscreen'),
  setAppFullscreen: (active) => ipcRenderer.invoke('app:set-fullscreen', !!active),
  isAppFullscreen: () => ipcRenderer.invoke('app:is-fullscreen'),
  capturePageScreenshot: (input) => ipcRenderer.invoke('app:capture-page-screenshot', input ?? {}),
  saveHtmlAsPdf: (input) => ipcRenderer.invoke('app:save-html-as-pdf', input ?? {}),
  confirmBookUnsavedChanges: (input) => ipcRenderer.invoke('books:confirm-unsaved-changes', input ?? {}),
  getBookRegistry: () => ipcRenderer.invoke('books:get-registry'),
  saveBookCover: (input) => ipcRenderer.invoke('books:save-cover', input ?? {}),
  getBookStorageLocation: () => ipcRenderer.invoke('books:get-storage-location'),
  chooseBookStorageLocation: () => ipcRenderer.invoke('books:choose-storage-location'),
  useDefaultBookStorageLocation: () => ipcRenderer.invoke('books:use-default-storage-location'),
  openBookStorageLocation: () => ipcRenderer.invoke('books:open-storage-location'),
  createEmptyBook: (input) => ipcRenderer.invoke('books:create-empty', input ?? {}),
  createBookFromPdf: (input) => ipcRenderer.invoke('books:create-from-pdf', input ?? {}),
  replaceBookMainPdf: (input) => ipcRenderer.invoke('books:replace-main-pdf', input ?? {}),
  addBookWorkbookFromPdf: (input) => ipcRenderer.invoke('books:add-workbook-from-pdf', input ?? {}),
  replaceBookWorkbookPdf: (input) => ipcRenderer.invoke('books:replace-workbook-pdf', input ?? {}),
  insertBookPdfPages: (input) => ipcRenderer.invoke('books:insert-pdf-pages', input ?? {}),
  importBookFolder: () => ipcRenderer.invoke('books:import-folder'),
  exportBookToDesktop: (input) => ipcRenderer.invoke('books:export-to-desktop', input ?? {}),
  copyBook: (input) => ipcRenderer.invoke('books:copy', input ?? {}),
  combineBooks: (input) => ipcRenderer.invoke('books:combine', input ?? {}),
  deleteBook: (input) => ipcRenderer.invoke('books:delete', input ?? {}),
  cleanupBookStorage: (input) => ipcRenderer.invoke('books:cleanup-storage', input ?? {}),
  readBook: (input) => ipcRenderer.invoke('books:read', input ?? {}),
  saveBook: (input) => ipcRenderer.invoke('books:save', input ?? {}),
  readBookAnnotations: (input) => ipcRenderer.invoke('books:read-annotations', input ?? {}),
  saveBookAnnotations: (input) => ipcRenderer.invoke('books:save-annotations', input ?? {}),
  addBookAsset: (input) => ipcRenderer.invoke('books:add-asset', input ?? {}),
  saveBookAssetData: (input) => ipcRenderer.invoke('books:save-asset-data', input ?? {}),
  saveBookAudioRecording: (input) => ipcRenderer.invoke('books:save-audio-recording', input ?? {}),
  saveBookTopicSnapshot: (input) => ipcRenderer.invoke('books:save-topic-snapshot', input ?? {}),
  getAiSpeakingRuntimeStatus: (input) => ipcRenderer.invoke('ai-speaking:get-runtime-status', input ?? {}),
  aiSpeakingSaveApiKey: (input) => ipcRenderer.invoke('ai-speaking:save-api-key', input ?? {}),
  aiSpeakingClearApiKey: () => ipcRenderer.invoke('ai-speaking:clear-api-key'),
  aiSpeakingTranscribeAudio: (input) => ipcRenderer.invoke('ai-speaking:transcribe-audio', input ?? {}),
  aiSpeakingGenerateResponse: (input) => ipcRenderer.invoke('ai-speaking:generate-response', input ?? {}),
  aiSpeakingGenerateSessionFeedback: (input) => ipcRenderer.invoke('ai-speaking:generate-session-feedback', input ?? {}),
  aiSpeakingGenerateClosingFeedback: (input) => ipcRenderer.invoke('ai-speaking:generate-closing-feedback', input ?? {}),
  aiSpeakingSynthesizeSpeech: (input) => ipcRenderer.invoke('ai-speaking:synthesize-speech', input ?? {}),
  aiTopicGetStatus: () => ipcRenderer.invoke('ai-topic:get-status'),
  aiTopicSaveApiKey: (input) => ipcRenderer.invoke('ai-topic:save-api-key', input ?? {}),
  aiTopicClearApiKey: (input) => ipcRenderer.invoke('ai-topic:clear-api-key', input ?? {}),
  aiTopicGenerateDraft: (input) => ipcRenderer.invoke('ai-topic:generate-draft', input ?? {}),
  aiTopicGenerateImage: (input) => ipcRenderer.invoke('ai-topic:generate-image', input ?? {}),
  aiTopicCheckKey: (input) => ipcRenderer.invoke('ai-topic:check-key', input ?? {}),
  aiTopicCancel: (input) => ipcRenderer.invoke('ai-topic:cancel', input ?? {}),
  exportTopicsFolder: (input) => ipcRenderer.invoke('topics:export-folder', input ?? {}),
  /** Topic files (.noprep) the teacher double-clicked: [{ name, text } | { name, error }]. */
  takeOpenedFiles: () => ipcRenderer.invoke('app:take-opened-files'),
  onFilesOpened: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:files-opened', listener);
    return () => ipcRenderer.removeListener('app:files-opened', listener);
  },
  driveBackupGetStatus: () => ipcRenderer.invoke('drive-backup:get-status'),
  driveBackupLink: () => ipcRenderer.invoke('drive-backup:link'),
  driveBackupCancelLink: () => ipcRenderer.invoke('drive-backup:cancel-link'),
  driveBackupPlan: (input) => ipcRenderer.invoke('drive-backup:plan', input ?? {}),
  driveBackupUploadTopic: (input) => ipcRenderer.invoke('drive-backup:upload-topic', input ?? {}),
  driveBackupRemoveTopic: (input) => ipcRenderer.invoke('drive-backup:remove-topic', input ?? {}),
  driveBackupFinish: () => ipcRenderer.invoke('drive-backup:finish'),
  driveBackupUnlink: () => ipcRenderer.invoke('drive-backup:unlink'),
  driveBackupSetSharing: (input) => ipcRenderer.invoke('drive-backup:set-sharing', input ?? {}),
  // What a running AI request is waiting for ({ requestId, kind, ... }); returns the unsubscribe.
  onAiTopicStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('ai-topic:status', listener);
    return () => ipcRenderer.removeListener('ai-topic:status', listener);
  },
  getBookAssetUrl: (bookId, relativePath) => ipcRenderer.sendSync('books:get-asset-url', String(bookId ?? ''), String(relativePath ?? '')),
  getBookAssetFileUrl: (bookId, relativePath) => ipcRenderer.sendSync('books:get-asset-file-url', String(bookId ?? ''), String(relativePath ?? '')),
  getBookAssetBytes: (bookId, relativePath) => ipcRenderer.invoke('books:get-asset-bytes', String(bookId ?? ''), String(relativePath ?? '')),
  onBookOperationProgress: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('books:progress', listener);
    return () => ipcRenderer.removeListener('books:progress', listener);
  },
  onLayoutChanged: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = () => callback();
    ipcRenderer.on('layout-changed', listener);
    return () => ipcRenderer.removeListener('layout-changed', listener);
  },
  presentations: {
    status: () => ipcRenderer.invoke('presentations:status'),
    list: () => ipcRenderer.invoke('presentations:list'),
    importFiles: () => ipcRenderer.invoke('presentations:import'),
    createBlank: (title) => ipcRenderer.invoke('presentations:create-blank', { title: String(title ?? '') }),
    rename: (id, title) => ipcRenderer.invoke('presentations:rename', { id: String(id ?? ''), title: String(title ?? '') }),
    remove: (id) => ipcRenderer.invoke('presentations:delete', { id: String(id ?? '') }),
    thumbnail: (id) => ipcRenderer.invoke('presentations:thumbnail', { id: String(id ?? '') }),
    edit: (id) => ipcRenderer.invoke('presentations:edit', { id: String(id ?? '') }),
    release: (id) => ipcRenderer.invoke('presentations:release', { id: String(id ?? '') }),
    play: (id, rect, slide) => ipcRenderer.invoke('presentations:play', { id: String(id ?? ''), rect, slide: Number(slide) || 1 }),
    move: (rect) => ipcRenderer.invoke('presentations:move', { rect }),
    command: (command, slide, tool) => ipcRenderer.invoke('presentations:command', { command: String(command ?? ''), slide: Number(slide) || 0, tool: String(tool ?? '') }),
    warm: () => ipcRenderer.invoke('presentations:warm'),
    state: () => ipcRenderer.invoke('presentations:state'),
    snapshot: (width) => ipcRenderer.invoke('presentations:snapshot', { width: Number(width) || 1280 }),
    deckSlidePictures: (id, from, to) => ipcRenderer.invoke('presentations:deck-slide-pictures', { id: String(id ?? ''), from: Number(from) || 1, to: Number(to) || 1 }),
    slidePictures: (from, to) => ipcRenderer.invoke('presentations:slide-pictures', { from: Number(from) || 1, to: Number(to) || 1 }),
    stop: () => ipcRenderer.invoke('presentations:stop'),
    // An added .html file: hands its text to the desktop app, which answers its private address.
    serveHtml: (id, html) => ipcRenderer.invoke('presentations:serve-html', { id: String(id ?? ''), html: String(html ?? '') }),
    onChanged: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = () => callback();
      ipcRenderer.on('presentations:changed', listener);
      return () => ipcRenderer.removeListener('presentations:changed', listener);
    }
  },
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('app:update-status', listener);
    return () => ipcRenderer.removeListener('app:update-status', listener);
  }
});

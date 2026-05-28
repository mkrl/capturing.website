import './style.css'

const DIRECTORY_DB_NAME = 'recorder-directory-permissions'
const DIRECTORY_DB_STORE = 'handles'
const LAST_DIRECTORY_KEY = 'last-directory'
const LAST_STORAGE_KIND_KEY = 'recorder-last-storage-kind'
const RECORDING_MANIFEST_EXTENSION = '.recordthing'
const LEGACY_RECORDING_MANIFEST_EXTENSION = '.manifest.json'

type AppMode = 'setup' | 'ready' | 'recording' | 'processing'
type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
type FinalFormat =
  | 'mp4-avc'
  | 'mp4-avc-opus'
  | 'mp4-hevc'
  | 'mp4-hevc-opus'
  | 'mp4-av1'
  | 'mp4-av1-opus'
  | 'webm-av1'
  | 'webm-vp9'
  | 'webm-vp8'
  | 'mkv-avc'
  | 'mkv-hevc'
  | 'mkv-av1'
  | 'ivf-vp8'
type StorageKind = 'local' | 'opfs'

type RecordingStatus = 'recording' | 'finished' | 'processed'

type RecordingManifest = {
  id: string
  createdAt: string
  status: RecordingStatus
  screenFile: string
  cameraFile?: string
  processedFile?: string
  microphone?: boolean
  screen: {
    width: number
    height: number
    frameRate: number
  }
  camera?: {
    width: number
    height: number
    frameRate: number
  }
}

type RecordingListItem = RecordingManifest & {
  totalSize: number
}

type FormatDef = { label: string; extension: string; videoCodec: string; audioCodec: string | null }

const finalFormats: Record<FinalFormat, FormatDef> = {
  'mp4-hevc': { label: 'MP4 · H.265', extension: 'mp4', videoCodec: 'hev1.1.6.L93.B0', audioCodec: 'mp4a.40.2' },
  'mp4-avc': { label: 'MP4 · H.264', extension: 'mp4', videoCodec: 'avc1.42002a', audioCodec: 'mp4a.40.2' },
  'mp4-avc-opus': { label: 'MP4 · H.264 + Opus', extension: 'mp4', videoCodec: 'avc1.42002a', audioCodec: 'opus' },
  'mp4-av1-opus': { label: 'MP4 · AV1 + Opus', extension: 'mp4', videoCodec: 'av01.0.08M.08', audioCodec: 'opus' },
  'mp4-hevc-opus': { label: 'MP4 · H.265 + Opus', extension: 'mp4', videoCodec: 'hev1.1.6.L93.B0', audioCodec: 'opus' },
  'mp4-av1': { label: 'MP4 · AV1', extension: 'mp4', videoCodec: 'av01.0.08M.08', audioCodec: 'mp4a.40.2' },
  'webm-av1': { label: 'WebM · AV1', extension: 'webm', videoCodec: 'av01.0.08M.08', audioCodec: 'opus' },
  'webm-vp9': { label: 'WebM · VP9', extension: 'webm', videoCodec: 'vp09.00.50.08', audioCodec: 'opus' },
  'webm-vp8': { label: 'WebM · VP8', extension: 'webm', videoCodec: 'vp8', audioCodec: 'opus' },
  'mkv-avc': { label: 'MKV · H.264', extension: 'mkv', videoCodec: 'avc1.42002a', audioCodec: 'opus' },
  'mkv-hevc': { label: 'MKV · H.265', extension: 'mkv', videoCodec: 'hev1.1.6.L93.B0', audioCodec: 'opus' },
  'mkv-av1': { label: 'MKV · AV1', extension: 'mkv', videoCodec: 'av01.0.08M.08', audioCodec: 'opus' },
  'ivf-vp8': { label: 'IVF · VP8 (no audio)', extension: 'ivf', videoCodec: 'vp8', audioCodec: null },
}

type RecorderMessage =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'stopped'; frameCounts: Record<string, number> }

type ProcessorMessage =
  | { type: 'preview'; bitmap: ImageBitmap }
  | { type: 'processed'; fileName: string }
  | { type: 'progress'; value: number }
  | { type: 'error'; message: string }

type ActiveRecording = {
  id: string
  manifest: RecordingManifest
  pipeline: 'webcodecs' | 'mediarecorder'
  worker?: Worker
  screenStream: MediaStream
  cameraStream?: MediaStream
  microphoneStream?: MediaStream
  readers: Array<ReadableStreamDefaultReader<VideoFrame> | ReadableStreamDefaultReader<AudioData>>
  fallbackPumps?: RecordingPump[]
  mediaRecorders?: MediaRecorderFileWriter[]
  startedAt: number
}

type RecordingPump = {
  stop(): void
}

type MediaRecorderFileWriter = {
  recorder: MediaRecorder
  writable: FileSystemWritableFileStream
  pending: Promise<void>
}

type PreparedCapture = {
  screenStream: MediaStream
  cameraStream?: MediaStream
  microphoneStream?: MediaStream
  screenTrack: MediaStreamTrack
  cameraTrack?: MediaStreamTrack
  microphoneTrack?: MediaStreamTrack
  screenSettings: MediaTrackSettings
  cameraSettings?: MediaTrackSettings
}

const cornerLabels: Record<Corner, string> = {
  'top-left': 'Top left',
  'top-right': 'Top right',
  'bottom-left': 'Bottom left',
  'bottom-right': 'Bottom right',
}

const state = {
  mode: 'setup' as AppMode,
  directory: undefined as FileSystemDirectoryHandle | undefined,
  directoryName: '',
  storageKind: undefined as StorageKind | undefined,
  savedDirectory: undefined as FileSystemDirectoryHandle | undefined,
  cameraEnabled: true,
  microphoneEnabled: true,
  preparedCapture: undefined as PreparedCapture | undefined,
  recording: undefined as ActiveRecording | undefined,
  pipWindow: null as Window | null,
  recordings: [] as RecordingListItem[],
  selectedRecordingId: '',
  selectedCorner: 'bottom-right' as Corner,
  selectedFormat: 'mp4-avc' as FinalFormat,
  supportedFormats: new Set<FinalFormat>(),
  includeCamera: true,
  status: 'Checking saved folder permission...',
  error: '',
  processingProgress: 0,
}

const app = document.querySelector<HTMLDivElement>('#app')

if (!app) {
  throw new Error('Missing #app root')
}

const root = app

render()
registerFileLaunchConsumer()
registerServiceWorker()
void restoreSavedDirectoryOnLoad()
void detectSupportedFormats()
void primeCameraAndMicrophonePermissions()

function render() {
  root.innerHTML = `
    <main class="shell">
      <aside class="sidebar">
        <div class="brand">
          <p class="eyebrow">Web-native capture</p>
          <h1>Recorder</h1>
          <p>A local-first screen recorder for recoverable, file-system-backed captures.</p>
        </div>
        <section class="status-panel" aria-live="polite">
          <div>
            <span class="label">Storage</span>
            <strong>${state.directoryName || 'Not selected'}</strong>
            ${renderStorageSwitchActions()}
          </div>
          <div>
            <span class="label">Status</span>
            <p>${state.error || state.status}</p>
          </div>
          <div class="meter ${state.processingProgress ? 'is-active' : ''}" aria-label="Processing progress">
            <span style="width: ${Math.round(state.processingProgress * 100)}%"></span>
          </div>
          ${state.error ? '<span class="status-kind error">Error</span>' : '<span class="status-kind">Ready</span>'}
        </section>
      </aside>
      <section class="workspace">
        ${renderMode()}
      </section>
    </main>
  `

  bindEvents()
}

function renderStorageSwitchActions() {
  if (!state.directory) {
    return ''
  }

  const actions = [
    supportsLocalFileSystem()
      ? '<button id="choose-folder" class="text-button" type="button">Select local folder</button>'
      : '',
    state.storageKind !== 'opfs' && supportsOPFS()
      ? '<button id="choose-opfs" class="text-button" type="button">Use browser private storage</button>'
      : '',
  ].filter(Boolean)

  return actions.length ? `<div class="storage-switch-actions">${actions.join('')}</div>` : ''
}

function getStorageDisplayName(kind: StorageKind, handle: FileSystemDirectoryHandle) {
  return kind === 'opfs' ? 'Browser private storage' : handle.name
}

async function openPipWindow() {
  if (!supportsDocumentPictureInPicture() || state.pipWindow) {
    return
  }

  try {
    const pip = await window.documentPictureInPicture.requestWindow({ width: 300, height: 300, preferInitialWindowPlacement: true })

    const allCSS = [...document.styleSheets]
      .map((sheet) => {
        try {
          return [...sheet.cssRules].map((rule) => rule.cssText).join('\n')
        } catch {
          return ''
        }
      })
      .filter(Boolean)
      .join('\n')
    const style = document.createElement('style')
    style.textContent = allCSS
    pip.document.head.appendChild(style)

    const container = pip.document.createElement('div')
    container.id = 'pip-root'
    pip.document.body.appendChild(container)

    state.pipWindow = pip
    pip.onpagehide = () => {
      state.pipWindow = null
      render()
    }

    renderPipWindowContent()
    render()
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to open floating recorder window.')
  }
}

function renderPipWindowContent() {
  const pip = state.pipWindow
  const container = pip?.document.getElementById('pip-root')
  if (!pip || !container) return

  const isRecording = Boolean(state.recording)
  const cameraStream = state.preparedCapture?.cameraStream ?? state.recording?.cameraStream

  container.innerHTML = renderRecorderPreviewMarkup({
    rootClass: 'floating-recorder',
    videoId: 'pip-camera-video',
    buttonId: 'pip-record-toggle',
    isRecording,
    hasCamera: Boolean(cameraStream),
  })

  const video = pip.document.getElementById('pip-camera-video') as HTMLVideoElement | null
  if (video && cameraStream) {
    video.srcObject = cameraStream
  }

  pip.document.getElementById('pip-record-toggle')?.addEventListener('click', () => {
    if (state.recording) {
      void stopRecording()
    } else {
      void startRecording()
    }
  })
}

function closePipWindow() {
  if (state.pipWindow) {
    state.pipWindow.close()
    state.pipWindow = null
  }
}

function renderRecorderPreviewMarkup(options: {
  rootClass: string
  videoId: string
  buttonId: string
  isRecording: boolean
  hasCamera: boolean
}) {
  return `
    <div class="${options.rootClass} ${options.isRecording ? 'is-recording' : ''}">
      ${options.hasCamera
        ? `<video id="${options.videoId}" autoplay muted playsinline></video>`
        : '<div class="floating-camera-placeholder">NO CAM</div>'}
      <button class="record-toggle" id="${options.buttonId}" type="button" aria-label="${options.isRecording ? 'Stop recording' : 'Start recording'}">
        <span></span>
      </button>
    </div>
  `
}

function renderMode() {
  if (state.mode === 'setup') {
    const localFileSystemSupported = supportsLocalFileSystem()
    const opfsSupported = supportsOPFS()

    return `
      <section class="panel action-panel">
        <h2>Start with storage permission</h2>
        <p>The app stores screen and camera tracks as separate compressed append-only WebM files plus a manifest. Reopen the same folder later to process interrupted recordings.</p>
        ${
          localFileSystemSupported
            ? `<div class="storage-options">
                <button id="choose-folder" class="primary">Choose local recording folder</button>
                <button id="choose-opfs" class="secondary" ${opfsSupported ? '' : 'disabled'}>Use browser private storage</button>
              </div>`
            : `<div class="storage-options storage-options-opfs-only">
                <button id="choose-opfs" class="primary" ${opfsSupported ? '' : 'disabled'}>Use browser private storage</button>
                <p class="storage-hint">Local folder access is not supported in this browser, so recordings will be stored in this site's private browser storage.</p>
              </div>`
        }
        ${
          state.savedDirectory
            ? `<button id="restore-folder" class="primary" type="button">Use last folder <em>${state.savedDirectory.name}</em></button>`
            : ''
        }
        ${opfsSupported ? '' : '<p class="storage-hint">This browser does not support OPFS storage either.</p>'}
      </section>
    `
  }

  if (state.mode === 'recording') {
    const cameraStream = state.preparedCapture?.cameraStream ?? state.recording?.cameraStream
    const isRecording = Boolean(state.recording)

    return `
      <section class="panel recorder-grid prepared-recorder-grid">
        <div>
          <h2>${isRecording ? 'Recording in progress' : 'Ready to record'}</h2>
          <p>${
            isRecording
              ? 'Screen, camera, and microphone tracks are being encoded in a worker and flushed to disk.'
              : 'Screen sharing is active. Use the record button below, or open the floating controls.'
          }</p>
          ${isRecording ? '<div class="recording-dot"><span></span> Live</div><br/>' : ''}
          ${!isRecording ? '<button id="reshare-screen" class="secondary mb" type="button">Reshare screen</button>' : ''}
          ${supportsDocumentPictureInPicture()
            ? `<button id="open-pip-controls" class="secondary" type="button" ${state.pipWindow ? 'disabled' : ''}>
                ${state.pipWindow ? 'Floating controls open' : 'Open floating controls'}
              </button>`
            : ''}
        </div>
        <div class="prepared-preview-panel">
          ${renderRecorderPreviewMarkup({
            rootClass: 'floating-recorder inline-recorder',
            videoId: 'inline-camera-preview',
            buttonId: 'inline-record-toggle',
            isRecording,
            hasCamera: Boolean(cameraStream),
          })}
        </div>
      </section>
    `
  }

  if (state.mode === 'processing') {
    const selected = getSelectedRecording()

    return `
      <section class="panel processing-grid">
        <div>
          <h2>Processing</h2>
          <p>Select how the camera feed should be composited into the final screen video.</p>
          <label class="check">
            <input id="include-camera" type="checkbox" ${state.includeCamera ? 'checked' : ''} ${selected?.cameraFile ? '' : 'disabled'}>
            Include camera feed
          </label>
          <div class="corner-grid">
            ${Object.entries(cornerLabels)
              .map(
                ([value, label]) => `
                  <button class="corner ${state.selectedCorner === value ? 'selected' : ''}" data-corner="${value}" type="button">${label}</button>
                `,
              )
              .join('')}
          </div>
          <label class="field">
            <span>Final format</span>
            <select id="final-format">
              ${(Object.entries(finalFormats) as [FinalFormat, FormatDef][])
                .filter(([key]) => state.supportedFormats.size === 0 || state.supportedFormats.has(key))
                .map(
                  ([value, format]) => `
                    <option value="${value}" ${state.selectedFormat === value ? 'selected' : ''}>${format.label}</option>
                  `,
                )
                .join('')}
            </select>
          </label>
          <button id="process-video" class="primary">Render final video</button>
          <button id="back-to-ready" class="secondary">Back</button>
        </div>
        <canvas id="preview-canvas" width="960" height="540"></canvas>
      </section>
    `
  }

  return `
    <section class="panel controls">
      <button id="start-recording" class="primary start-recording-button">Start</button>
      <div class="controls-options">
        <label class="check">
          <input id="camera-enabled" type="checkbox" ${state.cameraEnabled ? 'checked' : ''}>
          Capture separate camera feed
        </label>
        <label class="check">
          <input id="microphone-enabled" type="checkbox" ${state.microphoneEnabled ? 'checked' : ''}>
          Record microphone voiceover
        </label>
      </div>
    </section>

    <section class="panel">
      <div class="section-heading">
        <h2>Recordings</h2>
        <button id="refresh-recordings" class="secondary">Refresh folder</button>
      </div>
      ${renderRecordings()}
    </section>
  `
}

function renderRecordings() {
  if (!state.recordings.length) {
    return '<p class="empty">No manifests found yet. Finished and interrupted recordings will appear here.</p>'
  }

  return `
    <div class="recordings">
      ${state.recordings
        .map(
          (recording) => `
            <article class="recording-card ${state.selectedRecordingId === recording.id ? 'selected' : ''}">
              <div>
                <strong>${recording.id}</strong>
                <span>${recording.status} · ${formatFileSize(recording.totalSize)}${recording.cameraFile ? ' · camera captured' : ''}${recording.microphone ? ' · microphone captured' : ''}</span>
              </div>
              <div class="recording-card-actions">
                <button class="secondary select-recording" data-recording-id="${recording.id}">Process</button>
                <button class="danger delete-recording" data-recording-id="${recording.id}" title="Delete all files for this recording">Delete</button>
              </div>
            </article>
          `,
        )
        .join('')}
    </div>
  `
}

function bindEvents() {
  document.querySelector<HTMLButtonElement>('#choose-folder')?.addEventListener('click', chooseFolder)
  document.querySelector<HTMLButtonElement>('#choose-opfs')?.addEventListener('click', chooseOPFSStorage)
  document.querySelector<HTMLButtonElement>('#restore-folder')?.addEventListener('click', restoreSavedDirectory)
  document.querySelector<HTMLButtonElement>('#start-recording')?.addEventListener('click', prepareRecording)
  document.querySelector<HTMLButtonElement>('#reshare-screen')?.addEventListener('click', prepareRecording)
  document.querySelector<HTMLButtonElement>('#stop-recording')?.addEventListener('click', stopRecording)
  document.querySelector<HTMLButtonElement>('#open-pip-controls')?.addEventListener('click', () => void openPipWindow())
  document.querySelector<HTMLButtonElement>('#inline-record-toggle')?.addEventListener('click', () => {
    if (state.recording) {
      void stopRecording()
    } else {
      void startRecording()
    }
  })
  document.querySelector<HTMLButtonElement>('#back-to-ready')?.addEventListener('click', () => setMode('ready'))
  document.querySelector<HTMLButtonElement>('#process-video')?.addEventListener('click', processSelectedRecording)
  document.querySelector<HTMLInputElement>('#camera-enabled')?.addEventListener('change', (event) => {
    state.cameraEnabled = (event.currentTarget as HTMLInputElement).checked
  })
  document.querySelector<HTMLInputElement>('#microphone-enabled')?.addEventListener('change', (event) => {
    state.microphoneEnabled = (event.currentTarget as HTMLInputElement).checked
  })
  document.querySelector<HTMLInputElement>('#include-camera')?.addEventListener('change', (event) => {
    state.includeCamera = (event.currentTarget as HTMLInputElement).checked
    void requestPreview()
  })
  document.querySelector<HTMLSelectElement>('#final-format')?.addEventListener('change', (event) => {
    state.selectedFormat = (event.currentTarget as HTMLSelectElement).value as FinalFormat
  })

  document.querySelectorAll<HTMLButtonElement>('.corner').forEach((button) => {
    button.addEventListener('click', () => {
      state.selectedCorner = button.dataset.corner as Corner
      render()
      void requestPreview()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('.select-recording').forEach((button) => {
    button.addEventListener('click', () => {
      state.selectedRecordingId = button.dataset.recordingId || ''
      state.includeCamera = Boolean(getSelectedRecording()?.cameraFile)
      setMode('processing')
      void requestPreview()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('.delete-recording').forEach((button) => {
    button.addEventListener('click', () => void deleteRecording(button.dataset.recordingId || ''))
  })

  const inlinePreview = document.querySelector<HTMLVideoElement>('#inline-camera-preview')
  if (inlinePreview) {
    const stream = state.preparedCapture?.cameraStream ?? state.recording?.cameraStream
    if (stream) inlinePreview.srcObject = stream
  }

  renderPipWindowContent()
}

function registerFileLaunchConsumer() {
  if (!window.launchQueue) {
    return
  }

  window.launchQueue.setConsumer((params) => {
    const manifestHandle = params.files.find((file) => isRecordingManifestFileName(file.name))
    if (!manifestHandle) {
      return
    }

    void openLaunchedRecordingManifest(manifestHandle)
  })
}

async function openLaunchedRecordingManifest(handle: FileSystemFileHandle) {
  clearMessages()

  try {
    const manifest = JSON.parse(await (await handle.getFile()).text()) as RecordingManifest
    upsertRecordingManifest(manifest)
    state.selectedRecordingId = manifest.id
    state.includeCamera = Boolean(manifest.cameraFile)

    if (!state.directory) {
      setMode('setup')
      setStatus(`Opened ${handle.name}. Select its recording folder to process the media files.`)
      return
    }

    setMode('processing')
    setStatus(`Opened ${handle.name}.`)
    await requestPreview()
  } catch (error) {
    setError(error instanceof Error ? error.message : `Could not open ${handle.name}.`)
  }
}

function upsertRecordingManifest(manifest: RecordingManifest) {
  const existingIndex = state.recordings.findIndex((recording) => recording.id === manifest.id)
  const item: RecordingListItem = {
    ...manifest,
    totalSize: existingIndex >= 0 ? state.recordings[existingIndex].totalSize : 0,
  }

  if (existingIndex >= 0) {
    state.recordings[existingIndex] = item
    return
  }

  state.recordings = [item, ...state.recordings].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return
  }

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('Service worker registration failed:', error)
    })
  })
}

async function chooseFolder() {
  clearMessages()

  if (!supportsLocalFileSystem()) {
    setError('This browser does not support local folder access. Use browser private storage instead.')
    return
  }

  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
    let status = 'Folder permission granted. Ready to record or process existing captures.'

    try {
      await persistDirectoryHandle(handle)
    } catch (error) {
      status = 'Folder permission granted, but this browser could not remember it for next time.'
      console.warn(error)
    }

    await applyDirectoryHandle(handle, 'local', status)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Folder access was not granted.')
  }
}

async function chooseOPFSStorage() {
  clearMessages()

  await applyOPFSStorage('Using browser private storage. Recordings are stored privately for this site.')
}

async function applyOPFSStorage(status: string) {
  if (!supportsOPFS()) {
    setError('This browser does not support Origin Private File System storage.')
    return
  }

  try {
    const handle = await navigator.storage.getDirectory()
    await applyDirectoryHandle(handle, 'opfs', status)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Could not open browser private storage.')
  }
}

async function restoreSavedDirectoryOnLoad() {
  try {
    const lastStorageKind = loadPersistedStorageKind()
    const handle = supportsLocalFileSystem() ? await loadPersistedDirectoryHandle() : undefined
    state.savedDirectory = handle

    if (!supportsLocalFileSystem() && lastStorageKind === 'opfs') {
      await applyOPFSStorage('Restored browser private storage. Ready to record or process existing captures.')
      return
    }

    if (!handle) {
      setStatus('Choose local folder access or browser private storage to begin.')
      return
    }

    const permission = await handle.queryPermission({ mode: 'readwrite' })
    if (permission === 'granted') {
      await applyDirectoryHandle(handle, 'local', 'Restored saved folder permission. Ready to record or process existing captures.')
      return
    }

    setStatus('Use the last folder to continue, choose a new local folder, or use browser private storage.')
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Could not check saved folder permission.')
  }
}

async function restoreSavedDirectory() {
  clearMessages()

  if (!state.savedDirectory) {
    setError('No saved folder permission was found.')
    return
  }

  try {
    const permission = await state.savedDirectory.requestPermission({ mode: 'readwrite' })
    if (permission !== 'granted') {
      setError('Permission was not granted for the saved folder.')
      return
    }

    await applyDirectoryHandle(state.savedDirectory, 'local', 'Restored saved folder permission. Ready to record or process existing captures.')
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Could not restore saved folder permission.')
  }
}

async function applyDirectoryHandle(handle: FileSystemDirectoryHandle, kind: StorageKind, status: string) {
  state.directory = handle
  state.directoryName = getStorageDisplayName(kind, handle)
  state.storageKind = kind
  persistStorageKind(kind)
  if (kind === 'local') {
    state.savedDirectory = handle
  }
  await refreshRecordings()
  setMode('ready')
  setStatus(status)
}

function persistStorageKind(kind: StorageKind) {
  localStorage.setItem(LAST_STORAGE_KIND_KEY, kind)
}

function loadPersistedStorageKind(): StorageKind | undefined {
  const kind = localStorage.getItem(LAST_STORAGE_KIND_KEY)
  return kind === 'local' || kind === 'opfs' ? kind : undefined
}

async function persistDirectoryHandle(handle: FileSystemDirectoryHandle) {
  const db = await openDirectoryDb()

  try {
    await runObjectStoreRequest(db, 'readwrite', (store) => store.put(handle, LAST_DIRECTORY_KEY))
  } finally {
    db.close()
  }
}

async function loadPersistedDirectoryHandle() {
  const db = await openDirectoryDb()

  try {
    return await runObjectStoreRequest<FileSystemDirectoryHandle | undefined>(db, 'readonly', (store) =>
      store.get(LAST_DIRECTORY_KEY),
    )
  } finally {
    db.close()
  }
}

function openDirectoryDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DIRECTORY_DB_NAME, 1)

    request.onupgradeneeded = () => {
      request.result.createObjectStore(DIRECTORY_DB_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB.'))
  })
}

function runObjectStoreRequest<Result>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  callback: (store: IDBObjectStore) => IDBRequest<Result>,
) {
  return new Promise<Result>((resolve, reject) => {
    const transaction = db.transaction(DIRECTORY_DB_STORE, mode)
    const request = callback(transaction.objectStore(DIRECTORY_DB_STORE))

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed.'))
  })
}

async function prepareRecording() {
  clearMessages()

  if (!state.directory) {
    setError('Choose a writable folder before recording.')
    return
  }

  if (!supportsRecordingPipeline()) {
    setError('This browser needs Screen Capture plus either MediaStreamTrackProcessor/WebCodecs or MediaRecorder support.')
    return
  }

  let screenStream: MediaStream | undefined
  let cameraStream: MediaStream | undefined
  let microphoneStream: MediaStream | undefined

  try {
    cleanupPreparedCapture()

    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: false,
    })
    const screenTrack = screenStream.getVideoTracks()[0]
    const screenSettings = screenTrack.getSettings()

    let cameraTrack: MediaStreamTrack | undefined
    let cameraSettings: MediaTrackSettings | undefined
    let microphoneTrack: MediaStreamTrack | undefined

    if (state.cameraEnabled) {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
        audio: false,
      })
      cameraTrack = cameraStream.getVideoTracks()[0]
      cameraSettings = cameraTrack.getSettings()
    }

    if (state.microphoneEnabled) {
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      microphoneTrack = microphoneStream.getAudioTracks()[0]
    }

    state.preparedCapture = {
      screenStream,
      cameraStream,
      microphoneStream,
      screenTrack,
      cameraTrack,
      microphoneTrack,
      screenSettings,
      cameraSettings,
    }

    screenTrack.addEventListener(
      'ended',
      () => {
        if (!state.recording) {
          cleanupPreparedCapture()
          setStatus('Screen sharing ended before recording started.')
        }
      },
      { once: true },
    )

    setMode('recording')
    setStatus('Screen shared. Use the record button to start recording.')
  } catch (error) {
    screenStream?.getTracks().forEach((track) => track.stop())
    cameraStream?.getTracks().forEach((track) => track.stop())
    microphoneStream?.getTracks().forEach((track) => track.stop())
    closePipWindow()
    setError(error instanceof Error ? error.message : 'Unable to prepare recording.')
  }
}

async function startRecording() {
  clearMessages()

  if (!state.directory) {
    setError('Choose a writable folder before recording.')
    return
  }

  const capture = state.preparedCapture
  if (!capture) {
    setError('Share your screen before starting the recording.')
    return
  }

  try {
    const {
      screenStream,
      cameraStream,
      microphoneStream,
      screenTrack,
      cameraTrack,
      microphoneTrack,
      screenSettings,
      cameraSettings,
    } = capture
    const id = createRecordingId()
    const manifest: RecordingManifest = {
      id,
      createdAt: new Date().toISOString(),
      status: 'recording',
      screenFile: `${id}.screen.webm`,
      cameraFile: cameraTrack ? `${id}.camera.webm` : undefined,
      microphone: Boolean(microphoneTrack),
      screen: {
        width: screenSettings.width || 1920,
        height: screenSettings.height || 1080,
        frameRate: normalizeFrameRate(screenSettings.frameRate),
      },
      camera: cameraTrack
        ? {
            width: cameraSettings?.width || 1280,
            height: cameraSettings?.height || 720,
            frameRate: normalizeFrameRate(cameraSettings?.frameRate),
          }
        : undefined,
    }

    await writeManifest(manifest)

    if (!supportsTrackProcessorPipeline() && supportsWebCodecsPipeline()) {
      await startElementWebCodecsRecording(manifest, capture)
      return
    }

    if (!supportsTrackProcessorPipeline()) {
      await startMediaRecorderRecording(manifest, capture)
      return
    }

    const worker = new Worker(new URL('./recordingWorker.ts', import.meta.url), { type: 'module' })
    const screenFile = await state.directory.getFileHandle(manifest.screenFile, { create: true })
    const cameraFile = manifest.cameraFile ? await state.directory.getFileHandle(manifest.cameraFile, { create: true }) : undefined
    const ready = waitForRecorder(worker)
    worker.postMessage({
      type: 'start',
      streams: [
        {
          id: 'screen',
          fileHandle: screenFile,
          width: manifest.screen.width,
          height: manifest.screen.height,
          frameRate: manifest.screen.frameRate,
          audio: microphoneTrack
            ? {
                sampleRate: microphoneTrack.getSettings().sampleRate || 48000,
                numberOfChannels: microphoneTrack.getSettings().channelCount || 1,
              }
            : undefined,
        },
        ...(cameraFile && manifest.camera
          ? [
              {
                id: 'camera',
                fileHandle: cameraFile,
                width: manifest.camera.width,
                height: manifest.camera.height,
                frameRate: manifest.camera.frameRate,
              },
            ]
          : []),
      ],
    })

    await ready

    const readers = [
      pipeTrackToWorker(screenTrack, worker, 'screen'),
      ...(cameraTrack ? [pipeTrackToWorker(cameraTrack, worker, 'camera')] : []),
      ...(microphoneTrack ? [pipeAudioTrackToWorker(microphoneTrack, worker, 'screen')] : []),
    ]

    state.recording = {
      id,
      manifest,
      pipeline: 'webcodecs',
      worker,
      screenStream,
      cameraStream,
      microphoneStream,
      readers,
      startedAt: performance.now(),
    }
    state.preparedCapture = undefined
    screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
    setMode('recording')
    setStatus(`Recording ${id}. Keep this tab open for the most complete final header.`)
  } catch (error) {
    stopTracks()
    cleanupPreparedCapture()
    setError(error instanceof Error ? error.message : 'Unable to start recording.')
  }
}

async function startElementWebCodecsRecording(manifest: RecordingManifest, capture: PreparedCapture) {
  if (!state.directory) {
    throw new Error('No recording folder selected.')
  }

  const {
    screenStream,
    cameraStream,
    microphoneStream,
    screenTrack,
    cameraTrack,
    microphoneTrack,
  } = capture
  const worker = new Worker(new URL('./recordingWorker.ts', import.meta.url), { type: 'module' })
  const screenFile = await state.directory.getFileHandle(manifest.screenFile, { create: true })
  const cameraFile = manifest.cameraFile ? await state.directory.getFileHandle(manifest.cameraFile, { create: true }) : undefined
  const ready = waitForRecorder(worker)

  worker.postMessage({
    type: 'start',
    streams: [
      {
        id: 'screen',
        fileHandle: screenFile,
        width: manifest.screen.width,
        height: manifest.screen.height,
        frameRate: manifest.screen.frameRate,
        audio: microphoneTrack
          ? {
              sampleRate: microphoneTrack.getSettings().sampleRate || 48000,
              numberOfChannels: microphoneTrack.getSettings().channelCount || 1,
            }
          : undefined,
      },
      ...(cameraFile && manifest.camera
        ? [
            {
              id: 'camera',
              fileHandle: cameraFile,
              width: manifest.camera.width,
              height: manifest.camera.height,
              frameRate: manifest.camera.frameRate,
            },
          ]
        : []),
    ],
  })

  await ready

  const fallbackPumps = [
    await pipeVideoElementToWorker(screenTrack, worker, 'screen', manifest.screen.frameRate),
    ...(cameraTrack && manifest.camera
      ? [await pipeVideoElementToWorker(cameraTrack, worker, 'camera', manifest.camera.frameRate)]
      : []),
    ...(microphoneTrack ? [pipeAudioContextToWorker(microphoneTrack, worker, 'screen')] : []),
  ]

  state.recording = {
    id: manifest.id,
    manifest,
    pipeline: 'webcodecs',
    worker,
    screenStream,
    cameraStream,
    microphoneStream,
    readers: [],
    fallbackPumps,
    startedAt: performance.now(),
  }
  state.preparedCapture = undefined
  screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
  setMode('recording')
  setStatus(`Recording ${manifest.id} with WebCodecs fallback.`)
}

async function startMediaRecorderRecording(manifest: RecordingManifest, capture: PreparedCapture) {
  if (!state.directory) {
    throw new Error('No recording folder selected.')
  }

  const { screenStream, cameraStream, microphoneStream, screenTrack } = capture
  const screenFile = await state.directory.getFileHandle(manifest.screenFile, { create: true })
  const screenWritable = await screenFile.createWritable({ keepExistingData: false })
  const screenTracks = [
    ...screenStream.getVideoTracks(),
    ...(microphoneStream?.getAudioTracks() ?? []),
  ]
  const mediaRecorders = [
    createMediaRecorderFileWriter(new MediaStream(screenTracks), screenWritable),
  ]

  if (cameraStream && manifest.cameraFile) {
    const cameraFile = await state.directory.getFileHandle(manifest.cameraFile, { create: true })
    const cameraWritable = await cameraFile.createWritable({ keepExistingData: false })
    mediaRecorders.push(createMediaRecorderFileWriter(cameraStream, cameraWritable))
  }

  mediaRecorders.forEach((writer) => writer.recorder.start(1000))

  state.recording = {
    id: manifest.id,
    manifest,
    pipeline: 'mediarecorder',
    screenStream,
    cameraStream,
    microphoneStream,
    readers: [],
    mediaRecorders,
    startedAt: performance.now(),
  }
  state.preparedCapture = undefined
  screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
  setMode('recording')
  setStatus(`Recording ${manifest.id} with MediaRecorder fallback.`)
}

function createMediaRecorderFileWriter(stream: MediaStream, writable: FileSystemWritableFileStream): MediaRecorderFileWriter {
  const mimeType = getMediaRecorderMimeType()
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
  const writer: MediaRecorderFileWriter = {
    recorder,
    writable,
    pending: Promise.resolve(),
  }

  recorder.addEventListener('dataavailable', (event) => {
    if (!event.data.size) {
      return
    }

    writer.pending = writer.pending.then(() => writable.write(event.data)).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : 'Could not write MediaRecorder chunk.')
    })
  })

  return writer
}

async function stopMediaRecorderRecording(recording: ActiveRecording) {
  const mediaRecorders = recording.mediaRecorders ?? []

  try {
    await Promise.all(mediaRecorders.map(stopMediaRecorderFileWriter))
    stopTracks()

    recording.manifest.status = 'finished'
    await writeManifest(recording.manifest)
    await refreshRecordings()
    state.selectedRecordingId = recording.id
    state.includeCamera = Boolean(recording.manifest.cameraFile)
    state.recording = undefined
    closePipWindow()
    setMode('processing')
    setStatus('Recording finalized with MediaRecorder fallback. Choose the camera placement and render the final composition.')
    await requestPreview()
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to finalize MediaRecorder recording.')
  }
}

async function stopMediaRecorderFileWriter(writer: MediaRecorderFileWriter) {
  await new Promise<void>((resolve, reject) => {
    writer.recorder.addEventListener('stop', () => resolve(), { once: true })
    writer.recorder.addEventListener(
      'error',
      (event) => reject(event instanceof ErrorEvent ? event.error : new Error('MediaRecorder failed.')),
      { once: true },
    )

    if (writer.recorder.state === 'inactive') {
      resolve()
      return
    }

    writer.recorder.requestData()
    writer.recorder.stop()
  })

  await writer.pending
  await writer.writable.close()
}

function getMediaRecorderMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]

  return candidates.find((mimeType) => MediaRecorder.isTypeSupported(mimeType)) ?? ''
}

async function stopRecording() {
  const recording = state.recording

  if (!recording) {
    return
  }

  state.status = 'Stopping encoders and finalizing files...'
  render()

  if (recording.pipeline === 'mediarecorder') {
    await stopMediaRecorderRecording(recording)
    return
  }

  recording.fallbackPumps?.forEach((pump) => pump.stop())
  recording.readers.forEach((reader) => void reader.cancel())
  stopTracks()

  try {
    if (!recording.worker) {
      throw new Error('Recording worker is not available.')
    }
    const stopped = waitForStop(recording.worker)
    recording.worker.postMessage({ type: 'stop' })
    await stopped

    recording.manifest.status = 'finished'
    await writeManifest(recording.manifest)
    await refreshRecordings()
    state.selectedRecordingId = recording.id
    state.includeCamera = Boolean(recording.manifest.cameraFile)
    state.recording = undefined
    closePipWindow()
    setMode('processing')
    setStatus('Recording finalized. Choose the camera placement and render the final composition.')
    await requestPreview()
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to finalize recording.')
  }
}

async function deleteRecording(id: string) {
  if (!state.directory || !id) return

  const recording = state.recordings.find((r) => r.id === id)
  if (!recording) return

  clearMessages()

  const filesToDelete = [
    getRecordingManifestFileName(id),
    `${id}${LEGACY_RECORDING_MANIFEST_EXTENSION}`,
    recording.screenFile,
    recording.cameraFile,
    recording.processedFile,
  ].filter(Boolean) as string[]

  let deletedCount = 0

  for (const name of filesToDelete) {
    try {
      await state.directory.removeEntry(name)
      deletedCount++
    } catch {
      // File may not exist (e.g. aborted recording with no camera) — skip silently
    }
  }

  if (state.selectedRecordingId === id) {
    state.selectedRecordingId = ''
  }

  await refreshRecordings()
  setStatus(`Deleted ${deletedCount} file${deletedCount !== 1 ? 's' : ''} for recording ${id}.`)
}

async function refreshRecordings() {
  if (!state.directory) {
    return
  }

  const manifestFiles: Array<{ fileName: string; manifest: RecordingManifest }> = []
  const fileSizes = new Map<string, number>()

  for await (const [name, handle] of state.directory.entries()) {
    if (handle.kind === 'file') {
      try {
        const file = await handle.getFile()
        fileSizes.set(name, file.size)

        if (isRecordingManifestFileName(name)) {
          const manifest = JSON.parse(await file.text()) as RecordingManifest
          manifestFiles.push({ fileName: name, manifest })
        }
      } catch {
        setError(`Could not read ${handle.name}.`)
      }
    }
  }

  const manifests = manifestFiles.map(({ fileName, manifest }) => ({
    ...manifest,
    totalSize: getRecordingTotalSize(manifest, fileSizes, fileName),
  }))

  state.recordings = manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (!state.selectedRecordingId && state.recordings[0]) {
    state.selectedRecordingId = state.recordings[0].id
  }
  render()
}

function getRecordingTotalSize(manifest: RecordingManifest, fileSizes: Map<string, number>, manifestFileName: string) {
  const fileNames = new Set([
    manifestFileName,
    manifest.screenFile,
    manifest.cameraFile,
    manifest.processedFile,
  ].filter(Boolean) as string[])

  let totalSize = 0
  for (const name of fileNames) {
    totalSize += fileSizes.get(name) ?? 0
  }

  return totalSize
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIndex = 0

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unitIndex]}`
}

async function requestPreview() {
  const recording = getSelectedRecording()
  const canvas = document.querySelector<HTMLCanvasElement>('#preview-canvas')

  if (!recording || !state.directory || !canvas) {
    return
  }

  try {
    const screenHandle = await state.directory.getFileHandle(recording.screenFile)
    const cameraHandle = recording.cameraFile ? await state.directory.getFileHandle(recording.cameraFile) : undefined
    const worker = new Worker(new URL('./processingWorker.ts', import.meta.url), { type: 'module' })
    const bitmap = await new Promise<ImageBitmap>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ProcessorMessage>) => {
        if (event.data.type === 'preview') {
          resolve(event.data.bitmap)
          worker.terminate()
        }
        if (event.data.type === 'error') {
          reject(new Error(event.data.message))
          worker.terminate()
        }
      }
      worker.postMessage({
        type: 'preview',
        screenFile: screenHandle,
        cameraFile: cameraHandle,
        includeCamera: state.includeCamera,
        corner: state.selectedCorner,
      })
    })
    drawPreviewBitmap(bitmap)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to render preview.')
  }
}

async function processSelectedRecording() {
  const recording = getSelectedRecording()

  if (!recording || !state.directory) {
    setError('Select a recording first.')
    return
  }

  clearMessages()
  state.processingProgress = 0
  setStatus('Rendering the final composition with WebCodecs...')

  const format = finalFormats[state.selectedFormat]
  const outputFileName = `${recording.id}.composited.${state.includeCamera ? state.selectedCorner : 'screen-only'}.${format.extension}`
  const worker = new Worker(new URL('./processingWorker.ts', import.meta.url), { type: 'module' })
  const isOPFS = state.storageKind === 'opfs'

  // In OPFS mode write to a temp file; we'll read it back and download when done.
  const outputHandle = await state.directory.getFileHandle(
    isOPFS ? `${outputFileName}.tmp` : outputFileName,
    { create: true },
  )

  try {
    const screenHandle = await state.directory.getFileHandle(recording.screenFile)
    const cameraHandle = recording.cameraFile ? await state.directory.getFileHandle(recording.cameraFile) : undefined

    await new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ProcessorMessage>) => {
        if (event.data.type === 'progress') {
          setProcessingProgress(event.data.value)
        }
        if (event.data.type === 'preview') {
          drawPreviewBitmap(event.data.bitmap)
        }
        if (event.data.type === 'processed') {
          resolve()
          worker.terminate()
        }
        if (event.data.type === 'error') {
          reject(new Error(event.data.message))
          worker.terminate()
        }
      }
      worker.postMessage({
        type: 'process',
        screenFile: screenHandle,
        cameraFile: cameraHandle,
        outputFile: outputHandle,
        outputFormat: state.selectedFormat,
        includeCamera: state.includeCamera,
        corner: state.selectedCorner,
      })
    })

    if (isOPFS) {
      // Download the rendered file and remove the temp entry from OPFS.
      setStatus('Downloading rendered file…')
      const file = await outputHandle.getFile()
      const mimeType = format.extension === 'mp4' ? 'video/mp4'
        : format.extension === 'mkv' ? 'video/x-matroska'
        : 'video/webm'
      downloadBlob(new Blob([await file.arrayBuffer()], { type: mimeType }), outputFileName)
      try {
        await state.directory.removeEntry(`${outputFileName}.tmp`)
      } catch {
        // Best-effort cleanup
      }
      setStatus(`Downloaded ${outputFileName}.`)
    } else {
      recording.status = 'processed'
      recording.processedFile = outputFileName
      await writeManifest(recording)
      await refreshRecordings()
      setStatus(`Saved ${outputFileName}.`)
    }
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to process recording.')
  } finally {
    setProcessingProgress(0)
  }
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  // Revoke after a short delay to let the download begin
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function drawPreviewBitmap(bitmap: ImageBitmap) {
  const canvas = document.querySelector<HTMLCanvasElement>('#preview-canvas')
  if (!canvas) {
    bitmap.close()
    return
  }

  const bitmapContext = canvas.getContext('bitmaprenderer')
  if (bitmapContext) {
    bitmapContext.transferFromImageBitmap(bitmap)
    return
  }

  const twoD = canvas.getContext('2d')
  twoD?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
}

function setProcessingProgress(value: number) {
  state.processingProgress = value
  const meter = document.querySelector<HTMLDivElement>('.meter')
  const meterValue = meter?.querySelector<HTMLSpanElement>('span')

  if (!meter || !meterValue) {
    render()
    return
  }

  meter.classList.toggle('is-active', value > 0)
  meterValue.style.width = `${Math.round(value * 100)}%`
}

async function pipeVideoElementToWorker(
  track: MediaStreamTrack,
  worker: Worker,
  streamId: string,
  frameRate: number,
): Promise<RecordingPump> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = new MediaStream([track])
  await video.play()

  const startedAt = performance.now()
  const interval = window.setInterval(() => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return
    }

    try {
      const frame = new VideoFrame(video, {
        timestamp: Math.round((performance.now() - startedAt) * 1000),
      })
      worker.postMessage({ type: 'frame', streamId, frame }, [frame])
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not capture a video frame.')
    }
  }, 1000 / frameRate)

  return {
    stop() {
      window.clearInterval(interval)
      video.pause()
      video.srcObject = null
    },
  }
}

function pipeAudioContextToWorker(track: MediaStreamTrack, worker: Worker, streamId: string): RecordingPump {
  const settings = track.getSettings()
  const audioContext = new AudioContext({ sampleRate: settings.sampleRate || 48000 })
  const channels = settings.channelCount || 1
  const source = audioContext.createMediaStreamSource(new MediaStream([track]))
  const processor = audioContext.createScriptProcessor(4096, channels, channels)
  const mutedOutput = audioContext.createGain()
  const startedAt = performance.now()

  mutedOutput.gain.value = 0
  source.connect(processor)
  processor.connect(mutedOutput)
  mutedOutput.connect(audioContext.destination)

  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer
    const frames = input.length
    const data = new Float32Array(frames * channels)

    for (let channel = 0; channel < channels; channel += 1) {
      data.set(input.getChannelData(channel), channel * frames)
    }

    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: input.sampleRate,
      numberOfFrames: frames,
      numberOfChannels: channels,
      timestamp: Math.round((performance.now() - startedAt) * 1000),
      data,
    })

    worker.postMessage({ type: 'audio', streamId, audioData }, [audioData])
  }

  return {
    stop() {
      processor.disconnect()
      source.disconnect()
      mutedOutput.disconnect()
      void audioContext.close()
    },
  }
}

function pipeTrackToWorker(track: MediaStreamTrack, worker: Worker, streamId: string) {
  const processor = new MediaStreamTrackProcessor({ track })
  const reader = processor.readable.getReader()

  const pump = async () => {
    while (true) {
      const result = await reader.read()
      if (result.done) {
        break
      }
      worker.postMessage({ type: 'frame', streamId, frame: result.value }, [result.value])
    }
  }

  void pump().catch((error: unknown) => {
    if (error instanceof Error && error.name !== 'AbortError') {
      setError(error.message)
    }
  })

  return reader
}

function pipeAudioTrackToWorker(track: MediaStreamTrack, worker: Worker, streamId: string) {
  const processor = new MediaStreamTrackProcessor({ track: track as MediaStreamTrack & { kind: 'audio' } })
  const reader = processor.readable.getReader()

  const pump = async () => {
    while (true) {
      const result = await reader.read()
      if (result.done) {
        break
      }
      worker.postMessage({ type: 'audio', streamId, audioData: result.value }, [result.value])
    }
  }

  void pump().catch((error: unknown) => {
    if (error instanceof Error && error.name !== 'AbortError') {
      setError(error.message)
    }
  })

  return reader
}

function waitForRecorder(worker: Worker) {
  return new Promise<void>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<RecorderMessage>) => {
      if (event.data.type === 'ready') {
        resolve()
      }
      if (event.data.type === 'error') {
        reject(new Error(event.data.message))
      }
    }
  })
}

function waitForStop(worker: Worker) {
  return new Promise<void>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<RecorderMessage>) => {
      if (event.data.type === 'stopped') {
        resolve()
        worker.terminate()
      }
      if (event.data.type === 'error') {
        reject(new Error(event.data.message))
      }
    }
  })
}

async function writeManifest(manifest: RecordingManifest) {
  if (!state.directory) {
    throw new Error('No recording folder selected.')
  }

  const handle = await state.directory.getFileHandle(getRecordingManifestFileName(manifest.id), { create: true })
  const writable = await handle.createWritable()
  await writable.write(JSON.stringify(manifest, null, 2))
  await writable.close()
}

function getRecordingManifestFileName(id: string) {
  return `${id}${RECORDING_MANIFEST_EXTENSION}`
}

function isRecordingManifestFileName(name: string) {
  return name.endsWith(RECORDING_MANIFEST_EXTENSION) || name.endsWith(LEGACY_RECORDING_MANIFEST_EXTENSION)
}

function getSelectedRecording() {
  return state.recordings.find((recording) => recording.id === state.selectedRecordingId)
}

function createRecordingId() {
  const date = new Date()
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  return `recording-${stamp}`
}

function normalizeFrameRate(frameRate?: number) {
  return Math.max(1, Math.round(frameRate || 30))
}

function supportsRecordingPipeline() {
  return (
    'mediaDevices' in navigator &&
    'getDisplayMedia' in navigator.mediaDevices &&
    (supportsWebCodecsPipeline() || supportsMediaRecorderPipeline())
  )
}

function supportsTrackProcessorPipeline() {
  return 'MediaStreamTrackProcessor' in window && supportsWebCodecsPipeline()
}

function supportsWebCodecsPipeline() {
  return (
    'VideoEncoder' in window &&
    'VideoFrame' in window &&
    'AudioData' in window
  )
}

function supportsMediaRecorderPipeline() {
  return 'MediaRecorder' in window && getMediaRecorderMimeType() !== ''
}

function supportsLocalFileSystem() {
  return 'showDirectoryPicker' in window
}

function supportsOPFS() {
  return 'storage' in navigator && 'getDirectory' in navigator.storage
}

function supportsDocumentPictureInPicture() {
  return 'documentPictureInPicture' in window
}

async function primeCameraAndMicrophonePermissions() {
  if (!('mediaDevices' in navigator) || !('getUserMedia' in navigator.mediaDevices)) {
    return
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    stream.getTracks().forEach((track) => track.stop())
    return
  } catch {
    // If one device type is unavailable or denied, still try to prime the other permission below.
  }

  await Promise.allSettled([
    navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: false,
    }).then((stream) => stream.getTracks().forEach((track) => track.stop())),
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    }).then((stream) => stream.getTracks().forEach((track) => track.stop())),
  ])
}

async function detectSupportedFormats() {
  if (!('VideoEncoder' in window) || !('AudioEncoder' in window)) {
    // No WebCodecs at all — show everything and let processing surface the real error
    for (const key of Object.keys(finalFormats) as FinalFormat[]) {
      state.supportedFormats.add(key)
    }
    return
  }

  const checks = Object.entries(finalFormats) as [FinalFormat, FormatDef][]
  await Promise.all(
    checks.map(async ([key, def]) => {
      try {
        const videoResult = await VideoEncoder.isConfigSupported({
          codec: def.videoCodec,
          width: 1280,
          height: 720,
        })
        if (!videoResult.supported) return

        if (def.audioCodec) {
          const audioResult = await AudioEncoder.isConfigSupported({
            codec: def.audioCodec,
            sampleRate: 48000,
            numberOfChannels: 2,
          })
          if (!audioResult.supported) return
        }

        state.supportedFormats.add(key)
      } catch {
        // unsupported — skip
      }
    }),
  )

  // Ensure the default selected format is one we actually support
  if (!state.supportedFormats.has(state.selectedFormat)) {
    const fallback = (Object.keys(finalFormats) as FinalFormat[]).find((k) => state.supportedFormats.has(k))
    if (fallback) {
      state.selectedFormat = fallback
    }
  }

  render()
}

function stopTracks() {
  state.recording?.screenStream.getTracks().forEach((track) => track.stop())
  state.recording?.cameraStream?.getTracks().forEach((track) => track.stop())
  state.recording?.microphoneStream?.getTracks().forEach((track) => track.stop())
}

function cleanupPreparedCapture() {
  state.preparedCapture?.screenStream.getTracks().forEach((track) => track.stop())
  state.preparedCapture?.cameraStream?.getTracks().forEach((track) => track.stop())
  state.preparedCapture?.microphoneStream?.getTracks().forEach((track) => track.stop())
  state.preparedCapture = undefined
  closePipWindow()
  render()
}

function clearMessages() {
  state.error = ''
}

function setError(message: string) {
  state.error = message
  render()
}

function setStatus(message: string) {
  state.status = message
  render()
}

function setMode(mode: AppMode) {
  state.mode = mode
  render()
}

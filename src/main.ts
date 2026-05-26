import './style.css'

const DIRECTORY_DB_NAME = 'recorder-directory-permissions'
const DIRECTORY_DB_STORE = 'handles'
const LAST_DIRECTORY_KEY = 'last-directory'
const RECORDING_MANIFEST_EXTENSION = '.recordthing'
const LEGACY_RECORDING_MANIFEST_EXTENSION = '.manifest.json'

type AppMode = 'setup' | 'ready' | 'recording' | 'processing'
type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
type FinalFormat = 'mp4-avc' | 'webm-vp9' | 'webm-vp8' | 'mkv-avc' | 'ivf-vp8'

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

const finalFormats: Record<FinalFormat, { label: string; extension: string }> = {
  'mp4-avc': { label: 'MP4 · H.264', extension: 'mp4' },
  'webm-vp9': { label: 'WebM · VP9', extension: 'webm' },
  'webm-vp8': { label: 'WebM · VP8', extension: 'webm' },
  'mkv-avc': { label: 'MKV · H.264', extension: 'mkv' },
  'ivf-vp8': { label: 'IVF · VP8 fallback', extension: 'ivf' },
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
  worker: Worker
  screenStream: MediaStream
  cameraStream?: MediaStream
  microphoneStream?: MediaStream
  readers: Array<ReadableStreamDefaultReader<VideoFrame> | ReadableStreamDefaultReader<AudioData>>
  startedAt: number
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
  savedDirectory: undefined as FileSystemDirectoryHandle | undefined,
  cameraEnabled: true,
  cameraPreview: true,
  microphoneEnabled: true,
  preparedCapture: undefined as PreparedCapture | undefined,
  recording: undefined as ActiveRecording | undefined,
  pipWindow: null as Window | null,
  recordings: [] as RecordingManifest[],
  selectedRecordingId: '',
  selectedCorner: 'bottom-right' as Corner,
  selectedFormat: 'mp4-avc' as FinalFormat,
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
            <span class="label">Folder</span>
            <strong>${state.directoryName || 'Not selected'}</strong>
            ${state.directory ? '<button id="choose-folder" class="text-button" type="button">Select another folder</button>' : ''}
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
      ${renderFloatingRecorder()}
    </main>
  `

  bindEvents()
}

function renderFloatingRecorder() {
  // Content lives in the Document PiP window; nothing to inject inline.
  // Shown as CSS-fixed fallback when PiP API is unavailable (see openPipWindow).
  if (state.pipWindow || 'documentPictureInPicture' in window) {
    return ''
  }
  const isRecording = Boolean(state.recording)
  return `
    <div class="floating-recorder ${isRecording ? 'is-recording' : ''}" id="floating-recorder-fallback">
      ${state.preparedCapture?.cameraStream || state.recording?.cameraStream
        ? `<video id="floating-camera-preview" autoplay muted playsinline></video>`
        : `<div class="floating-camera-placeholder">NO CAM</div>`}
      <button class="record-toggle" id="floating-record-toggle" type="button">
        <span></span>
      </button>
    </div>
  `
}

async function openPipWindow() {
  if (!('documentPictureInPicture' in window)) {
    // Fallback: just re-render — the CSS fixed overlay will show
    render()
    return
  }

  try {
    const pip = await window.documentPictureInPicture.requestWindow({ width: 300, height: 300, preferInitialWindowPlacement: true })

    // Copy all app stylesheets into the pip document
    const allCSS = [...document.styleSheets]
      .map((sheet) => {
        try {
          return [...sheet.cssRules].map((r) => r.cssText).join('\n')
        } catch {
          return ''
        }
      })
      .filter(Boolean)
      .join('\n')
    const style = document.createElement('style')
    style.textContent = allCSS
    pip.document.head.appendChild(style)

    // Add a root container for our content
    const container = pip.document.createElement('div')
    container.id = 'pip-root'
    pip.document.body.appendChild(container)

    state.pipWindow = pip

    pip.onpagehide = () => {
      state.pipWindow = null
      if (state.recording) {
        void stopRecording()
      } else {
        cleanupPreparedCapture()
      }
    }

    renderPipWindowContent(pip)
  } catch (error) {
    // PiP was denied or failed — fall back to the inline overlay
    render()
    console.warn('Document PiP failed:', error)
  }
}

function renderPipWindowContent(pip: Window) {
  const container = pip.document.getElementById('pip-root')
  if (!container) return

  const isRecording = Boolean(state.recording)
  const cameraStream = state.preparedCapture?.cameraStream ?? state.recording?.cameraStream

  container.innerHTML = `
    <div class="floating-recorder ${isRecording ? 'is-recording' : ''}" style="position:relative;width:300px;height:300px;">
      ${cameraStream
        ? `<video id="pip-camera-video" autoplay muted playsinline></video>`
        : `<div class="floating-camera-placeholder">NO CAM</div>`}
      <button class="record-toggle" id="pip-record-toggle" type="button">
        <span></span>
      </button>
    </div>
  `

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

function renderMode() {
  if (state.mode === 'setup') {
    return `
      <section class="panel action-panel">
        <h2>Start with storage permission</h2>
        <p>The app stores screen and camera tracks as separate compressed append-only WebM files plus a manifest. Reopen the same folder later to process interrupted recordings.</p>
        ${
          state.savedDirectory
            ? `<button id="restore-folder" class="primary" type="button">Use last folder <em>${state.savedDirectory.name}</em></button>`
            : ''
        }
        <button id="choose-folder" class="primary">Choose recording folder</button>
      </section>
    `
  }

  if (state.mode === 'recording') {
    return `
      <section class="panel action-panel">
        <div>
          <h2>Recording in progress</h2>
          <p>Screen, camera, and microphone tracks are being encoded in a worker and flushed to disk. Use the floating controller to stop.</p>
          <div class="recording-dot"><span></span> Live</div>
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
              ${Object.entries(finalFormats)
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
          <input id="camera-preview-toggle" type="checkbox" ${state.cameraPreview ? 'checked' : ''}>
          Show camera preview while recording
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
                <span>${recording.status}${recording.cameraFile ? ' · camera captured' : ''}${recording.microphone ? ' · microphone captured' : ''}</span>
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
  document.querySelector<HTMLButtonElement>('#restore-folder')?.addEventListener('click', restoreSavedDirectory)
  document.querySelector<HTMLButtonElement>('#start-recording')?.addEventListener('click', prepareRecording)
  document.querySelector<HTMLButtonElement>('#stop-recording')?.addEventListener('click', stopRecording)
  document.querySelector<HTMLButtonElement>('#back-to-ready')?.addEventListener('click', () => setMode('ready'))
  document.querySelector<HTMLButtonElement>('#process-video')?.addEventListener('click', processSelectedRecording)
  document.querySelector<HTMLInputElement>('#camera-enabled')?.addEventListener('change', (event) => {
    state.cameraEnabled = (event.currentTarget as HTMLInputElement).checked
  })
  document.querySelector<HTMLInputElement>('#camera-preview-toggle')?.addEventListener('change', (event) => {
    state.cameraPreview = (event.currentTarget as HTMLInputElement).checked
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

  const preview = document.querySelector<HTMLVideoElement>('#camera-preview')
  if (preview && state.recording?.cameraStream) {
    preview.srcObject = state.recording.cameraStream
  }

  // Bind fallback inline camera preview (when PiP API unavailable)
  const fallbackPreview = document.querySelector<HTMLVideoElement>('#floating-camera-preview')
  if (fallbackPreview) {
    const stream = state.preparedCapture?.cameraStream ?? state.recording?.cameraStream
    if (stream) fallbackPreview.srcObject = stream
  }

  // Bind fallback inline record toggle
  document.querySelector<HTMLButtonElement>('#floating-record-toggle')?.addEventListener('click', () => {
    if (state.recording) {
      void stopRecording()
    } else {
      void startRecording()
    }
  })

  if (state.pipWindow) {
    renderPipWindowContent(state.pipWindow)
  }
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
  if (existingIndex >= 0) {
    state.recordings[existingIndex] = manifest
    return
  }

  state.recordings = [manifest, ...state.recordings].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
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

  if (!('showDirectoryPicker' in window)) {
    setError('This browser does not support the File System Access API. Use Chromium or Edge.')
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

    await applyDirectoryHandle(handle, status)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Folder access was not granted.')
  }
}

async function restoreSavedDirectoryOnLoad() {
  try {
    const handle = await loadPersistedDirectoryHandle()
    state.savedDirectory = handle

    if (!handle) {
      setStatus('Choose a folder to begin. Browser security requires this to be a user action.')
      return
    }

    const permission = await handle.queryPermission({ mode: 'readwrite' })
    if (permission === 'granted') {
      await applyDirectoryHandle(handle, 'Restored saved folder permission. Ready to record or process existing captures.')
      return
    }

    setStatus('Use the last folder to continue, or choose a new recording folder.')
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

    await applyDirectoryHandle(state.savedDirectory, 'Restored saved folder permission. Ready to record or process existing captures.')
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Could not restore saved folder permission.')
  }
}

async function applyDirectoryHandle(handle: FileSystemDirectoryHandle, status: string) {
  state.directory = handle
  state.directoryName = handle.name
  state.savedDirectory = handle
  await refreshRecordings()
  setMode('ready')
  setStatus(status)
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
    setError('This browser needs Screen Capture, MediaStreamTrackProcessor, WebCodecs, and File System Access support.')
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

    setStatus('Screen shared. Use the floating record button to start recording.')
    await openPipWindow()
  } catch (error) {
    screenStream?.getTracks().forEach((track) => track.stop())
    cameraStream?.getTracks().forEach((track) => track.stop())
    microphoneStream?.getTracks().forEach((track) => track.stop())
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

async function stopRecording() {
  const recording = state.recording

  if (!recording) {
    return
  }

  state.status = 'Stopping encoders and finalizing files...'
  render()

  recording.readers.forEach((reader) => void reader.cancel())
  stopTracks()

  try {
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

  const manifests: RecordingManifest[] = []

  for await (const [, handle] of state.directory.entries()) {
    if (handle.kind === 'file' && isRecordingManifestFileName(handle.name)) {
      try {
        const file = await handle.getFile()
        manifests.push(JSON.parse(await file.text()) as RecordingManifest)
      } catch {
        setError(`Could not read ${handle.name}.`)
      }
    }
  }

  state.recordings = manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (!state.selectedRecordingId && state.recordings[0]) {
    state.selectedRecordingId = state.recordings[0].id
  }
  render()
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
  const outputFile = `${recording.id}.composited.${state.includeCamera ? state.selectedCorner : 'screen-only'}.${format.extension}`
  const worker = new Worker(new URL('./processingWorker.ts', import.meta.url), { type: 'module' })

  try {
    const screenHandle = await state.directory.getFileHandle(recording.screenFile)
    const cameraHandle = recording.cameraFile ? await state.directory.getFileHandle(recording.cameraFile) : undefined
    const outputHandle = await state.directory.getFileHandle(outputFile, { create: true })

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

    recording.status = 'processed'
    recording.processedFile = outputFile
    await writeManifest(recording)
    await refreshRecordings()
    setStatus(`Saved ${outputFile}.`)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to process recording.')
  } finally {
    setProcessingProgress(0)
  }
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
    'MediaStreamTrackProcessor' in window &&
    'VideoEncoder' in window &&
    'VideoFrame' in window
  )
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

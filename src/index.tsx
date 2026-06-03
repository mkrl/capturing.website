import { render as preactRender } from 'preact'
import './style.css'
import {
  detectSupportedFormats,
  primeCameraAndMicrophonePermissions,
  supportsDocumentPictureInPicture,
  supportsLocalFileSystem,
  supportsOPFS,
  supportsRecordingPipeline,
  supportsTrackProcessorPipeline,
  supportsWebCodecsPipeline,
} from './capabilities'
import { RecordingApp, type RecordingAppActions } from './components/RecordingApp'
import { RecorderPreview } from './components/RecorderPreview'
import { finalFormats } from './constants'
import {
  deleteRecording as recordingsDeleteRecording,
  getSelectedRecording,
  refreshRecordings,
  upsertRecordingManifest,
  writeManifest,
} from './recordings'
import { clearMessages, commit, setCommitSideEffect, setError, setMode, setStatus, state } from './state'
import {
  getStorageDisplayName,
  loadPersistedDirectoryHandle,
  loadPersistedStorageKind,
  persistDirectoryHandle,
  persistStorageKind,
} from './storagePersistence'
import {
  createMediaRecorderFileWriter,
  pipeAudioContextToWorker,
  pipeAudioTrackToWorker,
  pipeTrackToWorker,
  pipeVideoElementToWorker,
  stopMediaRecorderFileWriter,
  waitForRecorder,
  waitForStop,
} from './workerPipes'
import {
  createRecordingId,
  downloadBlob,
  isRecordingManifestFileName,
  normalizeFrameRate,
} from './util'
import type {
  ActiveRecording,
  PreparedCapture,
  ProcessorMessage,
  RecordingManifest,
  StorageKind,
} from './types'

setCommitSideEffect(renderPipWindowContent)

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
      commit()
    }

    renderPipWindowContent()
    commit()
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

  preactRender(
    <RecorderPreview
      rootClass="floating-recorder"
      stream={cameraStream}
      isRecording={isRecording}
      isPaused={state.recording?.isPaused}
      startedAt={state.recording?.startedAt}
      pausedDuration={state.recording?.pausedDuration}
      pausedAt={state.recording?.pausedAt}
      onToggle={() => {
        if (state.recording) void stopRecording()
        else void startRecording()
      }}
      onPauseToggle={() => {
        if (state.recording?.isPaused) resumeRecording()
        else pauseRecording()
      }}
    />,
    container,
  )
}

function closePipWindow() {
  if (state.pipWindow) {
    state.pipWindow.close()
    state.pipWindow = null
  }
}

const appActions: RecordingAppActions = {
  chooseFolder,
  chooseOPFSStorage,
  restoreSavedDirectory,
  prepareRecording,
  startRecording,
  stopRecording,
  pauseRecording,
  resumeRecording,
  openPipWindow,
  refreshRecordings,
  deleteRecording,
  requestPreview,
  processSelectedRecording,
  registerFileLaunchConsumer,
  registerServiceWorker,
  restoreSavedDirectoryOnLoad,
  detectSupportedFormats,
  primeCameraAndMicrophonePermissions,
}

if (typeof window !== 'undefined') {
  preactRender(<RecordingApp actions={appActions} />, document.getElementById('app')!)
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
      isPaused: false,
      pausedDuration: 0,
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
    isPaused: false,
    pausedDuration: 0,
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
    isPaused: false,
    pausedDuration: 0,
  }
  state.preparedCapture = undefined
  screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
  setMode('recording')
  setStatus(`Recording ${manifest.id} with MediaRecorder fallback.`)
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

async function stopRecording() {
  const recording = state.recording

  if (!recording) {
    return
  }

  state.status = 'Stopping encoders and finalizing files...'
  commit()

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

function pauseRecording() {
  const recording = state.recording
  if (!recording || recording.isPaused) return

  recording.isPaused = true
  recording.pausedAt = performance.now()

  if (recording.pipeline === 'mediarecorder') {
    recording.mediaRecorders?.forEach(({ recorder }) => {
      if (recorder.state === 'recording') recorder.pause()
    })
  }

  commit()
}

function resumeRecording() {
  const recording = state.recording
  if (!recording || !recording.isPaused) return

  if (recording.pausedAt !== undefined) {
    recording.pausedDuration += performance.now() - recording.pausedAt
    recording.pausedAt = undefined
  }
  recording.isPaused = false

  if (recording.pipeline === 'mediarecorder') {
    recording.mediaRecorders?.forEach(({ recorder }) => {
      if (recorder.state === 'paused') recorder.resume()
    })
  }

  commit()
}

async function deleteRecording(id: string) {
  clearMessages()
  const deletedCount = await recordingsDeleteRecording(id)
  await refreshRecordings()
  setStatus(`Deleted ${deletedCount} file${deletedCount !== 1 ? 's' : ''} for recording ${id}.`)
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
    commit()
    return
  }

  meter.classList.toggle('is-active', value > 0)
  meterValue.style.width = `${Math.round(value * 100)}%`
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
  commit()
}

import { useEffect, useState } from 'preact/hooks'
import { finalFormats, cornerLabels } from '../constants'
import {
  supportsDocumentPictureInPicture,
  supportsLocalFileSystem,
  supportsOPFS,
} from '../capabilities'
import { formatFileSize } from '../util'
import { isLiveRecording } from '../recordings'
import { commit, setMode, setNotifyUi, state } from '../state'
import type { Corner, FinalFormat, FormatDef } from '../types'
import { LiveRecordingMode } from './LiveRecording'
import { RecorderPreview } from './RecorderPreview'
import type { PipWindowMode } from '../pip'

export type RecordingAppActions = {
  chooseFolder: () => Promise<void>
  chooseOPFSStorage: () => Promise<void>
  restoreSavedDirectory: () => Promise<void>
  prepareRecording: () => Promise<void>
  startRecording: () => Promise<void>
  stopRecording: () => Promise<void>
  pauseRecording: () => void
  resumeRecording: () => void
  openPipWindow: (mode?: PipWindowMode) => Promise<void>
  refreshRecordings: () => Promise<void>
  deleteRecording: (id: string) => Promise<void>
  requestPreview: () => Promise<void>
  processSelectedRecording: () => Promise<void>
  registerFileLaunchConsumer: () => void
  registerServiceWorker: () => void
  restoreSavedDirectoryOnLoad: () => Promise<void>
  detectSupportedFormats: () => Promise<void>
  primeCameraAndMicrophonePermissions: () => Promise<void>
}

export function RecordingApp(props: { actions: RecordingAppActions }) {
  const [, setVersion] = useState(0)

  useEffect(() => {
    setNotifyUi(() => setVersion((version) => version + 1))
    props.actions.registerFileLaunchConsumer()
    props.actions.registerServiceWorker()
    void props.actions.restoreSavedDirectoryOnLoad()
    void props.actions.detectSupportedFormats()
    void props.actions.primeCameraAndMicrophonePermissions()

    return () => {
      setNotifyUi(() => {})
    }
  }, [])

  const statusKind = state.error ? 'status-kind error' : 'status-kind'

  if (state.mode === 'live-recording') {
    return <LiveRecordingMode openPipWindow={props.actions.openPipWindow} />
  }

  return (
    <main class="shell">
      <aside class="sidebar">
        <div class="brand">
          <p class="eyebrow">capturing</p>
          <h1>Website</h1>
          <p>A local-first screen recorder for recoverable, file-system-backed captures.</p>
        </div>
        <section class="status-panel" aria-live="polite">
          <div>
            <span class="label">Storage</span>
            <strong>{state.directoryName || 'Not selected'}</strong>
            <StorageSwitchActions actions={props.actions} />
          </div>
          <div>
            <span class="label">Status</span>
            <p>{state.error || state.status}</p>
          </div>
          <div class={`meter ${state.processingProgress ? 'is-active' : ''}`} aria-label="Processing progress">
            <span style={{ width: `${Math.round(state.processingProgress * 100)}%` }} />
          </div>
          <span class={statusKind}>{state.error ? 'Error' : 'Ready'}</span>
        </section>
      </aside>
      <section class="workspace">
        <CurrentMode actions={props.actions} />
      </section>
    </main>
  )
}

function StorageSwitchActions(props: { actions: RecordingAppActions }) {
  if (!state.directory) return null

  return (
    <div class="storage-switch-actions">
      {supportsLocalFileSystem() ? (
        <button id="choose-folder" class="text-button" type="button" onClick={() => void props.actions.chooseFolder()}>
          Select local folder
        </button>
      ) : null}
      {state.storageKind !== 'opfs' && supportsOPFS() ? (
        <button id="choose-opfs" class="text-button" type="button" onClick={() => void props.actions.chooseOPFSStorage()}>
          Use browser private storage
        </button>
      ) : null}
    </div>
  )
}

function CurrentMode(props: { actions: RecordingAppActions }) {
  if (state.mode === 'setup') return <SetupMode actions={props.actions} />
  if (state.mode === 'recording') return <RecordingMode actions={props.actions} />
  if (state.mode === 'processing') return <ProcessingMode actions={props.actions} />
  return <ReadyMode actions={props.actions} />
}

function SetupMode(props: { actions: RecordingAppActions }) {
  const localFileSystemSupported = supportsLocalFileSystem()
  const opfsSupported = supportsOPFS()

  return (
    <section class="panel action-panel">
      <h2>Start with storage permission</h2>
      <p>The app stores screen and camera tracks as separate compressed append-only WebM files plus a manifest. Reopen the same folder later to process interrupted recordings.</p>
      {localFileSystemSupported ? (
        <div class="storage-options">
          <button id="choose-folder" class="primary" onClick={() => void props.actions.chooseFolder()}>Choose local recording folder</button>
          <button id="choose-opfs" class="secondary" disabled={!opfsSupported} onClick={() => void props.actions.chooseOPFSStorage()}>Use browser private storage</button>
        </div>
      ) : (
        <div class="storage-options storage-options-opfs-only">
          <button id="choose-opfs" class="primary" disabled={!opfsSupported} onClick={() => void props.actions.chooseOPFSStorage()}>Use browser private storage</button>
          <p class="storage-hint">Local folder access is not supported in this browser, so recordings will be stored in this site's private browser storage.</p>
        </div>
      )}
      {state.savedDirectory ? (
        <button id="restore-folder" class="primary" type="button" onClick={() => void props.actions.restoreSavedDirectory()}>
          Use last folder <em>{state.savedDirectory.name}</em>
        </button>
      ) : null}
      {opfsSupported ? null : <p class="storage-hint">This browser does not support OPFS storage either.</p>}
    </section>
  )
}

function RecordingMode(props: { actions: RecordingAppActions }) {
  const cameraStream = state.preparedCapture?.cameraStream ?? state.recording?.cameraStream
  const isRecording = Boolean(state.recording)

  return (
    <section class="panel recorder-grid prepared-recorder-grid">
      <div>
        <h2>{isRecording ? 'Recording in progress' : 'Ready to record'}</h2>
        <p>{isRecording
          ? 'Screen, camera, and microphone tracks are being encoded in a worker and flushed to disk.'
          : 'Screen sharing is active. Use the record button below, or open the floating controls.'}</p>
        {isRecording ? <><div class="recording-dot"><span /> Live</div><br /></> : null}
        {!isRecording ? <button id="reshare-screen" class="secondary mb" type="button" onClick={() => void props.actions.prepareRecording()}>Reshare screen</button> : null}
        {supportsDocumentPictureInPicture() ? (
          <button id="open-pip-controls" class="secondary" type="button" disabled={Boolean(state.pipWindow)} onClick={() => void props.actions.openPipWindow()}>
            {state.pipWindow ? 'Floating controls open' : 'Open floating controls'}
          </button>
        ) : null}
      </div>
      <div class="prepared-preview-panel">
        <RecorderPreview
          rootClass="floating-recorder inline-recorder"
          stream={cameraStream}
          isRecording={isRecording}
          isPaused={state.recording?.isPaused}
          startedAt={state.recording?.startedAt}
          pausedDuration={state.recording?.pausedDuration}
          pausedAt={state.recording?.pausedAt}
          onToggle={() => {
            if (state.recording) void props.actions.stopRecording()
            else void props.actions.startRecording()
          }}
          onPauseToggle={() => {
            if (state.recording?.isPaused) props.actions.resumeRecording()
            else props.actions.pauseRecording()
          }}
        />
      </div>
    </section>
  )
}

function ProcessingMode(props: { actions: RecordingAppActions }) {
  const selected = state.recordings.find((recording) => recording.id === state.selectedRecordingId)
  const isLive = isLiveRecording(selected)

  useEffect(() => {
    void props.actions.requestPreview()
  }, [state.selectedRecordingId, state.includeCamera, state.selectedCorner])

  return (
    <section class="panel processing-grid">
      <div>
        <h2>Processing</h2>
        <p>{isLive
          ? 'This live recording is already composited. Choose the final output format and render it.'
          : 'Select how the camera feed should be composited into the final screen video.'}</p>
        {!isLive ? (
          <>
            <label class="check">
              <input type="checkbox" checked={state.includeCamera} disabled={!selected?.cameraFile} onChange={(event) => { state.includeCamera = event.currentTarget.checked; commit(); void props.actions.requestPreview() }} />
              Include camera feed
            </label>
            <div class="corner-grid">
              {Object.entries(cornerLabels).map(([value, label]) => (
                <button class={`corner ${state.selectedCorner === value ? 'selected' : ''}`} type="button" onClick={() => { state.selectedCorner = value as Corner; commit(); void props.actions.requestPreview() }}>
                  {label}
                </button>
              ))}
            </div>
          </>
        ) : null}
        <label class="field">
          <span>Final format</span>
          <select value={state.selectedFormat} onChange={(event) => { state.selectedFormat = event.currentTarget.value as FinalFormat; commit() }}>
            {(Object.entries(finalFormats) as [FinalFormat, FormatDef][])
              .filter(([key]) => state.supportedFormats.size === 0 || state.supportedFormats.has(key))
              .map(([value, format]) => <option value={value}>{format.label}</option>)}
          </select>
        </label>
        <button id="process-video" class="primary" onClick={() => void props.actions.processSelectedRecording()}>Render final video</button>
        <button id="back-to-ready" class="secondary" onClick={() => setMode('ready')}>Back</button>
      </div>
      {isLive
        ? <video id="preview-video" controls playsInline />
        : <canvas id="preview-canvas" width="960" height="540" />}
    </section>
  )
}

function ReadyMode(props: { actions: RecordingAppActions }) {
  return (
    <>
      <section class="panel controls">
        <div class="recording-mode-buttons">
          <button id="start-recording" class="primary recording-mode-button start-recording-button" onClick={() => void props.actions.prepareRecording()}>Start</button>
          <button id="start-live-recording" class="primary recording-mode-button live-recording-button" onClick={() => setMode('live-recording')}>Live</button>
        </div>
        <div class="controls-options">
          <label class="check">
            <input type="checkbox" checked={state.cameraEnabled} onChange={(event) => { state.cameraEnabled = event.currentTarget.checked; commit() }} />
            Capture separate camera feed
          </label>
          <label class="check">
            <input type="checkbox" checked={state.microphoneEnabled} onChange={(event) => { state.microphoneEnabled = event.currentTarget.checked; commit() }} />
            Record microphone voiceover
          </label>
        </div>
      </section>
      <section class="panel">
        <div class="section-heading">
          <h2>Recordings</h2>
          <button id="refresh-recordings" class="secondary" onClick={() => void props.actions.refreshRecordings()}>Refresh folder</button>
        </div>
        <RecordingsList actions={props.actions} />
      </section>
    </>
  )
}

function RecordingsList(props: { actions: RecordingAppActions }) {
  if (!state.recordings.length) {
    return <p class="empty">No manifests found yet. Finished and interrupted recordings will appear here.</p>
  }

  return (
    <div class="recordings">
      {state.recordings.map((recording) => (
        <article class={`recording-card ${state.selectedRecordingId === recording.id ? 'selected' : ''}`}>
          <div>
            <strong>{recording.id}</strong>
            <span>{recording.status} · {isLiveRecording(recording) ? 'live recording · ' : ''}{formatFileSize(recording.totalSize)}{recording.cameraFile ? ' · camera captured' : ''}{recording.microphone ? ' · microphone captured' : ''}</span>
          </div>
          <div class="recording-card-actions">
            <button class="secondary select-recording" onClick={() => { state.selectedRecordingId = recording.id; state.includeCamera = !isLiveRecording(recording) && Boolean(recording.cameraFile); setMode('processing'); void props.actions.requestPreview() }}>Process</button>
            <button class="danger delete-recording" title="Delete all files for this recording" onClick={() => void props.actions.deleteRecording(recording.id)}>Delete</button>
          </div>
        </article>
      ))}
    </div>
  )
}

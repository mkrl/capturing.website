import { useEffect, useState } from 'preact/hooks'
import { finalFormats } from '../constants'
import {
  supportsLocalFileSystem,
  supportsOPFS,
} from '../capabilities'
import { formatFileSize } from '../util'
import { commit, setMode, setNotifyUi, state } from '../state'
import type { FinalFormat, FormatDef } from '../types'
import { LiveRecordingMode } from './LiveRecording'
import type { PipWindowMode } from '../pip'

export type RecordingAppActions = {
  chooseFolder: () => Promise<void>
  chooseOPFSStorage: () => Promise<void>
  restoreSavedDirectory: () => Promise<void>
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
  if (state.mode === 'processing') return <ProcessingMode actions={props.actions} />
  return <ReadyMode actions={props.actions} />
}

function SetupMode(props: { actions: RecordingAppActions }) {
  const localFileSystemSupported = supportsLocalFileSystem()
  const opfsSupported = supportsOPFS()

  return (
    <section class="panel action-panel">
      <h2>Start with storage permission</h2>
      <p>The app stores live composited recordings plus a manifest. Reopen the same folder later to process interrupted recordings.</p>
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

function ProcessingMode(props: { actions: RecordingAppActions }) {
  useEffect(() => {
    void props.actions.requestPreview()
  }, [state.selectedRecordingId])

  return (
    <section class="panel processing-grid">
      <div>
        <h2>Processing</h2>
        <p>Choose the final output format and render the live recording.</p>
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
      <video id="preview-video" controls playsInline />
    </section>
  )
}

function ReadyMode(props: { actions: RecordingAppActions }) {
  const startLiveRecording = () => {
    const startViewTransition = (document as Document & { startViewTransition?: unknown }).startViewTransition
    if (typeof startViewTransition === 'function') {
      startViewTransition.call(document, () => setMode('live-recording'))
      return
    }

    setMode('live-recording')
  }

  return (
    <>
      <section class="panel controls">
        <button id="start-recording" class="primary recording-mode-button start-recording-button recording-entry-button" onClick={startLiveRecording}>Start</button>
        <div class="controls-options">
          <label class="check">
            <input type="checkbox" checked={state.cameraEnabled} onChange={(event) => { state.cameraEnabled = event.currentTarget.checked; commit() }} />
            Show camera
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
            <span>{recording.status} · live recording · {formatFileSize(recording.totalSize)}{recording.microphone ? ' · microphone captured' : ''}</span>
          </div>
          <div class="recording-card-actions">
            <button class="secondary select-recording" onClick={() => { state.selectedRecordingId = recording.id; setMode('processing'); void props.actions.requestPreview() }}>Process</button>
            <button class="danger delete-recording" title="Delete all files for this recording" onClick={() => void props.actions.deleteRecording(recording.id)}>Delete</button>
          </div>
        </article>
      ))}
    </div>
  )
}

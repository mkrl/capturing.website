import { useEffect, useState } from 'preact/hooks'
import { finalFormats } from '../constants'
import {
  isBrowser,
  supportsLocalFileSystem,
  supportsOPFS,
} from '../capabilities'
import { formatFileSize } from '../util'
import { commit, setMode, setNotifyUi, state } from '../state'
import type { FinalFormat, FormatDef } from '../types'
import { LiveRecordingMode } from './LiveRecording'
import { TrimTimeline } from './TrimTimeline'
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
          <p>Record your screen and camera privately. In the browser, no downloads.</p>
        </div>
        <div class="links">
          <a href="https://github.com/mkrl/capturing.website" target="_blank">
            <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" display="inline-block" overflow="visible" style="vertical-align:text-bottom"><path d="M12 1C5.9225 1 1 5.9225 1 12C1 16.8675 4.14875 20.9787 8.52125 22.4362C9.07125 22.5325 9.2775 22.2025 9.2775 21.9137C9.2775 21.6525 9.26375 20.7862 9.26375 19.865C6.5 20.3737 5.785 19.1912 5.565 18.5725C5.44125 18.2562 4.905 17.28 4.4375 17.0187C4.0525 16.8125 3.5025 16.3037 4.42375 16.29C5.29 16.2762 5.90875 17.0875 6.115 17.4175C7.105 19.0812 8.68625 18.6137 9.31875 18.325C9.415 17.61 9.70375 17.1287 10.02 16.8537C7.5725 16.5787 5.015 15.63 5.015 11.4225C5.015 10.2262 5.44125 9.23625 6.1425 8.46625C6.0325 8.19125 5.6475 7.06375 6.2525 5.55125C6.2525 5.55125 7.17375 5.2625 9.2775 6.67875C10.1575 6.43125 11.0925 6.3075 12.0275 6.3075C12.9625 6.3075 13.8975 6.43125 14.7775 6.67875C16.8813 5.24875 17.8025 5.55125 17.8025 5.55125C18.4075 7.06375 18.0225 8.19125 17.9125 8.46625C18.6138 9.23625 19.04 10.2125 19.04 11.4225C19.04 15.6437 16.4688 16.5787 14.0213 16.8537C14.42 17.1975 14.7638 17.8575 14.7638 18.8887C14.7638 20.36 14.75 21.5425 14.75 21.9137C14.75 22.2025 14.9563 22.5462 15.5063 22.4362C19.8513 20.9787 23 16.8537 23 12C23 5.9225 18.0775 1 12 1Z"></path></svg>
          </a>
        </div>
        <section class="status-panel" aria-live="polite">
          <div>
            <span class="label">Storage</span>
            <strong>{state.directoryName || 'Not selected'}</strong>
            {isBrowser && <StorageSwitchActions actions={props.actions} />}
          </div>
          <div>
            <span class="label">Status</span>
            {isBrowser && <p>{state.error || state.status}</p>}
          </div>
          <div class={`meter ${state.processingProgress ? 'is-active' : ''}`} aria-label="Processing progress">
            <span style={{ width: `${Math.round(state.processingProgress * 100)}%` }} />
          </div>
          <span class={statusKind}>{state.error ? 'Error' : 'Ready'}</span>
        </section>
      </aside>
      <section class="workspace">
        {isBrowser && <CurrentMode actions={props.actions} />}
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
      <p>Capturing Website needs your permission to either store recordings locally or use the private browser storage.</p>
      {localFileSystemSupported ? (
        <div class="storage-options">
          <button id="choose-folder" class="primary" onClick={() => void props.actions.chooseFolder()}>Choose local recording folder</button>
          <button id="choose-opfs" class="secondary" disabled={!opfsSupported} onClick={() => void props.actions.chooseOPFSStorage()}>Use private browser storage</button>
        </div>
      ) : (
        <div class="storage-options storage-options-opfs-only">
          <button id="choose-opfs" class="primary" disabled={!opfsSupported} onClick={() => void props.actions.chooseOPFSStorage()}>Use private browser storage</button>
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
        <p>Choose the output format, trim and render.</p>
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
      <div class="preview-container">
        <video id="preview-video" playsInline />
        <TrimTimeline />
      </div>
    </section>
  )
}

function ReadyMode(props: { actions: RecordingAppActions }) {
  const startLiveRecording = () => {
    if (!state.cameraEnabled) {
      state.previewMode = 'screen-only'
    }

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
            <input
              type="checkbox"
              checked={state.cameraEnabled}
              onChange={(event) => {
                state.cameraEnabled = event.currentTarget.checked
                state.previewMode = state.cameraEnabled ? 'camera-and-screen' : 'screen-only'
                commit()
              }}
            />
            Show camera
          </label>
          <label class="check">
            <input type="checkbox" checked={state.microphoneEnabled} onChange={(event) => { state.microphoneEnabled = event.currentTarget.checked; commit() }} />
            Record microphone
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

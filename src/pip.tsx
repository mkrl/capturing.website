import { render as preactRender } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { supportsDocumentPictureInPicture } from './capabilities'
import { cornerLabels } from './constants'
import { RecorderPreview } from './components/RecorderPreview'
import {
  getLiveCameraStream,
  setLiveScreenStream,
  stopLiveScreenStream,
  subscribeLiveCameraStream,
} from './liveScreenShare'
import { commit, setCommitSideEffect, setError, state } from './state'
import type { Corner } from './types'

type PipWindowActions = {
  startRecording: () => Promise<void>
  stopRecording: () => Promise<void>
  pauseRecording: () => void
  resumeRecording: () => void
}

export type PipWindowMode = 'live-screen-share'

let actions: PipWindowActions | undefined
let pipWindowMode: PipWindowMode = 'live-screen-share'

export function initializePipWindow(pipActions: PipWindowActions) {
  actions = pipActions
  setCommitSideEffect(renderPipWindowContent)
}

export async function openPipWindow(mode: PipWindowMode = 'live-screen-share') {
  pipWindowMode = mode

  if (!supportsDocumentPictureInPicture()) {
    return
  }

  if (state.pipWindow) {
    renderPipWindowContent()
    commit()
    if (mode === 'live-screen-share') {
      await requestLiveScreenShare(getPipMediaDevices(state.pipWindow))
      renderPipWindowContent()
    }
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
    pip.document.body.style.overflow = 'hidden'
    pip.document.body.appendChild(container)

    state.pipWindow = pip
    pip.onpagehide = () => {
      if (pipWindowMode === 'live-screen-share' && !state.recording) {
        stopLiveScreenStream()
      }
      state.pipWindow = null
      commit()
    }

    renderPipWindowContent()
    commit()
    if (mode === 'live-screen-share') {
      await requestLiveScreenShare(getPipMediaDevices(pip))
      renderPipWindowContent()
    }
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to open floating recorder window.')
  }
}

export function closePipWindow() {
  if (state.pipWindow) {
    state.pipWindow.close()
    state.pipWindow = null
  }
}

function renderPipWindowContent() {
  const pip = state.pipWindow
  const container = pip?.document.getElementById('pip-root')
  if (!pip || !container || !actions) return

  preactRender(<LivePipRecorder />, container)
}

const cornerOrder: Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

function PipControls() {
  const activeCorner = state.selectedCorner
  const previewMode = state.previewMode

  return (
    <div class="pip-controls">
      <div class="pip-corner-grid" role="group" aria-label="Camera position">
        {cornerOrder.map((c) => (
          <button
            key={c}
            class={`pip-corner-btn${activeCorner === c ? ' is-active' : ''}`}
            type="button"
            aria-label={cornerLabels[c]}
            aria-pressed={activeCorner === c}
            onClick={() => { state.selectedCorner = c; commit() }}
          />
        ))}
      </div>
      <div class="pip-mode-btns" role="group" aria-label="Preview mode">
        <button
          class={`pip-mode-btn${previewMode === 'screen-only' ? ' is-active' : ''}`}
          type="button"
          aria-label="Screen only"
          aria-pressed={previewMode === 'screen-only'}
          onClick={() => { state.previewMode = 'screen-only'; commit() }}
        >
          <svg viewBox="0 0 16 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="1" y="1" width="14" height="9" rx="1" />
            <path d="M5.5 10v1.5M10.5 10v1.5M4 11.5h8" />
          </svg>
        </button>
        <button
          class={`pip-mode-btn${previewMode === 'camera-and-screen' ? ' is-active' : ''}`}
          type="button"
          aria-label="Camera and screen"
          aria-pressed={previewMode === 'camera-and-screen'}
          onClick={() => { state.previewMode = 'camera-and-screen'; commit() }}
        >
          <svg viewBox="0 0 16 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="1" y="1" width="9" height="7" rx="1" />
            <circle cx="12.5" cy="10.5" r="2.5" />
          </svg>
        </button>
        <button
          class={`pip-mode-btn${previewMode === 'camera-only' ? ' is-active' : ''}`}
          type="button"
          aria-label="Camera only"
          aria-pressed={previewMode === 'camera-only'}
          onClick={() => { state.previewMode = 'camera-only'; commit() }}
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="8" cy="8" r="6" />
            <circle cx="8" cy="8" r="2.5" fill="currentColor" stroke="none" />
          </svg>
        </button>
      </div>
    </div>
  )
}

function LivePipRecorder() {
  const [cameraStream, setCameraStream] = useState(getLiveCameraStream())
  const isRecording = Boolean(state.recording)

  useEffect(() => subscribeLiveCameraStream(setCameraStream), [])

  useEffect(() => {
    if (!state.cameraEnabled && state.previewMode !== 'screen-only') {
      state.previewMode = 'screen-only'
      commit()
    }
  }, [state.cameraEnabled, state.previewMode])

  return (
    <main class="pip-live-share pip-live-recorder">
      <RecorderPreview
        rootClass="floating-recorder pip-camera-recorder"
        stream={cameraStream}
        isRecording={isRecording}
        isPaused={state.recording?.isPaused}
        startedAt={state.recording?.startedAt}
        pausedDuration={state.recording?.pausedDuration}
        pausedAt={state.recording?.pausedAt}
        onToggle={() => {
          if (state.recording) void actions?.stopRecording()
          else void actions?.startRecording()
        }}
        onPauseToggle={() => {
          if (state.recording?.isPaused) actions?.resumeRecording()
          else actions?.pauseRecording()
        }}
      />
      {state.cameraEnabled && <PipControls />}
    </main>
  )
}

export async function requestLiveScreenShare(mediaDevices: MediaDevices | undefined = navigator.mediaDevices) {
  if (!mediaDevices || !('getDisplayMedia' in mediaDevices)) {
    setError('Screen sharing is not supported in this browser.')
    return
  }

  try {
    const stream = await mediaDevices.getDisplayMedia({ video: true, audio: false })
    setLiveScreenStream(stream)

    for (const track of stream.getVideoTracks()) {
      track.addEventListener(
        'ended',
        () => {
          if (state.recording) return
          stopLiveScreenStream(stream)
        },
        { once: true },
      )
    }
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to share screen.')
  }
}

function getPipMediaDevices(pip: Window) {
  return pip.navigator?.mediaDevices ?? navigator.mediaDevices
}
import { render as preactRender } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { supportsDocumentPictureInPicture } from './capabilities'
import { RecorderPreview } from './components/RecorderPreview'
import {
  getLiveCameraStream,
  setLiveScreenStream,
  stopLiveScreenStream,
  subscribeLiveCameraStream,
} from './liveScreenShare'
import { commit, setCommitSideEffect, setError, state } from './state'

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

function LivePipRecorder() {
  const [cameraStream, setCameraStream] = useState(getLiveCameraStream())
  const isRecording = Boolean(state.recording)

  useEffect(() => subscribeLiveCameraStream(setCameraStream), [])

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

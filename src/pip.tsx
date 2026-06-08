import { render as preactRender } from 'preact'
import { supportsDocumentPictureInPicture } from './capabilities'
import { RecorderPreview } from './components/RecorderPreview'
import { commit, setCommitSideEffect, setError, state } from './state'

type PipWindowActions = {
  startRecording: () => Promise<void>
  stopRecording: () => Promise<void>
  pauseRecording: () => void
  resumeRecording: () => void
}

let actions: PipWindowActions | undefined

export function initializePipWindow(pipActions: PipWindowActions) {
  actions = pipActions
  setCommitSideEffect(renderPipWindowContent)
}

export async function openPipWindow() {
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
    pip.document.body.style.overflow = 'hidden'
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
        if (state.recording) void actions?.stopRecording()
        else void actions?.startRecording()
      }}
      onPauseToggle={() => {
        if (state.recording?.isPaused) actions?.resumeRecording()
        else actions?.pauseRecording()
      }}
    />,
    container,
  )
}

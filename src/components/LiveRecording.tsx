import { useEffect, useRef, useState } from 'preact/hooks'
import { cornerLabels } from '../constants'
import { commit, setError, state } from '../state'
import type { Corner } from '../types'

export function LiveRecordingMode() {
  const previewRef = useRef<HTMLDivElement>(null)
  const screenVideoRef = useRef<HTMLVideoElement>(null)
  const cameraVideoRef = useRef<HTMLVideoElement>(null)
  const screenStreamRef = useRef<MediaStream | undefined>(undefined)
  const cameraStreamRef = useRef<MediaStream | undefined>(undefined)
  const [screenShared, setScreenShared] = useState(false)

  useEffect(() => {
    let cancelled = false
    const video = cameraVideoRef.current

    if (!state.cameraEnabled) {
      stopLiveStream(video, cameraStreamRef.current)
      cameraStreamRef.current = undefined
      return
    }

    if (!('mediaDevices' in navigator) || !('getUserMedia' in navigator.mediaDevices)) {
      return
    }

    void navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: false,
    }).then((stream) => {
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      cameraStreamRef.current = stream
      if (video) {
        video.srcObject = stream
        void video.play().catch((error: unknown) => {
          setError(error instanceof Error ? error.message : 'Unable to play live camera preview.')
        })
      }
    }).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : 'Unable to start live camera preview.')
    })

    return () => {
      cancelled = true
      stopLiveStream(video, cameraStreamRef.current)
      cameraStreamRef.current = undefined
    }
  }, [state.cameraEnabled])

  useEffect(() => {
    const preview = previewRef.current
    const screenVideo = screenVideoRef.current
    if (!preview || !screenVideo) return

    const syncPreviewSize = () => {
      fitLivePreviewToScreen(preview, screenVideo)
    }
    const resizeObserver = new ResizeObserver(syncPreviewSize)

    screenVideo.addEventListener('loadedmetadata', syncPreviewSize)
    screenVideo.addEventListener('playing', syncPreviewSize)
    resizeObserver.observe(preview.parentElement ?? preview)
    syncPreviewSize()

    return () => {
      screenVideo.removeEventListener('loadedmetadata', syncPreviewSize)
      screenVideo.removeEventListener('playing', syncPreviewSize)
      resizeObserver.disconnect()
    }
  }, [screenShared])

  useEffect(() => {
    return () => {
      stopLiveStream(screenVideoRef.current, screenStreamRef.current)
      screenStreamRef.current = undefined
    }
  }, [])

  const shareScreen = () => {
    void startLiveScreenShare(screenVideoRef.current, screenStreamRef.current).then((stream) => {
      screenStreamRef.current = stream
      setScreenShared(true)

      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (screenStreamRef.current === stream) {
            stopLiveStream(screenVideoRef.current, stream)
            screenStreamRef.current = undefined
            setScreenShared(false)
          }
        }, { once: true })
      }
    }).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : 'Unable to share screen.')
    })
  }

  return (
    <>
      <main class="live-recording-screen">
        <div id="live-recording-preview" ref={previewRef}>
          <video id="live-screen-video" ref={screenVideoRef} autoplay muted playsInline />
          <video
            id="live-camera-video"
            class={`live-camera-${state.selectedCorner} ${state.cameraEnabled ? '' : 'hidden'}`}
            ref={cameraVideoRef}
            autoplay
            muted
            playsInline
          />
        </div>
        {!screenShared && <button id="share-live-screen" class="primary live-share-button" type="button" onClick={shareScreen}>Share screen</button>}
      </main>
      <div class="live-settings">
        <button id="live-settings-button" class="secondary live-settings-button" type="button">Settings</button>
        <div class="live-settings-dropdown">
          {screenShared && <button id="reshare-live-screen" class="secondary live-reshare-button" type="button" onClick={shareScreen}>Reshare screen</button>}
          <label class="check">
            <input type="checkbox" checked={state.cameraEnabled} onChange={(event) => { state.cameraEnabled = event.currentTarget.checked; commit() }} />
            Show camera
          </label>
          <span class="label">Camera position</span>
          <div class="corner-grid live-corner-grid">
            {Object.entries(cornerLabels).map(([value, label]) => (
              <button class={`corner ${state.selectedCorner === value ? 'selected' : ''}`} type="button" onClick={() => { setLiveCameraCorner(value as Corner, cameraVideoRef.current) }}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

async function startLiveScreenShare(screenVideo: HTMLVideoElement | null, previousStream: MediaStream | undefined) {
  if (!screenVideo || !('mediaDevices' in navigator) || !('getDisplayMedia' in navigator.mediaDevices)) {
    throw new Error('Screen sharing is not supported in this browser.')
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  stopLiveStream(screenVideo, previousStream)
  screenVideo.srcObject = stream
  void screenVideo.play().catch((error: unknown) => {
    setError(error instanceof Error ? error.message : 'Unable to play shared screen preview.')
  })

  return stream
}

function stopLiveStream(video: HTMLVideoElement | null, stream: MediaStream | undefined) {
  stream?.getTracks().forEach((track) => track.stop())
  if (video) {
    video.pause()
    video.srcObject = null
  }
}

function setLiveCameraCorner(corner: Corner, cameraVideo: HTMLVideoElement | null) {
  state.selectedCorner = corner
  syncLiveCameraCornerClass(cameraVideo, corner)
  commit()
}

function syncLiveCameraCornerClass(cameraVideo: HTMLVideoElement | null, corner: Corner) {
  if (!cameraVideo) return

  for (const value of Object.keys(cornerLabels)) {
    cameraVideo.classList.toggle(`live-camera-${value}`, value === corner)
  }
}

function fitLivePreviewToScreen(preview: HTMLDivElement, screenVideo: HTMLVideoElement) {
  const hasScreenSourceSize = Boolean(screenVideo.srcObject && screenVideo.videoWidth && screenVideo.videoHeight)

  if (!hasScreenSourceSize) {
    preview.style.width = '100%'
    preview.style.height = '100%'
    return
  }

  const displaySize = getContainedDisplaySize(preview, screenVideo.videoWidth, screenVideo.videoHeight)
  preview.style.width = `${displaySize.width}px`
  preview.style.height = `${displaySize.height}px`
}

function getContainedDisplaySize(preview: HTMLDivElement, sourceWidth: number, sourceHeight: number) {
  const container = preview.parentElement
  const availableWidth = container?.clientWidth || window.innerWidth || sourceWidth
  const availableHeight = container?.clientHeight || window.innerHeight || sourceHeight
  const scale = Math.min(availableWidth / sourceWidth, availableHeight / sourceHeight)

  return {
    width: sourceWidth * scale,
    height: sourceHeight * scale,
  }
}

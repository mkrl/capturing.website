import { useEffect, useRef, useState } from 'preact/hooks'
import { cornerLabels } from '../constants'
import { getLiveScreenStream, setLiveCameraStream, stopLiveCameraStream, subscribeLiveScreenStream } from '../liveScreenShare'
import { commit, setError, state } from '../state'
import type { Corner } from '../types'
import type { PipWindowMode } from '../pip'
import { useCameraResize } from './useCameraResize'

export function LiveRecordingMode(props: { openPipWindow: (mode: PipWindowMode) => Promise<void> }) {
  const useHtmlInCanvasPreview = true
  const previewRef = useRef<HTMLElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const canvasContentRef = useRef<HTMLDivElement>(null)
  const screenVideoRef = useRef<HTMLVideoElement>(null)
  const cameraVideoRef = useRef<HTMLVideoElement>(null)
  const cameraStreamRef = useRef<MediaStream | undefined>(undefined)
  const [screenStream, setScreenStream] = useState(getLiveScreenStream())
  const [cameraStream, setCameraStream] = useState<MediaStream | undefined>(undefined)
  const cameraResize = useCameraResize()
  const previewMode = state.previewMode
  const screenHidden = previewMode === 'camera-only'
  const showCameraPreview = Boolean(cameraStream) && previewMode !== 'screen-only'
  const cameraFullscreen = previewMode === 'camera-only'

  useEffect(() => {
    if (!state.cameraEnabled && state.previewMode !== 'screen-only') {
      state.previewMode = 'screen-only'
      commit()
    }
  }, [state.cameraEnabled, state.previewMode])

  useEffect(() => {
    let cancelled = false
    const video = cameraVideoRef.current

    if (!state.cameraEnabled) {
      setCameraStream(undefined)
      stopLiveStream(video, cameraStreamRef.current)
      cameraStreamRef.current = undefined
      return
    }

    if (!('mediaDevices' in navigator) || !('getUserMedia' in navigator.mediaDevices)) {
      setCameraStream(undefined)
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
      setCameraStream(stream)
      setLiveCameraStream(stream)
    }).catch((error: unknown) => {
      setCameraStream(undefined)
      setError(error instanceof Error ? error.message : 'Unable to start live camera preview.')
    })

    return () => {
      cancelled = true
      stopLiveStream(video, cameraStreamRef.current)
      cameraStreamRef.current = undefined
    }
  }, [state.cameraEnabled])

  useEffect(() => {
    const video = cameraVideoRef.current
    if (!video) return

    video.srcObject = cameraStream ?? null
    if (cameraStream) {
      void video.play().catch((error: unknown) => {
        setError(error instanceof Error ? error.message : 'Unable to play live camera preview.')
      })
    }
  }, [cameraStream])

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
  }, [screenStream])

  useEffect(() => subscribeLiveScreenStream(setScreenStream), [])

  useEffect(() => {
    if (!useHtmlInCanvasPreview) return

    const canvas = previewCanvasRef.current
    const drawElement = canvasContentRef.current
    if (!canvas || !drawElement) return

    const context = canvas.getContext('2d')
    if (!context) return
    if (typeof context.drawElementImage !== 'function' || typeof canvas.requestPaint !== 'function') {
      return
    }

    const resizeCanvas = () => {
      const entry = (resizeObserverEntries[0] ?? null) as ResizeObserverEntry | null
      const size = (entry as ResizeObserverEntry & {
        devicePixelContentBoxSize?: Array<{ inlineSize: number; blockSize: number }>
      } | null)?.devicePixelContentBoxSize

      if (size?.[0]) {
        canvas.width = size[0].inlineSize
        canvas.height = size[0].blockSize
        return
      }

      const rect = canvas.getBoundingClientRect()
      canvas.width = Math.max(1, Math.round(rect.width * window.devicePixelRatio))
      canvas.height = Math.max(1, Math.round(rect.height * window.devicePixelRatio))
    }

    let resizeObserverEntries: ResizeObserverEntry[] = []
    const resizeObserver = new ResizeObserver((entries) => {
      resizeObserverEntries = entries
      resizeCanvas()
    })

    resizeObserver.observe(canvas, { box: 'device-pixel-content-box' })
    resizeCanvas()

    let rafId = 0
    const paintFrame = () => {
      if (!isVideoPlaying(screenVideoRef.current) && !isVideoPlaying(cameraVideoRef.current)) {
        return
      }

      canvas.requestPaint()
    }

    const tick = () => {
      paintFrame()
      rafId = requestAnimationFrame(tick)
    }

    const onVideoPlay = () => {
      paintFrame()
    }

    screenVideoRef.current?.addEventListener('play', onVideoPlay)
    cameraVideoRef.current?.addEventListener('play', onVideoPlay)

    canvas.onpaint = () => {
      context.reset?.()
      const transform = context.drawElementImage(drawElement, 0, 0)
      drawElement.style.transform = transform.toString()
    }

    rafId = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafId)
      screenVideoRef.current?.removeEventListener('play', onVideoPlay)
      cameraVideoRef.current?.removeEventListener('play', onVideoPlay)
      canvas.onpaint = null
      resizeObserver.disconnect()
    }
  }, [useHtmlInCanvasPreview, screenStream, cameraStream, previewMode])

  useEffect(() => {
    const video = screenVideoRef.current
    if (!video) return

    video.srcObject = screenStream ?? null
    if (screenStream) {
      void video.play().catch((error: unknown) => {
        setError(error instanceof Error ? error.message : 'Unable to play shared screen preview.')
      })
    }
  }, [screenStream])

  const shareScreen = () => {
    void props.openPipWindow('live-screen-share')
  }

  const setPreviewElement = (element: HTMLElement | null) => {
    previewRef.current = element
    previewCanvasRef.current = element instanceof HTMLCanvasElement ? element : null
  }

  const cameraPointerHandlers = !cameraFullscreen
    ? {
      onPointerMove: cameraResize.onPointerMove,
      onPointerDown: cameraResize.onPointerDown,
      onPointerUp: cameraResize.onPointerUp,
      onPointerCancel: cameraResize.onPointerCancel,
      onPointerLeave: cameraResize.onPointerLeave,
    }
    : {}

  const previewContent = (
    <div id="live-recording-preview-content" ref={useHtmlInCanvasPreview ? canvasContentRef : undefined}>
      <video id="live-screen-video" class={screenHidden ? 'invisible' : ''} ref={screenVideoRef} autoplay muted playsInline />
      <video
        id="live-camera-video"
        class={
          `live-camera-${state.selectedCorner} ${
            showCameraPreview ? '' : 'invisible'
          } ${
            cameraFullscreen ? 'live-camera-fullscreen' : ''
          }`
        }
        ref={cameraVideoRef}
        autoplay
        muted
        playsInline
        {...cameraPointerHandlers}
      />
    </div>
  )

  return (
    <>
      <main class="live-recording-screen">
        {state.cameraEnabled && (
          <div class="live-preview-modes" role="group" aria-label="Live preview mode">
            <button
              id="live-preview-mode-screen-only"
              class={`secondary ${previewMode === 'screen-only' ? 'selected' : ''}`}
              type="button"
              onClick={() => { state.previewMode = 'screen-only'; commit() }}
            >
              Screen only
            </button>
            <button
              id="live-preview-mode-camera-and-screen"
              class={`secondary ${previewMode === 'camera-and-screen' ? 'selected' : ''}`}
              type="button"
              onClick={() => { state.previewMode = 'camera-and-screen'; commit() }}
            >
              Camera + screen
            </button>
            <button
              id="live-preview-mode-camera-only"
              class={`secondary ${previewMode === 'camera-only' ? 'selected' : ''}`}
              type="button"
              onClick={() => { state.previewMode = 'camera-only'; commit() }}
            >
              Camera only
            </button>
          </div>
        )}
        {useHtmlInCanvasPreview ? (
          <canvas
            id="live-recording-preview"
            ref={setPreviewElement}
            layoutsubtree
          >
            {previewContent}
          </canvas>
        ) : (
          <div id="live-recording-preview" ref={setPreviewElement}>{previewContent}</div>
        )}
        {!screenStream && <button id="share-live-screen" class="primary live-share-button recording-entry-button" type="button" onClick={shareScreen}>Share screen</button>}
      </main>
      <div class="live-settings">
        <button id="live-settings-button" class="secondary live-settings-button" type="button">Settings</button>
        <div class="live-settings-dropdown">
          {screenStream && <button id="reshare-live-screen" class="secondary live-reshare-button" type="button" disabled={Boolean(state.recording)} onClick={shareScreen}>Reshare screen</button>}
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
          {state.cameraEnabled && (
            <>
              <span class="label">Camera position</span>
              <div class="corner-grid live-corner-grid">
                {Object.entries(cornerLabels).map(([value, label]) => (
                  <button class={`corner ${state.selectedCorner === value ? 'selected' : ''}`} type="button" onClick={() => { setLiveCameraCorner(value as Corner, cameraVideoRef.current) }}>
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}

function stopLiveStream(video: HTMLVideoElement | null, stream: MediaStream | undefined) {
  stopLiveCameraStream(stream)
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

function fitLivePreviewToScreen(preview: HTMLElement, screenVideo: HTMLVideoElement) {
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

function getContainedDisplaySize(preview: HTMLElement, sourceWidth: number, sourceHeight: number) {
  const container = preview.parentElement
  const availableWidth = container?.clientWidth || window.innerWidth || sourceWidth
  const availableHeight = container?.clientHeight || window.innerHeight || sourceHeight
  const scale = Math.min(availableWidth / sourceWidth, availableHeight / sourceHeight)

  return {
    width: sourceWidth * scale,
    height: sourceHeight * scale,
  }
}

function isVideoPlaying(video: HTMLVideoElement | null) {
  return Boolean(video && !video.paused && !video.ended && video.readyState > 1)
}

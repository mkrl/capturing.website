import { useEffect, useRef } from 'preact/hooks'
import { cornerLabels } from '../constants'
import { commit, setError, state } from '../state'
import type { Corner } from '../types'

export function LiveRecordingMode() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    const video = videoRef.current

    if (!state.cameraEnabled) {
      stopLiveCamera(video, streamRef.current)
      streamRef.current = undefined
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

      streamRef.current = stream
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
      stopLiveCamera(video, streamRef.current)
      streamRef.current = undefined
    }
  }, [state.cameraEnabled])

  useEffect(() => {
    const canvas = canvasRef.current
    const video = videoRef.current
    const context = canvas?.getContext('2d')

    if (!canvas || !video || !context) return

    let frame = 0
    const resizeObserver = new ResizeObserver(() => {
      resizeLiveCanvas(canvas)
      canvas.requestPaint?.()
    })

    const draw = () => {
      drawLiveRecordingCanvas(canvas, context, video)
    }

    const requestFrame = () => {
      syncLiveCameraLayout(canvas, video)
      draw()
      canvas.requestPaint?.()
      frame = window.requestAnimationFrame(requestFrame)
    }

    canvas.onpaint = draw
    video.addEventListener('loadedmetadata', draw)
    video.addEventListener('playing', draw)
    resizeLiveCanvas(canvas)
    requestFrame()
    resizeObserver.observe(canvas)

    return () => {
      canvas.onpaint = null
      video.removeEventListener('loadedmetadata', draw)
      video.removeEventListener('playing', draw)
      resizeObserver.disconnect()
      window.cancelAnimationFrame(frame)
    }
  }, [state.cameraEnabled, state.selectedCorner])

  return (
    <main class="live-recording-screen">
      <canvas id="live-recording-canvas" ref={canvasRef} layoutsubtree>
        <video id="live-camera-video" ref={videoRef} autoplay muted playsInline />
      </canvas>
      <div class="live-settings">
        <button id="live-settings-button" class="secondary live-settings-button" type="button">Settings</button>
        <div class="live-settings-dropdown">
          <label class="check">
            <input type="checkbox" checked={state.cameraEnabled} onChange={(event) => { state.cameraEnabled = event.currentTarget.checked; commit() }} />
            Show camera
          </label>
          <span class="label">Camera position</span>
          <div class="corner-grid live-corner-grid">
            {Object.entries(cornerLabels).map(([value, label]) => (
              <button class={`corner ${state.selectedCorner === value ? 'selected' : ''}`} type="button" onClick={() => { state.selectedCorner = value as Corner; commit() }}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <button id="share-live-screen" class="primary live-share-button" type="button">Share screen</button>
    </main>
  )
}

function stopLiveCamera(video: HTMLVideoElement | null, stream: MediaStream | undefined) {
  stream?.getTracks().forEach((track) => track.stop())
  if (video) {
    video.pause()
    video.srcObject = null
  }
}

function resizeLiveCanvas(canvas: HTMLCanvasElement) {
  const width = Math.max(1, Math.round(canvas.clientWidth * window.devicePixelRatio))
  const height = Math.max(1, Math.round(canvas.clientHeight * window.devicePixelRatio))

  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
}

function drawLiveRecordingCanvas(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, video: HTMLVideoElement) {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const pixelRatio = window.devicePixelRatio || 1
  const camera = syncLiveCameraLayout(canvas, video)

  context.reset()
  context.scale(pixelRatio, pixelRatio)
  context.fillStyle = '#111111'
  context.fillRect(0, 0, width, height)

  if (!camera || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    return
  }

  drawVideoCover(context, video, camera)
}

function syncLiveCameraLayout(canvas: HTMLCanvasElement, video: HTMLVideoElement) {
  if (!state.cameraEnabled) {
    video.style.transform = ''
    video.style.width = '0'
    video.style.height = '0'
    return undefined
  }

  const camera = getLiveCameraRect(canvas.clientWidth, canvas.clientHeight, state.selectedCorner)
  video.style.width = `${camera.width}px`
  video.style.height = `${camera.height}px`
  video.style.transform = `translate(${camera.x}px, ${camera.y}px)`

  return camera
}

function drawVideoCover(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  camera: { x: number; y: number; width: number; height: number },
) {
  const sourceWidth = video.videoWidth || camera.width
  const sourceHeight = video.videoHeight || camera.height
  const sourceRatio = sourceWidth / sourceHeight
  const targetRatio = camera.width / camera.height
  let sourceX = 0
  let sourceY = 0
  let croppedWidth = sourceWidth
  let croppedHeight = sourceHeight

  if (sourceRatio > targetRatio) {
    croppedWidth = sourceHeight * targetRatio
    sourceX = (sourceWidth - croppedWidth) / 2
  } else {
    croppedHeight = sourceWidth / targetRatio
    sourceY = (sourceHeight - croppedHeight) / 2
  }

  context.drawImage(
    video,
    sourceX,
    sourceY,
    croppedWidth,
    croppedHeight,
    camera.x,
    camera.y,
    camera.width,
    camera.height,
  )
}

function getLiveCameraRect(width: number, height: number, corner: Corner) {
  const margin = 24
  const cameraWidth = Math.min(Math.max(220, width * 0.24), Math.max(220, width - margin * 2))
  const cameraHeight = cameraWidth * 9 / 16
  const left = margin
  const right = Math.max(margin, width - cameraWidth - margin)
  const top = margin
  const bottom = Math.max(margin, height - cameraHeight - margin)

  return {
    x: corner.endsWith('right') ? right : left,
    y: corner.startsWith('bottom') ? bottom : top,
    width: cameraWidth,
    height: cameraHeight,
  }
}

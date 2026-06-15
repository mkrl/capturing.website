import { useEffect, useRef } from 'preact/hooks'
import { cornerLabels } from '../constants'
import { commit, setError, state } from '../state'
import type { Corner } from '../types'

export function LiveRecordingMode() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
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
    const cameraFrame = frameRef.current
    const video = videoRef.current
    const context = canvas?.getContext('2d')

    if (!canvas || !cameraFrame || !video || !context) return

    let frame = 0
    const resizeObserver = new ResizeObserver(() => {
      resizeLiveCanvas(canvas)
      canvas.requestPaint?.()
    })

    const draw = () => {
      drawLiveRecordingCanvas(canvas, context, cameraFrame, video)
    }

    const requestFrame = () => {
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
        <div
          id="live-camera-frame"
          class={`live-camera-frame live-camera-${state.selectedCorner} ${state.cameraEnabled ? '' : 'hidden'}`}
          ref={frameRef}
        >
          <video id="live-camera-video" ref={videoRef} autoplay muted playsInline />
        </div>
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
              <button class={`corner ${state.selectedCorner === value ? 'selected' : ''}`} type="button" onClick={() => { setLiveCameraCorner(value as Corner, frameRef.current) }}>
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

function setLiveCameraCorner(corner: Corner, cameraFrame: HTMLDivElement | null) {
  state.selectedCorner = corner
  syncLiveCameraCornerClass(cameraFrame, corner)
  commit()
}

function syncLiveCameraCornerClass(cameraFrame: HTMLDivElement | null, corner: Corner) {
  if (!cameraFrame) return

  for (const value of Object.keys(cornerLabels)) {
    cameraFrame.classList.toggle(`live-camera-${value}`, value === corner)
  }
}

function resizeLiveCanvas(canvas: HTMLCanvasElement) {
  const width = Math.max(1, Math.round(canvas.clientWidth * window.devicePixelRatio))
  const height = Math.max(1, Math.round(canvas.clientHeight * window.devicePixelRatio))

  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
}

function drawLiveRecordingCanvas(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  cameraFrame: HTMLDivElement,
  video: HTMLVideoElement,
) {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const pixelRatio = window.devicePixelRatio || 1

  context.reset()
  context.scale(pixelRatio, pixelRatio)
  context.fillStyle = '#111111'
  context.fillRect(0, 0, width, height)

  if (!state.cameraEnabled || !cameraFrame.offsetWidth || !cameraFrame.offsetHeight) {
    return
  }

  const cameraFrameRect = getCameraFrameRect(canvas, cameraFrame, state.selectedCorner)

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    drawLiveVideoInFrame(context, video, getCameraContentRect(cameraFrame, cameraFrameRect), getComputedStyle(video).objectFit)
  }

  drawCameraFrame(context, cameraFrame, cameraFrameRect)
}

function drawLiveVideoInFrame(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  camera: CameraContentRect,
  objectFit: string,
) {
  context.save()
  context.beginPath()
  context.roundRect(camera.x, camera.y, camera.width, camera.height, camera.radius)
  context.clip()
  drawLiveVideoContent(context, video, camera, objectFit)
  context.restore()
}

type CameraContentRect = { x: number; y: number; width: number; height: number; radius: number }
type CanvasRelativeRect = { x: number; y: number; width: number; height: number }

function drawCameraFrame(
  context: CanvasRenderingContext2D,
  cameraFrame: HTMLDivElement,
  cameraFrameRect: CanvasRelativeRect,
) {
  let transform: DOMMatrix | undefined

  if (context.drawElementImage) {
    transform = context.drawElementImage(cameraFrame, cameraFrameRect.x, cameraFrameRect.y, cameraFrameRect.width, cameraFrameRect.height)
  } else {
    transform = context.drawElement?.(cameraFrame, cameraFrameRect.x, cameraFrameRect.y, cameraFrameRect.width, cameraFrameRect.height)
  }

  if (transform) {
    cameraFrame.style.transform = transform.toString()
  }
}

function drawLiveVideoContent(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  camera: { x: number; y: number; width: number; height: number },
  objectFit: string,
) {
  const sourceWidth = video.videoWidth || camera.width
  const sourceHeight = video.videoHeight || camera.height
  const sourceRatio = sourceWidth / sourceHeight
  const targetRatio = camera.width / camera.height
  let sourceX = 0
  let sourceY = 0
  let croppedWidth = sourceWidth
  let croppedHeight = sourceHeight
  let targetX = camera.x
  let targetY = camera.y
  let targetWidth = camera.width
  let targetHeight = camera.height

  if (objectFit === 'contain') {
    if (sourceRatio > targetRatio) {
      targetHeight = camera.width / sourceRatio
      targetY = camera.y + (camera.height - targetHeight) / 2
    } else {
      targetWidth = camera.height * sourceRatio
      targetX = camera.x + (camera.width - targetWidth) / 2
    }
  } else if (sourceRatio > targetRatio) {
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
    targetX,
    targetY,
    targetWidth,
    targetHeight,
  )
}

function getCameraContentRect(cameraFrame: HTMLDivElement, cameraFrameRect: CanvasRelativeRect) {
  const style = getComputedStyle(cameraFrame)
  const borderLeft = getCssPixel(style.borderLeftWidth)
  const borderRight = getCssPixel(style.borderRightWidth)
  const borderTop = getCssPixel(style.borderTopWidth)
  const borderBottom = getCssPixel(style.borderBottomWidth)
  const paddingLeft = getCssPixel(style.paddingLeft)
  const paddingRight = getCssPixel(style.paddingRight)
  const paddingTop = getCssPixel(style.paddingTop)
  const paddingBottom = getCssPixel(style.paddingBottom)
  const x = cameraFrameRect.x + borderLeft + paddingLeft
  const y = cameraFrameRect.y + borderTop + paddingTop
  const width = Math.max(0, cameraFrameRect.width - borderLeft - borderRight - paddingLeft - paddingRight)
  const height = Math.max(0, cameraFrameRect.height - borderTop - borderBottom - paddingTop - paddingBottom)
  const radius = Math.max(0, getCssPixel(style.borderTopLeftRadius) - Math.max(borderLeft, borderTop))

  return { x, y, width, height, radius }
}

function getCameraFrameRect(canvas: HTMLCanvasElement, element: HTMLElement, corner: Corner): CanvasRelativeRect {
  const elementRect = element.getBoundingClientRect()
  const margin = getCssPixel(getComputedStyle(element).getPropertyValue('--live-camera-margin'))
  const right = Math.max(margin, canvas.clientWidth - elementRect.width - margin)
  const bottom = Math.max(margin, canvas.clientHeight - elementRect.height - margin)

  return {
    x: corner.endsWith('right') ? right : margin,
    y: corner.startsWith('bottom') ? bottom : margin,
    width: elementRect.width,
    height: elementRect.height,
  }
}

function getCssPixel(value: string) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

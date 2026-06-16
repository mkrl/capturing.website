import { useEffect, useRef, useState } from 'preact/hooks'
import { cornerLabels } from '../constants'
import { commit, setError, state } from '../state'
import type { Corner } from '../types'

export function LiveRecordingMode() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const screenVideoRef = useRef<HTMLVideoElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const screenStreamRef = useRef<MediaStream | undefined>(undefined)
  const streamRef = useRef<MediaStream | undefined>(undefined)
  const [screenShared, setScreenShared] = useState(false)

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
    const screenVideo = screenVideoRef.current
    const video = videoRef.current
    const context = canvas?.getContext('2d')

    if (!canvas || !cameraFrame || !screenVideo || !video || !context) return

    let frame = 0
    const draw = () => {
      drawLiveRecordingCanvas(canvas, context, screenVideo, cameraFrame, video)
    }
    const resizeAndDraw = () => {
      resizeLiveCanvas(canvas, screenVideo)
      draw()
    }
    const resizeObserver = new ResizeObserver(() => {
      resizeAndDraw()
      canvas.requestPaint?.()
    })

    const requestFrame = () => {
      resizeAndDraw()
      canvas.requestPaint?.()
      frame = window.requestAnimationFrame(requestFrame)
    }

    canvas.onpaint = resizeAndDraw
    screenVideo.addEventListener('loadedmetadata', resizeAndDraw)
    screenVideo.addEventListener('playing', resizeAndDraw)
    video.addEventListener('loadedmetadata', resizeAndDraw)
    video.addEventListener('playing', resizeAndDraw)
    resizeAndDraw()
    requestFrame()
    resizeObserver.observe(canvas)

    return () => {
      canvas.onpaint = null
      screenVideo.removeEventListener('loadedmetadata', resizeAndDraw)
      screenVideo.removeEventListener('playing', resizeAndDraw)
      video.removeEventListener('loadedmetadata', resizeAndDraw)
      video.removeEventListener('playing', resizeAndDraw)
      resizeObserver.disconnect()
      window.cancelAnimationFrame(frame)
    }
  }, [screenShared, state.cameraEnabled, state.selectedCorner])

  useEffect(() => {
    return () => {
      stopLiveScreenShare(screenVideoRef.current, screenStreamRef.current)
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
            stopLiveScreenShare(screenVideoRef.current, stream)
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
    <main class="live-recording-screen">
      <canvas id="live-recording-canvas" ref={canvasRef} layoutsubtree>
        <video id="live-screen-video" ref={screenVideoRef} autoplay muted playsInline />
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
          {screenShared && <button id="reshare-live-screen" class="secondary live-reshare-button" type="button" onClick={shareScreen}>Reshare screen</button>}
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
      {!screenShared && <button id="share-live-screen" class="primary live-share-button" type="button" onClick={shareScreen}>Share screen</button>}
    </main>
  )
}

async function startLiveScreenShare(screenVideo: HTMLVideoElement | null, previousStream: MediaStream | undefined) {
  if (!screenVideo || !('mediaDevices' in navigator) || !('getDisplayMedia' in navigator.mediaDevices)) {
    throw new Error('Screen sharing is not supported in this browser.')
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  stopLiveScreenShare(screenVideo, previousStream)
  screenVideo.srcObject = stream
  void screenVideo.play().catch((error: unknown) => {
    setError(error instanceof Error ? error.message : 'Unable to play shared screen preview.')
  })

  return stream
}

function stopLiveScreenShare(video: HTMLVideoElement | null, stream: MediaStream | undefined) {
  stream?.getTracks().forEach((track) => track.stop())
  if (video) {
    video.pause()
    video.srcObject = null
  }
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

function resizeLiveCanvas(canvas: HTMLCanvasElement, screenVideo: HTMLVideoElement) {
  const hasScreenSourceSize = Boolean(screenVideo.videoWidth && screenVideo.videoHeight)
  const width = Math.max(1, Math.round(hasScreenSourceSize ? screenVideo.videoWidth : canvas.clientWidth * window.devicePixelRatio))
  const height = Math.max(1, Math.round(hasScreenSourceSize ? screenVideo.videoHeight : canvas.clientHeight * window.devicePixelRatio))

  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height

  if (hasScreenSourceSize) {
    const displaySize = getContainedDisplaySize(canvas, width, height)
    canvas.style.width = `${displaySize.width}px`
    canvas.style.height = `${displaySize.height}px`
  } else {
    canvas.style.width = '100%'
    canvas.style.height = '100%'
  }
}

function drawLiveRecordingCanvas(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  screenVideo: HTMLVideoElement,
  cameraFrame: HTMLDivElement,
  video: HTMLVideoElement,
) {
  const isScreenShared = screenVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Boolean(screenVideo.videoWidth && screenVideo.videoHeight)
  const width = isScreenShared ? canvas.width : canvas.clientWidth
  const height = isScreenShared ? canvas.height : canvas.clientHeight
  const pixelRatio = window.devicePixelRatio || 1
  const canvasScale = getCanvasScale(canvas, isScreenShared)

  context.reset()
  if (!isScreenShared) {
    context.scale(pixelRatio, pixelRatio)
  }
  context.fillStyle = '#111111'
  context.fillRect(0, 0, width, height)

  if (isScreenShared) {
    context.drawImage(screenVideo, 0, 0, width, height)
  }

  if (!state.cameraEnabled || !cameraFrame.offsetWidth || !cameraFrame.offsetHeight) {
    return
  }

  const cameraFrameRect = getCameraFrameRect(width, height, cameraFrame, state.selectedCorner, canvasScale)

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    drawLiveVideoInFrame(context, video, getCameraContentRect(cameraFrame, cameraFrameRect, canvasScale), getComputedStyle(video).objectFit)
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
type CanvasScale = { uniform: number }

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

function getCameraContentRect(cameraFrame: HTMLDivElement, cameraFrameRect: CanvasRelativeRect, canvasScale: CanvasScale) {
  const style = getComputedStyle(cameraFrame)
  const borderLeft = getCssPixel(style.borderLeftWidth) * canvasScale.uniform
  const borderRight = getCssPixel(style.borderRightWidth) * canvasScale.uniform
  const borderTop = getCssPixel(style.borderTopWidth) * canvasScale.uniform
  const borderBottom = getCssPixel(style.borderBottomWidth) * canvasScale.uniform
  const paddingLeft = getCssPixel(style.paddingLeft) * canvasScale.uniform
  const paddingRight = getCssPixel(style.paddingRight) * canvasScale.uniform
  const paddingTop = getCssPixel(style.paddingTop) * canvasScale.uniform
  const paddingBottom = getCssPixel(style.paddingBottom) * canvasScale.uniform
  const x = cameraFrameRect.x + borderLeft + paddingLeft
  const y = cameraFrameRect.y + borderTop + paddingTop
  const width = Math.max(0, cameraFrameRect.width - borderLeft - borderRight - paddingLeft - paddingRight)
  const height = Math.max(0, cameraFrameRect.height - borderTop - borderBottom - paddingTop - paddingBottom)
  const radius = Math.max(0, getCssPixel(style.borderTopLeftRadius) * canvasScale.uniform - Math.max(borderLeft, borderTop))

  return { x, y, width, height, radius }
}

function getCameraFrameRect(
  canvasWidth: number,
  canvasHeight: number,
  element: HTMLElement,
  corner: Corner,
  canvasScale: CanvasScale,
): CanvasRelativeRect {
  const width = element.offsetWidth * canvasScale.uniform
  const height = element.offsetHeight * canvasScale.uniform
  const margin = getCssPixel(getComputedStyle(element).getPropertyValue('--live-camera-margin')) * canvasScale.uniform
  const right = Math.max(margin, canvasWidth - width - margin)
  const bottom = Math.max(margin, canvasHeight - height - margin)

  return {
    x: corner.endsWith('right') ? right : margin,
    y: corner.startsWith('bottom') ? bottom : margin,
    width,
    height,
  }
}

function getCanvasScale(canvas: HTMLCanvasElement, isScreenShared: boolean): CanvasScale {
  if (!isScreenShared) return { uniform: 1 }

  const x = canvas.width / Math.max(1, canvas.clientWidth)
  const y = canvas.height / Math.max(1, canvas.clientHeight)

  return { uniform: Math.min(x, y) }
}

function getContainedDisplaySize(canvas: HTMLCanvasElement, sourceWidth: number, sourceHeight: number) {
  const container = canvas.parentElement
  const availableWidth = container?.clientWidth || window.innerWidth || sourceWidth
  const availableHeight = container?.clientHeight || window.innerHeight || sourceHeight
  const scale = Math.min(availableWidth / sourceWidth, availableHeight / sourceHeight)

  return {
    width: sourceWidth * scale,
    height: sourceHeight * scale,
  }
}

function getCssPixel(value: string) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

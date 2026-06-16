import { useRef } from 'preact/hooks'

type CameraResizeRegion =
  | 'corner-top-left'
  | 'corner-top-right'
  | 'corner-bottom-left'
  | 'corner-bottom-right'
  | 'edge-top'
  | 'edge-right'
  | 'edge-bottom'
  | 'edge-left'

type CameraResizeDrag = {
  region: CameraResizeRegion
  startX: number
  startY: number
  startSize: number
  startRadius: number
}

const cameraResizeClasses = [
  'live-camera-resize-radius-nwse',
  'live-camera-resize-radius-nesw',
  'live-camera-resize-size-ns',
  'live-camera-resize-size-ew',
]
const cameraCornerHandleSize = 48
const cameraEdgeHandleSize = 24

export function useCameraResize() {
  const cameraResizeDragRef = useRef<CameraResizeDrag | undefined>(undefined)

  return {
    onPointerMove(event: PointerEvent) {
      const cameraVideo = event.currentTarget as HTMLVideoElement
      const drag = cameraResizeDragRef.current
      if (!drag) {
        setCameraResizeClass(cameraVideo, getCameraResizeRegion(cameraVideo, event))
        return
      }

      event.preventDefault()
      if (isCameraCornerRegion(drag.region)) {
        const delta = getDominantDelta(event.clientX - drag.startX, event.clientY - drag.startY)
        const radius = clamp(drag.startRadius + delta, 0, drag.startSize / 2)
        cameraVideo.style.setProperty('--live-camera-border-radius', `${Math.round(radius)}px`)
        return
      }

      const delta = getCameraSizeDragDelta(drag.region, event.clientX - drag.startX, event.clientY - drag.startY)
      const maxSize = getMaxCameraSize(cameraVideo)
      const size = clamp(drag.startSize + delta, 96, maxSize)
      cameraVideo.style.setProperty('--live-camera-size', `${Math.round(size)}px`)
      const radius = parseCssPixelValue(getComputedStyle(cameraVideo).getPropertyValue('--live-camera-border-radius'))
      if (radius > size / 2) {
        cameraVideo.style.setProperty('--live-camera-border-radius', `${Math.round(size / 2)}px`)
      }
    },

    onPointerDown(event: PointerEvent) {
      const cameraVideo = event.currentTarget as HTMLVideoElement
      const region = getCameraResizeRegion(cameraVideo, event)
      if (!region) return

      event.preventDefault()
      cameraVideo.setPointerCapture(event.pointerId)
      cameraVideo.classList.add('live-camera-is-resizing')
      setCameraResizeClass(cameraVideo, region)
      const styles = getComputedStyle(cameraVideo)
      cameraResizeDragRef.current = {
        region,
        startX: event.clientX,
        startY: event.clientY,
        startSize: cameraVideo.getBoundingClientRect().width,
        startRadius: parseCssPixelValue(styles.getPropertyValue('--live-camera-border-radius') || styles.borderTopLeftRadius),
      }
    },

    onPointerUp(event: PointerEvent) {
      endCameraResize(cameraResizeDragRef, event)
    },

    onPointerCancel(event: PointerEvent) {
      endCameraResize(cameraResizeDragRef, event)
    },

    onPointerLeave(event: PointerEvent) {
      const cameraVideo = event.currentTarget as HTMLVideoElement
      if (cameraResizeDragRef.current) return

      setCameraResizeClass(cameraVideo)
    },
  }
}

function getCameraResizeRegion(cameraVideo: HTMLVideoElement, event: PointerEvent): CameraResizeRegion | undefined {
  if (cameraVideo.classList.contains('hidden')) return undefined

  const rect = cameraVideo.getBoundingClientRect()
  const x = event.clientX - rect.left
  const y = event.clientY - rect.top
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return undefined

  const cornerSize = Math.min(cameraCornerHandleSize, rect.width / 3, rect.height / 3)
  const edgeSize = Math.min(cameraEdgeHandleSize, rect.width / 4, rect.height / 4)
  const nearLeft = x <= cornerSize
  const nearRight = x >= rect.width - cornerSize
  const nearTop = y <= cornerSize
  const nearBottom = y >= rect.height - cornerSize

  if (nearLeft && nearTop) return 'corner-top-left'
  if (nearRight && nearTop) return 'corner-top-right'
  if (nearLeft && nearBottom) return 'corner-bottom-left'
  if (nearRight && nearBottom) return 'corner-bottom-right'

  if (y <= edgeSize) return 'edge-top'
  if (x >= rect.width - edgeSize) return 'edge-right'
  if (y >= rect.height - edgeSize) return 'edge-bottom'
  if (x <= edgeSize) return 'edge-left'
  return undefined
}

function setCameraResizeClass(cameraVideo: HTMLVideoElement, region?: CameraResizeRegion) {
  cameraVideo.classList.remove(...cameraResizeClasses)
  if (!region) return

  if (region === 'corner-top-left' || region === 'corner-bottom-right') {
    cameraVideo.classList.add('live-camera-resize-radius-nwse')
    return
  }

  if (region === 'corner-top-right' || region === 'corner-bottom-left') {
    cameraVideo.classList.add('live-camera-resize-radius-nesw')
    return
  }

  cameraVideo.classList.add(region === 'edge-top' || region === 'edge-bottom'
    ? 'live-camera-resize-size-ns'
    : 'live-camera-resize-size-ew')
}

function endCameraResize(
  cameraResizeDragRef: { current: CameraResizeDrag | undefined },
  event: PointerEvent,
) {
  const cameraVideo = event.currentTarget as HTMLVideoElement
  if (!cameraResizeDragRef.current) return

  cameraResizeDragRef.current = undefined
  cameraVideo.classList.remove('live-camera-is-resizing')
  if (cameraVideo.hasPointerCapture(event.pointerId)) {
    cameraVideo.releasePointerCapture(event.pointerId)
  }
  setCameraResizeClass(cameraVideo, getCameraResizeRegion(cameraVideo, event))
}

function isCameraCornerRegion(region: CameraResizeRegion) {
  return region.startsWith('corner-')
}

function getDominantDelta(x: number, y: number) {
  return Math.abs(x) > Math.abs(y) ? x : y
}

function getCameraSizeDragDelta(region: CameraResizeRegion, x: number, y: number) {
  if (region === 'edge-left') return -x
  if (region === 'edge-right') return x
  if (region === 'edge-top') return -y
  if (region === 'edge-bottom') return y
  return getDominantDelta(x, y)
}

function getMaxCameraSize(cameraVideo: HTMLVideoElement) {
  const preview = cameraVideo.parentElement
  if (!preview) return Math.max(96, cameraVideo.getBoundingClientRect().width)

  return Math.max(96, Math.min(preview.clientWidth, preview.clientHeight) - 16)
}

function parseCssPixelValue(value: string) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

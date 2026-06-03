import { useEffect, useRef, useState } from 'preact/hooks'

function RecordingTimer(props: { startedAt: number; pausedDuration: number; isPaused: boolean; pausedAt?: number }) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    const tick = () => {
      const now = performance.now()
      const paused = props.pausedDuration + (props.isPaused && props.pausedAt !== undefined ? now - props.pausedAt : 0)
      setElapsed(now - props.startedAt - paused)
    }
    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [props.startedAt, props.pausedDuration, props.isPaused, props.pausedAt])

  const totalSeconds = Math.floor(elapsed / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const display = hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`

  return <div class="recording-timer">{display}</div>
}

export function RecorderPreview(props: {
  rootClass: string
  stream?: MediaStream
  isRecording: boolean
  onToggle: () => void
  onPauseToggle: () => void
  isPaused?: boolean
  startedAt?: number
  pausedDuration?: number
  pausedAt?: number
}) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (videoRef.current && props.stream) {
      videoRef.current.srcObject = props.stream
    }
  }, [props.stream])

  return (
    <div class={`${props.rootClass} ${props.isRecording ? 'is-recording' : ''} ${props.isRecording && props.isPaused ? 'is-paused' : ''}`}>
      {props.stream ? <video ref={videoRef} autoplay muted playsInline /> : <div class="floating-camera-placeholder">NO CAM</div>}
      {props.isRecording && props.startedAt !== undefined ? (
        <RecordingTimer
          startedAt={props.startedAt}
          pausedDuration={props.pausedDuration ?? 0}
          isPaused={props.isPaused ?? false}
          pausedAt={props.pausedAt}
        />
      ) : null}
      <div class="recorder-controls">
        {props.isRecording ? (
          <button
            class="pause-toggle"
            type="button"
            aria-label={props.isPaused ? 'Resume recording' : 'Pause recording'}
            onClick={props.onPauseToggle}
          >
            {props.isPaused ? '▶' : '⏸'}
          </button>
        ) : null}
        <button class="record-toggle" type="button" aria-label={props.isRecording ? 'Stop recording' : 'Start recording'} onClick={props.onToggle}>
          <span />
        </button>
      </div>
    </div>
  )
}

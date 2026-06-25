import { useEffect, useRef, useState } from 'preact/hooks'
import { commit, state } from '../state'

export function TrimTimeline() {
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [activeDrag, setActiveDrag] = useState<'start' | 'end' | 'playhead' | null>(null)

  const timelineRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const video = document.querySelector<HTMLVideoElement>('#preview-video')
    if (!video) return
    videoRef.current = video

    const handleLoadedMetadata = () => {
      if (video.duration === Infinity) {
        // Chrome WebM duration bug: seek to the end to force the browser to calculate the duration
        video.currentTime = 1e9
        const tempTimeUpdate = () => {
          video.removeEventListener('timeupdate', tempTimeUpdate)
          video.currentTime = 0
          const realDuration = video.duration
          if (Number.isFinite(realDuration) && realDuration > 0) {
            setDuration(realDuration)
            if (state.trimEnd === 0 || state.trimEnd > realDuration) {
              state.trimEnd = realDuration
              commit()
            }
          }
        }
        video.addEventListener('timeupdate', tempTimeUpdate)
      } else {
        const realDuration = video.duration
        if (Number.isFinite(realDuration) && realDuration > 0) {
          setDuration(realDuration)
          if (state.trimEnd === 0 || state.trimEnd > realDuration) {
            state.trimEnd = realDuration
            commit()
          }
        }
      }
    }

    const handleTimeUpdate = () => {
      if (!Number.isFinite(video.duration) || video.duration === Infinity) return
      setCurrentTime(video.currentTime)
      if (video.currentTime >= state.trimEnd) {
        video.currentTime = state.trimStart
        setCurrentTime(state.trimStart)
      }
    }

    const handlePlay = () => setIsPlaying(true)
    const handlePause = () => setIsPlaying(false)
    const handleEnded = () => {
      setIsPlaying(false)
      video.currentTime = state.trimStart
    }

    video.addEventListener('loadedmetadata', handleLoadedMetadata)
    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('play', handlePlay)
    video.addEventListener('pause', handlePause)
    video.addEventListener('ended', handleEnded)

    if (video.readyState >= 1) {
      handleLoadedMetadata()
    }

    return () => {
      video.removeEventListener('loadedmetadata', handleLoadedMetadata)
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('play', handlePlay)
      video.removeEventListener('pause', handlePause)
      video.removeEventListener('ended', handleEnded)
    }
  }, [state.selectedRecordingId])

  const togglePlay = () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      if (video.currentTime >= state.trimEnd || video.currentTime < state.trimStart) {
        video.currentTime = state.trimStart
      }
      video.play().catch(console.error)
    } else {
      video.pause()
    }
  }

  const updateValueFromPointer = (e: PointerEvent, dragType: 'start' | 'end' | 'playhead') => {
    const track = timelineRef.current
    const video = videoRef.current
    if (!track || !Number.isFinite(duration) || duration <= 0) return

    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return

    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    if (!Number.isFinite(pct)) return

    const time = pct * duration
    if (!Number.isFinite(time)) return

    if (dragType === 'start') {
      const newStart = Math.min(time, state.trimEnd - 0.1)
      state.trimStart = Math.max(0, newStart)
      commit()
      if (video && Number.isFinite(state.trimStart)) {
        video.currentTime = state.trimStart
      }
    } else if (dragType === 'end') {
      const newEnd = Math.max(time, state.trimStart + 0.1)
      state.trimEnd = Math.min(duration, newEnd)
      commit()
      if (video && Number.isFinite(state.trimEnd)) {
        video.currentTime = state.trimEnd
      }
    } else if (dragType === 'playhead') {
      const clampedTime = Math.max(state.trimStart, Math.min(state.trimEnd, time))
      if (video && Number.isFinite(clampedTime)) {
        video.currentTime = clampedTime
      }
    }
  }

  useEffect(() => {
    if (!activeDrag) return

    const handlePointerMove = (e: PointerEvent) => {
      updateValueFromPointer(e, activeDrag)
    }

    const handlePointerUp = () => {
      setActiveDrag(null)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
    }
  }, [activeDrag, duration])

  const startPercent = duration > 0 ? (state.trimStart / duration) * 100 : 0
  const endPercent = duration > 0 ? (state.trimEnd / duration) * 100 : 100
  const currentPercent = duration > 0 ? (currentTime / duration) * 100 : 0

  const formatTime = (time: number) => {
    const totalSeconds = Math.floor(time)
    const mins = Math.floor(totalSeconds / 60)
    const secs = totalSeconds % 60
    const ms = Math.floor((time % 1) * 10)
    return `${mins}:${String(secs).padStart(2, '0')}.${ms}`
  }

  const trimmedDuration = Math.max(0, state.trimEnd - state.trimStart)

  return (
    <div class="trim-timeline-wrapper">
      <div
        class="trim-timeline-track-container"
        ref={timelineRef}
        onPointerDown={(e) => {
          setActiveDrag('playhead')
          updateValueFromPointer(e, 'playhead')
        }}
      >
        <div class="trim-timeline-track">
          <div
            class="trim-timeline-active-range"
            style={{
              left: `${startPercent}%`,
              width: `${endPercent - startPercent}%`,
            }}
          />
          <div
            class="trim-handle trim-handle-start"
            style={{ left: `${startPercent}%` }}
            onPointerDown={(e) => {
              e.stopPropagation()
              setActiveDrag('start')
            }}
          />
          <div
            class="trim-handle trim-handle-end"
            style={{ left: `${endPercent}%` }}
            onPointerDown={(e) => {
              e.stopPropagation()
              setActiveDrag('end')
            }}
          />
          <div
            class="trim-playhead"
            style={{ left: `${currentPercent}%` }}
          />
        </div>
      </div>
      <div class="trim-timeline-controls">
        <button
          class="trim-play-pause-btn secondary"
          type="button"
          onClick={togglePlay}
        >
          {isPlaying ? '⏸ Pause' : '▶ Play'}
        </button>
        <div class="trim-time-display">
          <span>Trim: {formatTime(state.trimStart)} - {formatTime(state.trimEnd)}</span>
          <span style={{ marginLeft: '12px', fontWeight: 'bold' }}>
            Duration: {trimmedDuration.toFixed(1)}s
          </span>
        </div>
      </div>
    </div>
  )
}

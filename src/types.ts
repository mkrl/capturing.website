export type AppMode = 'setup' | 'ready' | 'recording' | 'live-recording' | 'processing'

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export type FinalFormat =
  | 'mp4-avc'
  | 'mp4-avc-opus'
  | 'mp4-hevc'
  | 'mp4-hevc-opus'
  | 'mp4-av1'
  | 'mp4-av1-opus'
  | 'webm-av1'
  | 'webm-vp9'
  | 'webm-vp8'
  | 'mkv-avc'
  | 'mkv-hevc'
  | 'mkv-av1'
  | 'ivf-vp8'

export type StorageKind = 'local' | 'opfs'

export type RecordingStatus = 'recording' | 'finished' | 'processed'
export type RecordingMode = 'separate-tracks' | 'live'

export type RecordingManifest = {
  id: string
  createdAt: string
  status: RecordingStatus
  recordingMode?: RecordingMode
  screenFile: string
  cameraFile?: string
  processedFile?: string
  microphone?: boolean
  screen: {
    width: number
    height: number
    frameRate: number
  }
  camera?: {
    width: number
    height: number
    frameRate: number
  }
}

export type RecordingListItem = RecordingManifest & {
  totalSize: number
}

export type FormatDef = {
  label: string
  extension: string
  videoCodec: string
  audioCodec: string | null
}

export type RecorderMessage =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'stopped'; frameCounts: Record<string, number> }

export type ProcessorMessage =
  | { type: 'preview'; bitmap: ImageBitmap }
  | { type: 'processed'; fileName: string }
  | { type: 'progress'; value: number }
  | { type: 'error'; message: string }

export type RecordingPump = {
  stop(): void
}

export type MediaRecorderFileWriter = {
  recorder: MediaRecorder
  writable: FileSystemWritableFileStream
  pending: Promise<void>
}

export type PreparedCapture = {
  screenStream: MediaStream
  cameraStream?: MediaStream
  microphoneStream?: MediaStream
  screenTrack: MediaStreamTrack
  cameraTrack?: MediaStreamTrack
  microphoneTrack?: MediaStreamTrack
  screenSettings: MediaTrackSettings
  cameraSettings?: MediaTrackSettings
}

export type ActiveRecording = {
  id: string
  manifest: RecordingManifest
  pipeline: 'webcodecs' | 'mediarecorder'
  worker?: Worker
  screenStream: MediaStream
  cameraStream?: MediaStream
  microphoneStream?: MediaStream
  readers: Array<ReadableStreamDefaultReader<VideoFrame> | ReadableStreamDefaultReader<AudioData>>
  fallbackPumps?: RecordingPump[]
  mediaRecorders?: MediaRecorderFileWriter[]
  startedAt: number
  isPaused: boolean
  pausedAt?: number
  pausedDuration: number
}

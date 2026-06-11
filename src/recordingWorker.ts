import {
  AppendOnlyStreamTarget,
  AudioSample,
  AudioSampleSource,
  Output,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny'

type StartMessage = {
  type: 'start'
  streams: StreamConfig[]
}

type FrameMessage = {
  type: 'frame'
  streamId: string
  frame: VideoFrame
  timestamp: number
}

type AudioMessage = {
  type: 'audio'
  streamId: string
  audioData: AudioData
  timestamp: number
}

type StopMessage = {
  type: 'stop'
}

type WorkerMessage = StartMessage | FrameMessage | AudioMessage | StopMessage

type StreamConfig = {
  id: string
  fileHandle: FileSystemFileHandle
  width: number
  height: number
  frameRate: number
  audio?: {
    sampleRate: number
    numberOfChannels: number
  }
}

type StreamRecorder = {
  config: StreamConfig
  output: Output
  source: VideoSampleSource
  audioSource?: AudioSampleSource
  frameCount: number
  firstTimestamp?: number
  firstAudioTimestamp?: number
  pending: Promise<void>
}

const streams = new Map<string, StreamRecorder>()

type WorkerScope = {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null
}

const workerSelf = self as unknown as WorkerScope

workerSelf.onmessage = (event: MessageEvent<WorkerMessage>) => {
  void handleMessage(event.data)
}

async function handleMessage(message: WorkerMessage) {
  try {
    if (message.type === 'start') {
      await start(message.streams)
      workerSelf.postMessage({ type: 'ready' })
      return
    }

    if (message.type === 'frame') {
      queueFrame(message.streamId, message.frame, message.timestamp)
      return
    }

    if (message.type === 'audio') {
      queueAudio(message.streamId, message.audioData, message.timestamp)
      return
    }

    await stop()
    workerSelf.postMessage({
      type: 'stopped',
      frameCounts: Object.fromEntries([...streams].map(([id, stream]) => [id, stream.frameCount])),
    })
  } catch (error) {
    workerSelf.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Worker failed.' })
  }
}

async function start(configs: StreamConfig[]) {
  for (const config of configs) {
    const stream = await createStream(config)
    streams.set(config.id, stream)
  }
}

async function createStream(config: StreamConfig): Promise<StreamRecorder> {
  const codec = await getFirstEncodableVideoCodec(['vp8'], {
    width: config.width,
    height: config.height,
    bitrate: estimateBitrate(config.width, config.height, config.frameRate),
  })

  if (!codec) {
    throw new Error('This browser cannot encode VP8 WebM recordings.')
  }

  const writable = await config.fileHandle.createWritable({ keepExistingData: false })
  const output = new Output({
    format: new WebMOutputFormat({ appendOnly: true }),
    target: new AppendOnlyStreamTarget(writable as unknown as WritableStream<Uint8Array>),
  })
  const source = new VideoSampleSource({
    codec,
    bitrate: estimateBitrate(config.width, config.height, config.frameRate),
    keyFrameInterval: 2,
  })
  const audioSource = config.audio ? await createAudioSource(config.audio) : undefined

  output.addVideoTrack(source)
  if (audioSource) {
    output.addAudioTrack(audioSource)
  }
  await output.start()

  return {
    config,
    output,
    source,
    audioSource,
    frameCount: 0,
    pending: Promise.resolve(),
  }
}

async function createAudioSource(audio: { sampleRate: number; numberOfChannels: number }) {
  const codec = await getFirstEncodableAudioCodec(['opus'], {
    sampleRate: audio.sampleRate,
    numberOfChannels: audio.numberOfChannels,
    bitrate: 128_000,
  })

  if (!codec) {
    throw new Error('This browser cannot encode Opus microphone audio.')
  }

  return new AudioSampleSource({
    codec,
    bitrate: 128_000,
  })
}

function queueFrame(streamId: string, frame: VideoFrame, timestamp: number) {
  const stream = streams.get(streamId)
  if (!stream) {
    frame.close()
    return
  }

  stream.pending = stream.pending.then(() => addFrame(stream, frame, timestamp)).catch((error: unknown) => {
    frame.close()
    workerSelf.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Encoding failed.' })
  })
}

async function addFrame(stream: StreamRecorder, frame: VideoFrame, timestamp: number) {
  stream.firstTimestamp ??= timestamp

  const sample = new VideoSample(frame, {
    timestamp: Math.max(0, (timestamp - stream.firstTimestamp) / 1_000_000),
    duration: 1 / stream.config.frameRate,
  })

  try {
    await stream.source.add(sample, {
      keyFrame: stream.frameCount % (stream.config.frameRate * 2) === 0,
    })
    stream.frameCount += 1
  } finally {
    sample.close()
  }
}

function queueAudio(streamId: string, audioData: AudioData, timestamp: number) {
  const stream = streams.get(streamId)
  if (!stream?.audioSource) {
    audioData.close()
    return
  }

  stream.pending = stream.pending.then(() => addAudio(stream, audioData, timestamp)).catch((error: unknown) => {
    audioData.close()
    workerSelf.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Audio encoding failed.' })
  })
}

async function addAudio(stream: StreamRecorder, audioData: AudioData, timestamp: number) {
  if (!stream.audioSource) {
    audioData.close()
    return
  }

  stream.firstAudioTimestamp ??= timestamp
  const sample = new AudioSample(audioData)
  sample.setTimestamp(Math.max(0, (timestamp - stream.firstAudioTimestamp) / 1_000_000))

  try {
    await stream.audioSource.add(sample)
  } finally {
    sample.close()
  }
}

async function stop() {
  await Promise.all(
    [...streams.values()].map(async (stream) => {
      await stream.pending
      stream.source.close()
      stream.audioSource?.close()
      await stream.output.finalize()
    }),
  )
}

function estimateBitrate(width: number, height: number, frameRate: number) {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1920
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 1080
  const safeFrameRate = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30

  return Math.round(Math.min(18_000_000, Math.max(1_500_000, safeWidth * safeHeight * safeFrameRate * 0.08)))
}

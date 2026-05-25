import {
  AppendOnlyStreamTarget,
  Output,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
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
}

type StopMessage = {
  type: 'stop'
}

type WorkerMessage = StartMessage | FrameMessage | StopMessage

type StreamConfig = {
  id: string
  fileHandle: FileSystemFileHandle
  width: number
  height: number
  frameRate: number
}

type StreamRecorder = {
  config: StreamConfig
  output: Output
  source: VideoSampleSource
  frameCount: number
  firstTimestamp?: number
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
      queueFrame(message.streamId, message.frame)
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

  output.addVideoTrack(source)
  await output.start()

  return {
    config,
    output,
    source,
    frameCount: 0,
    pending: Promise.resolve(),
  }
}

function queueFrame(streamId: string, frame: VideoFrame) {
  const stream = streams.get(streamId)
  if (!stream) {
    frame.close()
    return
  }

  stream.pending = stream.pending.then(() => addFrame(stream, frame)).catch((error: unknown) => {
    frame.close()
    workerSelf.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Encoding failed.' })
  })
}

async function addFrame(stream: StreamRecorder, frame: VideoFrame) {
  stream.firstTimestamp ??= frame.timestamp

  const sample = new VideoSample(frame, {
    timestamp: Math.max(0, (frame.timestamp - stream.firstTimestamp) / 1_000_000),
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

async function stop() {
  await Promise.all(
    [...streams.values()].map(async (stream) => {
      await stream.pending
      stream.source.close()
      await stream.output.finalize()
    }),
  )
}

function estimateBitrate(width: number, height: number, frameRate: number) {
  return Math.min(18_000_000, Math.max(1_500_000, width * height * frameRate * 0.08))
}

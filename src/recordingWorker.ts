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

type EncodedPart = {
  header: ArrayBuffer
  payload: ArrayBuffer
}

type StreamEncoder = {
  config: StreamConfig
  encoder: VideoEncoder
  queue: EncodedPart[]
  offset: number
  frameCount: number
  flushing: Promise<void>
}

const streams = new Map<string, StreamEncoder>()
let flushTimer = 0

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
      encodeFrame(message.streamId, message.frame)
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
  if (!('VideoEncoder' in self)) {
    throw new Error('WebCodecs VideoEncoder is unavailable in this browser.')
  }

  for (const config of configs) {
    const stream = await createStream(config)
    streams.set(config.id, stream)
  }

  flushTimer = self.setInterval(() => {
    streams.forEach((stream) => {
      stream.flushing = stream.flushing.then(() => flushPending(stream))
    })
  }, 1000)
}

async function createStream(config: StreamConfig): Promise<StreamEncoder> {
  const header = createIvfHeader(config.width, config.height, config.frameRate, 0)
  const writable = await config.fileHandle.createWritable({ keepExistingData: false })
  await writable.write(header)
  await writable.close()

  const stream: StreamEncoder = {
    config,
    encoder: new VideoEncoder({
      output: (chunk) => {
        const payload = new ArrayBuffer(chunk.byteLength)
        chunk.copyTo(new Uint8Array(payload))
        stream.queue.push({
          header: createIvfFrameHeader(chunk.byteLength, chunk.timestamp),
          payload,
        })
        stream.frameCount += 1
      },
      error: (error) => {
        workerSelf.postMessage({ type: 'error', message: error.message })
      },
    }),
    queue: [],
    offset: header.byteLength,
    frameCount: 0,
    flushing: Promise.resolve(),
  }

  stream.encoder.configure({
    codec: 'vp8',
    width: config.width,
    height: config.height,
    bitrate: estimateBitrate(config.width, config.height, config.frameRate),
    framerate: config.frameRate,
    latencyMode: 'realtime',
  })

  return stream
}

function encodeFrame(streamId: string, frame: VideoFrame) {
  const stream = streams.get(streamId)
  if (!stream) {
    frame.close()
    return
  }

  const seconds = frame.timestamp / 1_000_000
  stream.encoder.encode(frame, { keyFrame: Math.floor(seconds) % 2 === 0 })
  frame.close()
}

async function stop() {
  if (flushTimer) {
    self.clearInterval(flushTimer)
  }

  await Promise.all(
    [...streams.values()].map(async (stream) => {
      await stream.encoder.flush()
      stream.encoder.close()
      await stream.flushing
      await flushPending(stream)
      await updateFrameCount(stream)
    }),
  )
}

async function flushPending(stream: StreamEncoder) {
  if (!stream.queue.length) {
    return
  }

  const parts = stream.queue.splice(0)
  const writable = await stream.config.fileHandle.createWritable({ keepExistingData: true })
  await writable.seek(stream.offset)

  for (const part of parts) {
    await writable.write(part.header)
    await writable.write(part.payload)
    stream.offset += part.header.byteLength + part.payload.byteLength
  }

  await writable.close()
}

async function updateFrameCount(stream: StreamEncoder) {
  const writable = await stream.config.fileHandle.createWritable({ keepExistingData: true })
  await writable.seek(24)
  await writable.write(uint32(stream.frameCount))
  await writable.close()
}

function estimateBitrate(width: number, height: number, frameRate: number) {
  return Math.min(18_000_000, Math.max(1_500_000, width * height * frameRate * 0.08))
}

function createIvfHeader(width: number, height: number, frameRate: number, frameCount: number) {
  const buffer = new ArrayBuffer(32)
  const view = new DataView(buffer)
  writeAscii(view, 0, 'DKIF')
  view.setUint16(4, 0, true)
  view.setUint16(6, 32, true)
  writeAscii(view, 8, 'VP80')
  view.setUint16(12, width, true)
  view.setUint16(14, height, true)
  view.setUint32(16, frameRate, true)
  view.setUint32(20, 1, true)
  view.setUint32(24, frameCount, true)
  view.setUint32(28, 0, true)
  return buffer
}

function createIvfFrameHeader(byteLength: number, timestamp: number) {
  const buffer = new ArrayBuffer(12)
  const view = new DataView(buffer)
  view.setUint32(0, byteLength, true)
  setUint64(view, 4, Math.max(0, Math.round(timestamp)))
  return buffer
}

function uint32(value: number) {
  const buffer = new ArrayBuffer(4)
  new DataView(buffer).setUint32(0, value, true)
  return buffer
}

function setUint64(view: DataView, offset: number, value: number) {
  const low = value >>> 0
  const high = Math.floor(value / 2 ** 32) >>> 0
  view.setUint32(offset, low, true)
  view.setUint32(offset + 4, high, true)
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index))
  }
}

import {
  ALL_FORMATS,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  CanvasSource,
  Input,
  MkvOutputFormat,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  VideoSampleSink,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type AudioSample,
  type OutputFormat,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny'

type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
type FinalFormat =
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
type MediabunnyFormat = Exclude<FinalFormat, 'ivf-vp8'>

type PreviewMessage = {
  type: 'preview'
  screenFile: FileSystemFileHandle
  cameraFile?: FileSystemFileHandle
  includeCamera: boolean
  corner: Corner
}

type ProcessMessage = {
  type: 'process'
  screenFile: FileSystemFileHandle
  cameraFile?: FileSystemFileHandle
  outputFile: FileSystemFileHandle
  outputFormat: FinalFormat
  includeCamera: boolean
  corner: Corner
}

type WorkerMessage = PreviewMessage | ProcessMessage

type IvfFrame = {
  data: Uint8Array
  timestamp: number
  type: EncodedVideoChunkType
}

type IvfVideo = {
  width: number
  height: number
  frameRate: number
  frames: IvfFrame[]
}

type LoadedVideo = {
  width: number
  height: number
  frameRate: number
  frames: VideoFrame[]
}

type WorkerScope = {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null
}

const workerSelf = self as unknown as WorkerScope

workerSelf.onmessage = (event: MessageEvent<WorkerMessage>) => {
  void handleMessage(event.data)
}

async function handleMessage(message: WorkerMessage) {
  try {
    if (message.type === 'preview') {
      const screenFile = await message.screenFile.getFile()
      const cameraFile = message.cameraFile ? await message.cameraFile.getFile() : undefined
      const bitmap = await renderPreview(screenFile, cameraFile, message.includeCamera, message.corner)
      workerSelf.postMessage({ type: 'preview', bitmap }, [bitmap])
      return
    }

    const screenFile = await message.screenFile.getFile()
    const cameraFile = message.cameraFile ? await message.cameraFile.getFile() : undefined
    const outputFile = message.outputFile
    await processVideo(screenFile, cameraFile, outputFile, message.outputFormat, message.includeCamera, message.corner)
    workerSelf.postMessage({ type: 'processed', fileName: outputFile.name })
  } catch (error) {
    workerSelf.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Processing failed.' })
  }
}

async function renderPreview(screenFile: File, cameraFile: File | undefined, includeCamera: boolean, corner: Corner) {
  const screen = await loadVideo(screenFile, 1)
  const camera = cameraFile ? await loadVideo(cameraFile, 1) : undefined
  const [screenFrame] = screen.frames
  const [cameraFrame] = camera && includeCamera ? camera.frames : []

  if (!screenFrame) {
    throw new Error('The selected screen recording has no decodable frames.')
  }

  const canvas = new OffscreenCanvas(960, Math.round((960 / screen.width) * screen.height))
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('Canvas rendering is unavailable.')
  }

  drawComposite(context, canvas.width, canvas.height, screenFrame, cameraFrame, corner)
  screenFrame.close()
  cameraFrame?.close()
  return canvas.transferToImageBitmap()
}

async function processVideo(
  screenFile: File,
  cameraFile: File | undefined,
  outputFile: FileSystemFileHandle,
  outputFormat: FinalFormat,
  includeCamera: boolean,
  corner: Corner,
) {
  const screen = await loadVideo(screenFile)
  const audioSamples = outputFormat !== 'ivf-vp8' ? await loadAudio(screenFile) : []
  const camera = cameraFile && includeCamera ? await loadVideo(cameraFile) : undefined
  const cameraFrames = camera?.frames ?? []
  const screenFrames = screen.frames
  const canvas = new OffscreenCanvas(screen.width, screen.height)
  const context = canvas.getContext('2d')

  if (!context) {
    throw new Error('Canvas rendering is unavailable.')
  }

  if (outputFormat !== 'ivf-vp8') {
    await processWithMediabunny(
      screen,
      screenFrames,
      cameraFrames,
      audioSamples,
      canvas,
      context,
      outputFile,
      outputFormat,
      corner,
    )
    return
  }

  const writer = await createOutputWriter(outputFile, screen.width, screen.height, screen.frameRate)
  let pendingWrite = Promise.resolve()

  const encoder = new VideoEncoder({
    output: (chunk) => {
      pendingWrite = pendingWrite.then(() => writer.writeChunk(chunk))
    },
    error: (error) => {
      workerSelf.postMessage({ type: 'error', message: error.message })
    },
  })

  encoder.configure({
    codec: 'vp8',
    width: screen.width,
    height: screen.height,
    bitrate: estimateBitrate(screen.width, screen.height, screen.frameRate),
    framerate: screen.frameRate,
    latencyMode: 'quality',
  })

  for (let index = 0; index < screenFrames.length; index += 1) {
    const screenFrame = screenFrames[index]
    const cameraFrame = nearestFrame(cameraFrames, screenFrame.timestamp)
    drawComposite(context, screen.width, screen.height, screenFrame, cameraFrame, corner)
    const composed = new VideoFrame(canvas, {
      timestamp: screenFrame.timestamp,
      duration: Math.round(1_000_000 / screen.frameRate),
    })
    encoder.encode(composed, { keyFrame: index % (screen.frameRate * 2) === 0 })
    composed.close()
    screenFrame.close()

    if (index % 10 === 0) {
      postRenderUpdate(canvas, index / screenFrames.length)
      await encoder.flush()
    }
  }

  cameraFrames.forEach((frame) => frame.close())
  await encoder.flush()
  encoder.close()
  await pendingWrite
  await writer.close()
  workerSelf.postMessage({ type: 'progress', value: 1 })
}

async function processWithMediabunny(
  screen: LoadedVideo,
  screenFrames: VideoFrame[],
  cameraFrames: VideoFrame[],
  audioSamples: AudioSample[],
  canvas: OffscreenCanvas,
  context: OffscreenCanvasRenderingContext2D,
  outputFile: FileSystemFileHandle,
  outputFormat: MediabunnyFormat,
  corner: Corner,
) {
  const { format, codec } = createMediabunnyOutputFormat(outputFormat)
  const supportedCodec = await getFirstEncodableVideoCodec([codec], {
    width: screen.width,
    height: screen.height,
    bitrate: QUALITY_HIGH,
  })

  if (!supportedCodec) {
    throw new Error(`${format.fileExtension.toUpperCase()} with ${codec.toUpperCase()} is not supported by this browser.`)
  }

  const writable = await outputFile.createWritable({ keepExistingData: false })
  const output = new Output({
    format,
    target: new StreamTarget(writable as unknown as WritableStream<StreamTargetChunk>, { chunked: true }),
  })
  const source = new CanvasSource(canvas, {
    codec: supportedCodec,
    bitrate: QUALITY_HIGH,
    keyFrameInterval: 2,
  })
  const audioSource = await createAudioSource(outputFormat, audioSamples)
  const firstTimestamp = screenFrames[0]?.timestamp ?? 0
  const frameDuration = 1 / screen.frameRate

  output.addVideoTrack(source)
  if (audioSource) {
    output.addAudioTrack(audioSource)
  }
  await output.start()
  const audioWrite = audioSource ? addAudioSamples(audioSource, audioSamples) : Promise.resolve()

  for (let index = 0; index < screenFrames.length; index += 1) {
    const screenFrame = screenFrames[index]
    const cameraFrame = nearestFrame(cameraFrames, screenFrame.timestamp)
    drawComposite(context, screen.width, screen.height, screenFrame, cameraFrame, corner)
    await source.add(Math.max(0, (screenFrame.timestamp - firstTimestamp) / 1_000_000), frameDuration, {
      keyFrame: index % (screen.frameRate * 2) === 0,
    })
    screenFrame.close()

    if (index % 10 === 0) {
      postRenderUpdate(canvas, index / screenFrames.length)
    }
  }

  cameraFrames.forEach((frame) => frame.close())
  await audioWrite
  source.close()
  audioSource?.close()
  await output.finalize()
  workerSelf.postMessage({ type: 'progress', value: 1 })
}

function postRenderUpdate(canvas: OffscreenCanvas, value: number) {
  const bitmap = canvas.transferToImageBitmap()
  workerSelf.postMessage({ type: 'preview', bitmap }, [bitmap])
  workerSelf.postMessage({ type: 'progress', value })
}

async function createAudioSource(outputFormat: MediabunnyFormat, audioSamples: AudioSample[]) {
  if (!audioSamples.length) {
    return undefined
  }

  const preferredCodec = getAudioCodecForFormat(outputFormat)
  const supportedCodec = await getFirstEncodableAudioCodec([preferredCodec], {
    numberOfChannels: audioSamples[0]?.numberOfChannels,
    sampleRate: audioSamples[0]?.sampleRate,
    bitrate: 128_000,
  })

  if (!supportedCodec) {
    throw new Error(`${preferredCodec.toUpperCase()} audio is not supported by this browser.`)
  }

  return new AudioSampleSource({
    codec: supportedCodec,
    bitrate: 128_000,
  })
}

async function addAudioSamples(source: AudioSampleSource, samples: AudioSample[]) {
  try {
    for (const sample of samples) {
      await source.add(sample)
    }
  } finally {
    samples.forEach((sample) => sample.close())
  }
}

function getAudioCodecForFormat(outputFormat: MediabunnyFormat): AudioCodec {
  return outputFormat === 'mp4-avc' || outputFormat === 'mp4-hevc' || outputFormat === 'mp4-av1' ? 'aac' : 'opus'
}

function estimateBitrate(width: number, height: number, frameRate: number) {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1920
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 1080
  const safeFrameRate = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30

  return Math.round(Math.min(18_000_000, Math.max(1_500_000, safeWidth * safeHeight * safeFrameRate * 0.08)))
}

function createMediabunnyOutputFormat(outputFormat: MediabunnyFormat): {
  format: OutputFormat
  codec: VideoCodec
} {
  if (outputFormat === 'mp4-avc' || outputFormat === 'mp4-avc-opus') {
    return { format: new Mp4OutputFormat(), codec: 'avc' }
  }

  if (outputFormat === 'mp4-hevc' || outputFormat === 'mp4-hevc-opus') {
    return { format: new Mp4OutputFormat(), codec: 'hevc' }
  }

  if (outputFormat === 'mp4-av1' || outputFormat === 'mp4-av1-opus') {
    return { format: new Mp4OutputFormat(), codec: 'av1' }
  }

  if (outputFormat === 'mkv-avc') {
    return { format: new MkvOutputFormat(), codec: 'avc' }
  }

  if (outputFormat === 'mkv-hevc') {
    return { format: new MkvOutputFormat(), codec: 'hevc' }
  }

  if (outputFormat === 'mkv-av1') {
    return { format: new MkvOutputFormat(), codec: 'av1' }
  }

  if (outputFormat === 'webm-av1') {
    return { format: new WebMOutputFormat(), codec: 'av1' }
  }

  if (outputFormat === 'webm-vp9') {
    return { format: new WebMOutputFormat(), codec: 'vp9' }
  }

  return { format: new WebMOutputFormat(), codec: 'vp8' }
}

async function loadVideo(file: File, frameLimit = Number.POSITIVE_INFINITY): Promise<LoadedVideo> {
  const header = await file.slice(0, 32).arrayBuffer()
  const view = new DataView(header)

  if (header.byteLength >= 12 && readAscii(view, 0, 4) === 'DKIF') {
    const ivf = parseIvf(await file.arrayBuffer())
    const limitedFrames = Number.isFinite(frameLimit) ? ivf.frames.slice(0, frameLimit) : ivf.frames
    return {
      width: ivf.width,
      height: ivf.height,
      frameRate: ivf.frameRate,
      frames: await decodeFrames({ ...ivf, frames: limitedFrames }),
    }
  }

  return loadMediabunnyVideo(file, frameLimit)
}

async function loadMediabunnyVideo(file: File, frameLimit: number): Promise<LoadedVideo> {
  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  })

  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) {
      throw new Error('The selected recording has no video track.')
    }

    const sink = new VideoSampleSink(track)
    const frames: VideoFrame[] = []
    let durationSum = 0

    for await (const sample of sink.samples()) {
      frames.push(sample.toVideoFrame())
      durationSum += sample.duration
      sample.close()

      if (frames.length >= frameLimit) {
        break
      }
    }

    if (!frames.length) {
      throw new Error('The selected recording has no decodable frames.')
    }

    const averageDuration = durationSum / frames.length

    return {
      width: await track.getCodedWidth(),
      height: await track.getCodedHeight(),
      frameRate: averageDuration > 0 ? Math.max(1, Math.round(1 / averageDuration)) : 30,
      frames,
    }
  } finally {
    input.dispose()
  }
}

async function loadAudio(file: File): Promise<AudioSample[]> {
  const header = await file.slice(0, 32).arrayBuffer()
  const view = new DataView(header)

  if (header.byteLength >= 12 && readAscii(view, 0, 4) === 'DKIF') {
    return []
  }

  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  })

  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) {
      return []
    }

    const sink = new AudioSampleSink(track)
    const samples: AudioSample[] = []

    for await (const sample of sink.samples()) {
      samples.push(sample.clone())
      sample.close()
    }

    return samples
  } finally {
    input.dispose()
  }
}

function parseIvf(buffer: ArrayBuffer): IvfVideo {
  const view = new DataView(buffer)

  if (readAscii(view, 0, 4) !== 'DKIF' || readAscii(view, 8, 4) !== 'VP80') {
    throw new Error('Only VP8 IVF recordings created by this app are supported.')
  }

  const width = view.getUint16(12, true)
  const height = view.getUint16(14, true)
  const frameRate = view.getUint32(16, true) || 30
  const frames: IvfFrame[] = []
  let offset = view.getUint16(6, true)

  while (offset + 12 <= buffer.byteLength) {
    const byteLength = view.getUint32(offset, true)
    const timestamp = getUint64(view, offset + 4)
    offset += 12

    if (!byteLength || offset + byteLength > buffer.byteLength) {
      break
    }

    const data = new Uint8Array(buffer.slice(offset, offset + byteLength))
    frames.push({
      data,
      timestamp,
      type: isVp8KeyFrame(data) ? 'key' : 'delta',
    })
    offset += byteLength
  }

  return { width, height, frameRate, frames }
}

async function decodeFrames(video: IvfVideo) {
  const frames: VideoFrame[] = []

  await new Promise<void>((resolve, reject) => {
    const decoder = new VideoDecoder({
      output: (frame) => frames.push(frame),
      error: reject,
    })
    decoder.configure({ codec: 'vp8' })

    for (const frame of video.frames) {
      decoder.decode(
        new EncodedVideoChunk({
          type: frame.type,
          timestamp: frame.timestamp,
          data: frame.data,
        }),
      )
    }

    decoder.flush().then(() => {
      decoder.close()
      resolve()
    }, reject)
  })

  return frames
}

function drawComposite(
  context: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  screenFrame: VideoFrame,
  cameraFrame: VideoFrame | undefined,
  corner: Corner,
) {
  context.fillStyle = '#101014'
  context.fillRect(0, 0, width, height)
  context.drawImage(screenFrame, 0, 0, width, height)

  if (!cameraFrame) {
    return
  }

  const cameraSize = Math.round(width * 0.22)
  const margin = Math.round(width * 0.025)
  const border = Math.max(3, Math.round(cameraSize * 0.018))
  const radius = Math.round(cameraSize * 0.12)
  const x = corner.endsWith('right') ? width - cameraSize - margin : margin
  const y = corner.startsWith('bottom') ? height - cameraSize - margin : margin
  const sourceSize = Math.min(cameraFrame.displayWidth, cameraFrame.displayHeight)
  const sourceX = Math.round((cameraFrame.displayWidth - sourceSize) / 2)
  const sourceY = Math.round((cameraFrame.displayHeight - sourceSize) / 2)

  context.fillStyle = '#ffffff'
  drawRoundedRect(context, x - border, y - border, cameraSize + border * 2, cameraSize + border * 2, radius + border)
  context.fill()

  context.save()
  drawRoundedRect(context, x, y, cameraSize, cameraSize, radius)
  context.clip()
  context.drawImage(cameraFrame, sourceX, sourceY, sourceSize, sourceSize, x, y, cameraSize, cameraSize)
  context.restore()
}

function drawRoundedRect(
  context: OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const clampedRadius = Math.min(radius, width / 2, height / 2)

  context.beginPath()
  context.moveTo(x + clampedRadius, y)
  context.lineTo(x + width - clampedRadius, y)
  context.quadraticCurveTo(x + width, y, x + width, y + clampedRadius)
  context.lineTo(x + width, y + height - clampedRadius)
  context.quadraticCurveTo(x + width, y + height, x + width - clampedRadius, y + height)
  context.lineTo(x + clampedRadius, y + height)
  context.quadraticCurveTo(x, y + height, x, y + height - clampedRadius)
  context.lineTo(x, y + clampedRadius)
  context.quadraticCurveTo(x, y, x + clampedRadius, y)
  context.closePath()
}

function nearestFrame(frames: VideoFrame[], timestamp: number) {
  if (!frames.length) {
    return undefined
  }

  let nearest = frames[0]
  let distance = Math.abs(nearest.timestamp - timestamp)

  for (const frame of frames) {
    const nextDistance = Math.abs(frame.timestamp - timestamp)
    if (nextDistance < distance) {
      nearest = frame
      distance = nextDistance
    }
  }

  return nearest
}

async function createOutputWriter(fileHandle: FileSystemFileHandle, width: number, height: number, frameRate: number) {
  const writable = await fileHandle.createWritable({ keepExistingData: false })
  let frameCount = 0
  await writable.write(createIvfHeader(width, height, frameRate, 0))

  return {
    async writeChunk(chunk: EncodedVideoChunk) {
      const payload = new ArrayBuffer(chunk.byteLength)
      chunk.copyTo(new Uint8Array(payload))
      await writable.write(createIvfFrameHeader(chunk.byteLength, chunk.timestamp))
      await writable.write(payload)
      frameCount += 1
    },
    async close() {
      await writable.seek(24)
      await writable.write(uint32(frameCount))
      await writable.close()
    },
  }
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

function isVp8KeyFrame(data: Uint8Array) {
  return data.length > 0 && (data[0] & 1) === 0
}

function uint32(value: number) {
  const buffer = new ArrayBuffer(4)
  new DataView(buffer).setUint32(0, value, true)
  return buffer
}

function getUint64(view: DataView, offset: number) {
  const low = view.getUint32(offset, true)
  const high = view.getUint32(offset + 4, true)
  return high * 2 ** 32 + low
}

function setUint64(view: DataView, offset: number, value: number) {
  const low = value >>> 0
  const high = Math.floor(value / 2 ** 32) >>> 0
  view.setUint32(offset, low, true)
  view.setUint32(offset + 4, high, true)
}

function readAscii(view: DataView, offset: number, length: number) {
  let value = ''
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(view.getUint8(offset + index))
  }
  return value
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index))
  }
}

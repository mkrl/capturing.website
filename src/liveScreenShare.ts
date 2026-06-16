let liveScreenStream: MediaStream | undefined
let liveCameraStream: MediaStream | undefined
const screenListeners = new Set<(stream: MediaStream | undefined) => void>()
const cameraListeners = new Set<(stream: MediaStream | undefined) => void>()

export function getLiveScreenStream() {
  return liveScreenStream
}

export function setLiveScreenStream(stream: MediaStream) {
  if (liveScreenStream && liveScreenStream !== stream) {
    liveScreenStream.getTracks().forEach((track) => track.stop())
  }

  liveScreenStream = stream
  notifyLiveScreenStreamListeners()
}

export function stopLiveScreenStream(stream?: MediaStream) {
  const target = arguments.length === 0 ? liveScreenStream : stream
  if (!target || target !== liveScreenStream) return

  target.getTracks().forEach((track) => track.stop())
  liveScreenStream = undefined
  notifyLiveScreenStreamListeners()
}

export function subscribeLiveScreenStream(listener: (stream: MediaStream | undefined) => void) {
  screenListeners.add(listener)
  return () => {
    screenListeners.delete(listener)
  }
}

export function getLiveCameraStream() {
  return liveCameraStream
}

export function setLiveCameraStream(stream: MediaStream) {
  if (liveCameraStream && liveCameraStream !== stream) {
    liveCameraStream.getTracks().forEach((track) => track.stop())
  }

  liveCameraStream = stream
  notifyLiveCameraStreamListeners()
}

export function stopLiveCameraStream(stream?: MediaStream) {
  const target = arguments.length === 0 ? liveCameraStream : stream
  if (!target || target !== liveCameraStream) return

  target.getTracks().forEach((track) => track.stop())
  liveCameraStream = undefined
  notifyLiveCameraStreamListeners()
}

export function stopLiveStreams() {
  stopLiveScreenStream()
  stopLiveCameraStream()
}

export function subscribeLiveCameraStream(listener: (stream: MediaStream | undefined) => void) {
  cameraListeners.add(listener)
  return () => {
    cameraListeners.delete(listener)
  }
}

function notifyLiveScreenStreamListeners() {
  for (const listener of screenListeners) {
    listener(liveScreenStream)
  }
}

function notifyLiveCameraStreamListeners() {
  for (const listener of cameraListeners) {
    listener(liveCameraStream)
  }
}

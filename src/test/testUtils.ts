import { vi } from 'vitest'
import { stopLiveStreams } from '../liveScreenShare'
import { setCommitSideEffect, setNotifyUi, state } from '../state'
import type { ActiveRecording, FinalFormat, RecordingListItem, StorageKind } from '../types'

type WritableData = Parameters<FileSystemWritableFileStream['write']>[0]

export class FakeFileHandle implements FileSystemFileHandle {
  readonly kind = 'file'

  constructor(readonly name: string, private content: BlobPart = '') {}

  async createWritable() {
    return new FakeWritableFileStream(this)
  }

  async getFile() {
    return new File([this.content], this.name)
  }

  async text() {
    return (await this.getFile()).text()
  }

  setContent(content: BlobPart) {
    this.content = content
  }
}

class FakeWritableFileStream extends WritableStream implements FileSystemWritableFileStream {
  constructor(private readonly file: FakeFileHandle) {
    super()
  }

  async seek() {}

  async write(data: WritableData) {
    if (typeof data === 'string' || data instanceof Blob || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      this.file.setContent(data)
      return
    }

    if ('type' in data && data.type === 'write') {
      this.file.setContent(data.data)
    }
  }

  async close() {}
}

export class FakeDirectoryHandle implements FileSystemDirectoryHandle {
  readonly kind = 'directory'
  private readonly items = new Map<string, FileSystemFileHandle | FileSystemDirectoryHandle>()

  constructor(readonly name = 'Recordings') {}

  addFile(name: string, content: BlobPart = '') {
    const handle = new FakeFileHandle(name, content)
    this.items.set(name, handle)
    return handle
  }

  addJson(name: string, content: unknown) {
    return this.addFile(name, JSON.stringify(content, null, 2))
  }

  async *entries() {
    yield* this.items.entries()
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    const existing = this.items.get(name)
    if (existing?.kind === 'file') {
      return existing
    }

    if (!options?.create) {
      throw new DOMException(`File ${name} was not found.`, 'NotFoundError')
    }

    return this.addFile(name)
  }

  async removeEntry(name: string) {
    if (!this.items.delete(name)) {
      throw new DOMException(`Entry ${name} was not found.`, 'NotFoundError')
    }
  }

  async queryPermission() {
    return 'granted' as PermissionState
  }

  async requestPermission() {
    return 'granted' as PermissionState
  }
}

export class FakeMediaStreamTrack extends EventTarget {
  stopped = false

  constructor(readonly kind: 'video' | 'audio', private readonly settings: MediaTrackSettings = {}) {
    super()
  }

  getSettings() {
    return this.settings
  }

  stop() {
    this.stopped = true
  }
}

export class FakeMediaStream {
  constructor(private readonly tracks: FakeMediaStreamTrack[] = []) {}

  getTracks() {
    return this.tracks
  }

  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === 'video')
  }

  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === 'audio')
  }
}

export function installFakeMediaStream() {
  vi.stubGlobal('MediaStream', FakeMediaStream)
}

export class FakeMediaRecorder extends EventTarget {
  state: RecordingState = 'inactive'
  static supportedMimeTypes = new Set(['video/webm'])

  static isTypeSupported(mimeType: string) {
    return this.supportedMimeTypes.has(mimeType)
  }

  start() {
    this.state = 'recording'
  }

  pause() {
    this.state = 'paused'
  }

  resume() {
    this.state = 'recording'
  }

  requestData() {
    this.dispatchEvent(new BlobEvent('dataavailable', { data: new Blob(['chunk'], { type: 'video/webm' }) }))
  }

  stop() {
    this.state = 'inactive'
    this.dispatchEvent(new Event('stop'))
  }
}

export function installFakeMediaRecorder() {
  FakeMediaRecorder.supportedMimeTypes = new Set(['video/webm'])
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
}

export function createVideoTrack(settings: MediaTrackSettings = {}) {
  return new FakeMediaStreamTrack('video', settings)
}

export function createAudioTrack(settings: MediaTrackSettings = {}) {
  return new FakeMediaStreamTrack('audio', settings)
}

export function resetAppState() {
  stopLiveStreams()
  state.mode = 'setup'
  state.directory = undefined
  state.directoryName = ''
  state.storageKind = undefined as StorageKind | undefined
  state.savedDirectory = undefined
  state.cameraEnabled = true
  state.microphoneEnabled = true
  state.preparedCapture = undefined
  state.recording = undefined as ActiveRecording | undefined
  state.pipWindow = null
  state.recordings = [] as RecordingListItem[]
  state.selectedRecordingId = ''
  state.selectedCorner = 'bottom-right'
  state.selectedFormat = 'mp4-avc'
  state.supportedFormats = new Set<FinalFormat>()
  state.includeCamera = true
  state.status = 'Checking saved folder permission...'
  state.error = ''
  state.processingProgress = 0
  document.body.innerHTML = ''
  localStorage.clear()
  Reflect.deleteProperty(window, 'documentPictureInPicture')
  Reflect.deleteProperty(window, 'launchQueue')
  Reflect.deleteProperty(window, 'showDirectoryPicker')
  Reflect.deleteProperty(navigator, 'mediaDevices')
  Reflect.deleteProperty(navigator, 'serviceWorker')
  Reflect.deleteProperty(navigator, 'storage')
  setNotifyUi(() => {})
  setCommitSideEffect(() => {})
}

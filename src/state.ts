import type { ActiveRecording, AppMode, Corner, FinalFormat, LivePreviewMode, RecordingListItem, StorageKind } from './types'

export const state = {
  mode: 'setup' as AppMode,
  directory: undefined as FileSystemDirectoryHandle | undefined,
  directoryName: '',
  storageKind: undefined as StorageKind | undefined,
  savedDirectory: undefined as FileSystemDirectoryHandle | undefined,
  cameraEnabled: true,
  microphoneEnabled: true,
  recording: undefined as ActiveRecording | undefined,
  pipWindow: null as Window | null,
  recordings: [] as RecordingListItem[],
  selectedRecordingId: '',
  selectedCorner: 'bottom-right' as Corner,
  selectedFormat: 'mp4-avc' as FinalFormat,
  previewMode: 'camera-and-screen' as LivePreviewMode,
  supportedFormats: new Set<FinalFormat>(),
  status: 'Checking saved folder permission...',
  error: '',
  processingProgress: 0,
  trimStart: 0,
  trimEnd: 0,
}

let notifyUi = () => {}
let afterCommit = () => {}

export function setNotifyUi(notifier: () => void) {
  notifyUi = notifier
}

export function setCommitSideEffect(effect: () => void) {
  afterCommit = effect
}

export function commit() {
  notifyUi()
  afterCommit()
}

export function clearMessages() {
  state.error = ''
}

export function setError(message: string) {
  state.error = message
  commit()
}

export function setStatus(message: string) {
  state.status = message
  commit()
}

export function setMode(mode: AppMode) {
  state.mode = mode
  if (mode === 'processing') {
    state.trimStart = 0
    state.trimEnd = 0
  }
  commit()
}

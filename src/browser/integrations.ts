import { requestPreview } from '../processing/actions'
import { isLiveRecording, upsertRecordingManifest } from '../recordings'
import { clearMessages, setError, setMode, setStatus, state } from '../state'
import { isRecordingManifestFileName } from '../util'
import type { RecordingManifest } from '../types'

export function registerFileLaunchConsumer() {
  if (!window.launchQueue) {
    return
  }

  window.launchQueue.setConsumer((params) => {
    const manifestHandle = params.files.find((file) => isRecordingManifestFileName(file.name))
    if (!manifestHandle) {
      return
    }

    void openLaunchedRecordingManifest(manifestHandle)
  })
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return
  }

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      console.warn('Service worker registration failed:', error)
    })
  })
}

async function openLaunchedRecordingManifest(handle: FileSystemFileHandle) {
  clearMessages()

  try {
    const manifest = JSON.parse(await (await handle.getFile()).text()) as RecordingManifest
    upsertRecordingManifest(manifest)
    state.selectedRecordingId = manifest.id
    state.includeCamera = !isLiveRecording(manifest) && Boolean(manifest.cameraFile)

    if (!state.directory) {
      setMode('setup')
      setStatus(`Opened ${handle.name}. Select its recording folder to process the media files.`)
      return
    }

    setMode('processing')
    setStatus(`Opened ${handle.name}.`)
    await requestPreview()
  } catch (error) {
    setError(error instanceof Error ? error.message : `Could not open ${handle.name}.`)
  }
}

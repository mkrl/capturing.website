import { detectSupportedFormats, primeCameraAndMicrophonePermissions } from './capabilities'
import { registerFileLaunchConsumer, registerServiceWorker } from './browser/integrations'
import { openPipWindow } from './pip'
import { processSelectedRecording, requestPreview } from './processing/actions'
import { deleteRecording, refreshRecordings } from './recordings'
import {
  pauseRecording,
  prepareRecording,
  resumeRecording,
  startRecording,
  stopRecording,
} from './recording/lifecycle'
import { chooseFolder, chooseOPFSStorage, restoreSavedDirectory, restoreSavedDirectoryOnLoad } from './storage/actions'
import type { RecordingAppActions } from './components/RecordingApp'

export const appActions: RecordingAppActions = {
  chooseFolder,
  chooseOPFSStorage,
  restoreSavedDirectory,
  prepareRecording,
  startRecording,
  stopRecording,
  pauseRecording,
  resumeRecording,
  openPipWindow,
  refreshRecordings,
  deleteRecording,
  requestPreview,
  processSelectedRecording,
  registerFileLaunchConsumer,
  registerServiceWorker,
  restoreSavedDirectoryOnLoad,
  detectSupportedFormats,
  primeCameraAndMicrophonePermissions,
}

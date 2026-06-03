import { render as preactRender } from 'preact'
import './style.css'
import { appActions } from './appActions'
import { RecordingApp } from './components/RecordingApp'
import { initializePipWindow } from './pip'

initializePipWindow({
  startRecording: appActions.startRecording,
  stopRecording: appActions.stopRecording,
  pauseRecording: appActions.pauseRecording,
  resumeRecording: appActions.resumeRecording,
})

if (typeof window !== 'undefined') {
  preactRender(<RecordingApp actions={appActions} />, document.getElementById('app')!)
}

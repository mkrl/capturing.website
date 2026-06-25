import { hydrate, prerender as ssr } from 'preact-iso';
import './style.css'
import { appActions } from './appActions'
import { RecordingApp } from './components/RecordingApp'
import { initializePipWindow } from './pip'

if (typeof window !== 'undefined') {
  initializePipWindow({
    startRecording: appActions.startRecording,
    stopRecording: appActions.stopRecording,
    pauseRecording: appActions.pauseRecording,
    resumeRecording: appActions.resumeRecording,
  })

  hydrate(<RecordingApp actions={appActions} />, document.getElementById('app')!)
}

export async function prerender() {
   return await ssr(<RecordingApp actions={appActions} />)
}
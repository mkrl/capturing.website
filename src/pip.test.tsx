import { describe, expect, it, vi } from 'vitest'
import { initializePipWindow, openPipWindow } from './pip'
import { state } from './state'

describe('picture-in-picture controls', () => {
  it('opens a floating controls window and wires the record button to recording actions', async () => {
    const pipDocument = document.implementation.createHTMLDocument('PiP')
    const startRecording = vi.fn(() => Promise.resolve())
    const pipWindow = {
      document: pipDocument,
      close: vi.fn(),
      onpagehide: null as (() => void) | null,
    }
    Object.defineProperty(window, 'documentPictureInPicture', {
      configurable: true,
      value: {
        requestWindow: vi.fn(() => Promise.resolve(pipWindow)),
      },
    })

    initializePipWindow({
      startRecording,
      stopRecording: vi.fn(() => Promise.resolve()),
      pauseRecording: vi.fn(),
      resumeRecording: vi.fn(),
    })

    await openPipWindow()
    pipDocument.querySelector<HTMLButtonElement>('.record-toggle')?.click()

    expect(state.pipWindow).toBe(pipWindow)
    expect(pipDocument.querySelector('#pip-root')).not.toBeNull()
    expect(pipDocument.body.style.overflow).toBe('hidden')
    expect(startRecording).toHaveBeenCalledOnce()
  })
})

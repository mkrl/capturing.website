import { describe, expect, it, vi } from 'vitest'
import { clearMessages, commit, setCommitSideEffect, setError, setMode, setNotifyUi, setStatus, state } from './state'

describe('state transitions', () => {
  it('commits UI notifications and side effects when status changes', () => {
    const notify = vi.fn()
    const sideEffect = vi.fn()
    setNotifyUi(notify)
    setCommitSideEffect(sideEffect)

    setStatus('Ready to record')

    expect(state.status).toBe('Ready to record')
    expect(notify).toHaveBeenCalledOnce()
    expect(sideEffect).toHaveBeenCalledOnce()
  })

  it('tracks mode and error message changes through shared app state', () => {
    setMode('recording')
    setError('Microphone permission denied')

    expect(state.mode).toBe('recording')
    expect(state.error).toBe('Microphone permission denied')

    clearMessages()
    expect(state.error).toBe('')
  })

  it('allows explicit commits for direct state mutations', () => {
    const notify = vi.fn()
    setNotifyUi(notify)

    state.processingProgress = 0.5
    commit()

    expect(notify).toHaveBeenCalledOnce()
  })
})

import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Intro } from './Intro'

describe('Intro', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('shows the co-brand, fades, then hands over', () => {
    const onDone = vi.fn()
    const { container } = render(<Intro onDone={onDone} />)
    expect(screen.getByText('ValueMomentum')).toBeInTheDocument()
    expect(screen.getByText('ClaimAssist')).toBeInTheDocument()
    expect(container.querySelector('.intro')).not.toHaveClass('leaving')

    act(() => { vi.advanceTimersByTime(1400) })
    expect(container.querySelector('.intro')).toHaveClass('leaving')
    expect(onDone).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(320) })
    expect(onDone).toHaveBeenCalledTimes(1)
  })
})

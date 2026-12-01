import { vi } from 'vitest'
import ClaimPanel from '../components/ClaimPanel'
import type { ClaimDetail } from '../types'
import { investigators } from './fixtures'

type Overrides = Partial<React.ComponentProps<typeof ClaimPanel>>

/** Renders ClaimPanel with default no-op handlers and the fixture investigators. */
export function ClaimPanelHarness({ claim, ...overrides }: { claim: ClaimDetail } & Overrides) {
  return (
    <ClaimPanel
      claim={claim}
      investigators={investigators}
      busy={false}
      onClose={vi.fn()}
      onAssign={vi.fn()}
      onStatus={vi.fn()}
      onResolve={vi.fn()}
      onReview={vi.fn()}
      {...overrides}
    />
  )
}

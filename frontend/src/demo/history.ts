import type { DemoClaim, DemoState } from './state'

/** Claim states, outcomes and history labels, copied from the .NET models and services. */
export const ClaimStates = {
  Submitted: 'Submitted',
  QueuedForInvestigation: 'QueuedForInvestigation',
  UnderInvestigation: 'UnderInvestigation',
  AwaitingInformation: 'AwaitingInformation',
  Resolved: 'Resolved',
} as const

export const ClaimOutcomes = ['Approved', 'Rejected', 'Withdrawn'] as const

export const isActiveStatus = (status: string) => status !== ClaimStates.Resolved

export function displayStatus(status: string): string {
  switch (status) {
    case ClaimStates.QueuedForInvestigation:
      return 'Queued for investigation'
    case ClaimStates.UnderInvestigation:
      return 'Under investigation'
    case ClaimStates.AwaitingInformation:
      return 'Awaiting information'
    default:
      return status
  }
}

export const HistoryActors = {
  Claimant: 'Claimant',
  System: 'Fraud engine',
  Investigator: 'Demo investigator',
} as const

export const HistoryActions = {
  Submitted: 'Claim submitted',
  DuplicateFlagged: 'Duplicate submission flagged',
  Assigned: 'Investigator assigned',
  StatusChanged: 'Status changed',
  Resolved: 'Claim resolved',
  JustificationAccepted: 'Late-filing justification accepted',
  JustificationNotAccepted: 'Late-filing justification not accepted',
} as const

/** Appends an entry to the claim's audit trail (ClaimHistory.Record). */
export function recordHistory(
  state: DemoState,
  claim: DemoClaim,
  fromStatus: string | null,
  toStatus: string,
  action: string,
  actor: string,
  notes: string | null,
  occurredAt: string,
) {
  claim.history.push({
    id: state.nextHistoryId++,
    fromStatus,
    toStatus,
    action,
    actor,
    notes: notes !== null && notes.length > 1000 ? notes.slice(0, 1000) : notes,
    occurredAt,
  })
}

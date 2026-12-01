export type Policy = {
  policyNumber: string
  policyType: string
  policyholderName: string
  insuredPersonName: string
  coveredAssetIdentifier: string
  startDate: string
  endDate: string
  sumInsured: number
  allowedClaimTypes: string[]
}

export type FraudFlag = {
  ruleId: string
  ruleName?: string | null
  weight: number
  reason: string
  isCleared: boolean
  severity?: string | null
  action?: string | null
}

export type ClaimSummary = {
  id: number
  reference: string
  policyNumber: string
  policyType: string
  claimType: string
  natureOfClaim: string
  claimantName: string
  incidentLocation: string
  incidentDate: string
  incidentTime: string | null
  submittedAt: string
  fraudScore: number
  status: string
  resolutionOutcome: string | null
  investigatorName: string | null
  alertStatus: string
  flags: FraudFlag[]
}

export type DocumentInfo = {
  id: number
  purpose: string
  originalFileName: string
  contentType: string
  sizeBytes: number
  uploadedAt: string
}

/** Optional history entry; every field is optional because the contract may evolve. */
export type StatusHistoryEntry = {
  id?: number
  fromStatus?: string | null
  toStatus?: string | null
  status?: string | null
  action?: string | null
  occurredAt?: string | null
  actor?: string | null
  notes?: string | null
}

export type ClaimDetail = {
  summary: ClaimSummary
  incidentDescription: string
  requestedAmount: number
  sumInsured: number
  policyholderName: string
  insuredPersonName: string
  claimantEmail: string
  claimantPhone: string
  claimantRelationship: string
  lateFilingReason: string | null
  lateJustificationAccepted: boolean
  resolutionNotes: string | null
  documents: DocumentInfo[]
  duplicateAttempts: { id: number; attemptedClaimType: string; submittedAt: string; reason: string; matchedFd001: boolean }[]
  history?: StatusHistoryEntry[] | null
  statusHistory?: StatusHistoryEntry[] | null
}

export type Investigator = { id: number; fullName: string; email: string; username?: string | null }

export type Dashboard = {
  totalClaims: number
  highRiskClaims: number
  openInvestigations: number
  averageScore: number
  recentClaims: ClaimSummary[]
}

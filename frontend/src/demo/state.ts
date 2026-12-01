/** Shapes persisted by the browser demo. Everything here must survive JSON.stringify / JSON.parse. */

export type DemoPolicyholder = { id: number; fullName: string; email: string; phone: string }

export type DemoPolicy = {
  policyNumber: string
  policyType: string
  policyholderId: number
  insuredPersonName: string
  coveredAssetIdentifier: string
  startDate: string
  endDate: string
  sumInsured: number
  isActive: boolean
  allowedClaimTypes: string[]
}

export type DemoInvestigator = { id: number; username: string; fullName: string; email: string; isActive: boolean }

export type DemoFlag = {
  ruleId: string
  weight: number
  reason: string
  severity: string | null
  action: string | null
  isCleared: boolean
  clearedBy: string | null
  clearReason: string | null
  clearedAt: string | null
}

export type DemoDocument = {
  id: number
  purpose: string
  originalFileName: string
  contentType: string
  sizeBytes: number
  uploadedAt: string
}

export type DemoDuplicateAttempt = {
  id: number
  attemptedClaimType: string
  submittedAt: string
  reason: string
  matchedFd001: boolean
}

export type DemoHistoryEntry = {
  id: number
  fromStatus: string | null
  toStatus: string
  action: string
  actor: string
  notes: string | null
  occurredAt: string
}

export type DemoClaim = {
  id: number
  reference: string
  policyNumber: string
  claimType: string
  natureOfClaim: string
  incidentDate: string
  incidentTime: string | null
  incidentLocation: string
  incidentDescription: string
  gpsLatitude: number | null
  gpsLongitude: number | null
  thirdPartyInvolved: boolean
  thirdPartyName: string | null
  thirdPartyContact: string | null
  policeReportFiled: boolean
  policeReportNumber: string | null
  policeStationName: string | null
  injuryOrDeathInvolved: boolean
  injuredPersonName: string | null
  injuryType: string | null
  injuredPersonAge: number | null
  driverLicenseNumber: string | null
  vehicleRegistration: string | null
  claimantIsPolicyholder: boolean
  claimantName: string
  claimantRelationship: string
  claimantEmail: string
  claimantPhone: string
  requestedAmount: number
  lateFilingReason: string | null
  lateJustificationAccepted: boolean
  lateJustificationReviewedAt: string | null
  lateJustificationReviewNotes: string | null
  status: string
  resolutionOutcome: string | null
  resolutionNotes: string | null
  resolvedAt: string | null
  submittedAt: string
  analysisCompletedAt: string
  fraudScore: number
  assignedInvestigatorId: number | null
  /** True once a high-risk alert was written to the demo inbox for this claim. */
  alertSent: boolean
  flags: DemoFlag[]
  documents: DemoDocument[]
  duplicateAttempts: DemoDuplicateAttempt[]
  history: DemoHistoryEntry[]
}

export type DemoEmail = {
  id: number
  kind: 'otp' | 'receipt' | 'alert'
  to: string
  toName: string | null
  subject: string
  body: string
  sentAt: string
  read: boolean
}

export type DemoOtpEntry = { code: string; expiresAt: number; attempts: number }

export type DemoState = {
  version: number
  seededAt: string
  policyholders: DemoPolicyholder[]
  policies: DemoPolicy[]
  investigators: DemoInvestigator[]
  claims: DemoClaim[]
  emails: DemoEmail[]
  /** Keyed by lower-case email address. */
  otps: Record<string, DemoOtpEntry>
  /** Start (epoch ms) and count of the current one-minute OTP rate-limit window. */
  otpWindow: { start: number; count: number }
  nextClaimId: number
  nextHistoryId: number
  nextAttemptId: number
  nextDocumentId: number
  nextEmailId: number
}

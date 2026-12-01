import { addDays, addMonths, addYears, daysBetween, insurerDate, isoTime } from './dates'
import { ClaimStates, HistoryActions, HistoryActors, recordHistory } from './history'
import { createScoringService, HIGH_RISK_THRESHOLD, type ScoringService } from './scoring'
import type { DemoClaim, DemoInvestigator, DemoPolicy, DemoPolicyholder, DemoState } from './state'

export const STATE_VERSION = 1

/** The demo verifier accepts only these pairs (DemoPoliceReportVerifier), compared case-insensitively. */
const VERIFIED_REPORTS = new Set(['MH20260001|CENTRAL POLICE STATION', 'DL20260002|NORTH POLICE STATION', 'KA20260003|CITY POLICE STATION'])

export function isPoliceReportVerified(reportNumber: string, stationName: string): boolean {
  return VERIFIED_REPORTS.has(`${reportNumber.trim().toUpperCase()}|${stationName.trim().toUpperCase()}`)
}

/** Byte length of the tiny synthetic PDF the .NET seeder stores for the authorised-parent claim. */
function demoAuthorizationPdfSize(): number {
  const streamText = 'BT /F1 12 Tf 24 100 Td (Synthetic parent authorization - demo only.) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${streamText.length} >>\nstream\n${streamText}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let document = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(document.length)
    document += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const crossReferenceOffset = document.length
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) document += `${String(offset).padStart(10, '0')} 00000 n \n`
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${crossReferenceOffset}\n%%EOF`
  return document.length
}

const DAY = 86_400_000
const MINUTE = 60_000
const HOUR = 3_600_000

type ClaimSeed = {
  policy: DemoPolicy
  claimType: string
  nature: string
  incidentDate: string
  incidentTime: string
  submittedAt: number
  amount: number
  status: string
  outcome?: string
}

/**
 * Builds the sample data set of Services/DemoDataSeeder.cs: 11 policies, 7 policyholders, 3 investigators and 12 claims.
 * Every flag and score comes from the scoring service, so the seed cannot drift from what a live claim would produce.
 */
export function buildSeedState(nowMs: number, scoring: ScoringService = createScoringService()): DemoState {
  const today = insurerDate(nowMs)
  const end = addYears(today, 1)

  const holders: DemoPolicyholder[] = [
    ['Aarav Sharma', 'aarav.demo@example.test', '9876543210'],
    ['Rohan Mehta', 'rohan.demo@example.test', '9876543211'],
    ['Tara Nair', 'tara.demo@example.test', '9876543212'],
    ['Mira Iyer', 'mira.demo@example.test', '9876543213'],
    ['Kavya Rao', 'kavya.demo@example.test', '9876543214'],
    ['Dev Patel', 'dev.demo@example.test', '9876543215'],
    ['Isha Das', 'isha.demo@example.test', '9876543216'],
  ].map(([fullName, email, phone], index) => ({ id: index + 1, fullName, email, phone }))

  const investigators: DemoInvestigator[] = [
    { id: 1, username: 'anika.verma', fullName: 'Anika Verma', email: 'investigator.demo@example.test', isActive: true },
    { id: 2, username: 'rahul.menon', fullName: 'Rahul Menon', email: 'rahul.menon.demo@example.test', isActive: true },
    { id: 3, username: 'sofia.dsouza', fullName: "Sofia D'Souza", email: 'sofia.dsouza.demo@example.test', isActive: true },
  ]
  const investigator = investigators[0]

  const policy = (
    policyNumber: string,
    policyType: string,
    asset: string,
    startDate: string,
    endDate: string,
    holderIndex: number,
    sumInsured: number,
    ...allowedClaimTypes: string[]
  ): DemoPolicy => ({
    policyNumber,
    policyType,
    policyholderId: holders[holderIndex].id,
    insuredPersonName: holders[holderIndex].fullName,
    coveredAssetIdentifier: asset,
    startDate,
    endDate,
    sumInsured,
    isActive: true,
    allowedClaimTypes,
  })
  const auto = ['Vehicle Theft', 'Accident / Collision']
  const home = ['Property Damage', 'Theft', 'Natural Disaster']
  const policyList = [
    policy('AU1234567890', 'Auto', 'VIN-AARAV-01', addDays(today, -10), end, 0, 800_000, ...auto),
    policy('AU1234567891', 'Auto', 'VIN-ROHAN-01', addDays(today, -25), end, 1, 500_000, ...auto),
    policy('AU1234567892', 'Auto', 'VIN-TARA-01', addDays(today, -180), end, 2, 650_000, ...auto),
    policy('AU1234567893', 'Auto', 'VIN-MIRA-01', addDays(today, -90), end, 3, 700_000, ...auto),
    policy('HL1234567890', 'Health', 'HEALTH-KAVYA-01', addDays(today, -120), end, 4, 1_000_000, 'Medical / Injury'),
    policy('HM1234567890', 'Home', 'HOME-DEV-01', addDays(today, -320), end, 5, 2_000_000, ...home),
    policy('AU1234567894', 'Auto', 'VIN-DEV-01', addDays(today, -210), end, 5, 900_000, ...auto),
    policy('AU1234567895', 'Auto', 'VIN-ISHA-01', addDays(today, -160), end, 6, 600_000, ...auto),
    policy('HM1234567891', 'Home', 'HOME-MIRA-01', addDays(today, -200), end, 3, 1_500_000, ...home),
    policy('HM1234567892', 'Home', 'HOME-KAVYA-01', addDays(today, -150), end, 4, 1_200_000, ...home),
    // Cancelled and expired: submitting against it demonstrates the inactive-policy error.
    policy('AU1234567896', 'Auto', 'VIN-ISHA-00', addDays(today, -400), addDays(today, -35), 6, 550_000, ...auto),
  ]
  policyList[policyList.length - 1].isActive = false
  const byNumber = Object.fromEntries(policyList.map((item) => [item.policyNumber, item]))
  const holderOf = (item: DemoPolicy) => holders.find((holder) => holder.id === item.policyholderId)!

  const state: DemoState = {
    version: STATE_VERSION,
    seededAt: isoTime(nowMs),
    policyholders: holders,
    policies: policyList,
    investigators,
    claims: [],
    emails: [],
    otps: {},
    otpWindow: { start: 0, count: 0 },
    nextClaimId: 1,
    nextHistoryId: 1,
    nextAttemptId: 1,
    nextDocumentId: 1,
    nextEmailId: 1,
  }

  const createClaim = (seed: ClaimSeed): DemoClaim => {
    const holder = holderOf(seed.policy)
    const submittedAt = isoTime(seed.submittedAt)
    return {
      id: 0,
      reference: '',
      policyNumber: seed.policy.policyNumber,
      claimType: seed.claimType,
      natureOfClaim: seed.nature,
      incidentDate: seed.incidentDate,
      incidentTime: seed.incidentTime,
      incidentLocation: 'Pune',
      incidentDescription: 'Synthetic demonstration claim with details for investigator review.',
      gpsLatitude: null,
      gpsLongitude: null,
      thirdPartyInvolved: false,
      thirdPartyName: null,
      thirdPartyContact: null,
      policeReportFiled: false,
      policeReportNumber: null,
      policeStationName: null,
      injuryOrDeathInvolved: false,
      injuredPersonName: null,
      injuryType: null,
      injuredPersonAge: null,
      driverLicenseNumber: null,
      vehicleRegistration: null,
      claimantIsPolicyholder: true,
      claimantName: holder.fullName,
      claimantRelationship: 'Self',
      claimantEmail: holder.email,
      claimantPhone: holder.phone,
      requestedAmount: seed.amount,
      lateFilingReason: null,
      lateJustificationAccepted: false,
      lateJustificationReviewedAt: null,
      lateJustificationReviewNotes: null,
      status: seed.status,
      resolutionOutcome: seed.outcome ?? null,
      resolutionNotes: null,
      resolvedAt: seed.outcome ? isoTime(seed.submittedAt + DAY) : null,
      submittedAt,
      analysisCompletedAt: submittedAt,
      fraudScore: 0,
      assignedInvestigatorId: null,
      alertSent: false,
      flags: [],
      documents: [],
      duplicateAttempts: [],
      history: [],
    }
  }

  const seededSoFar: DemoClaim[] = []

  /** Runs the scoring service with the same inputs ClaimSubmissionService builds for a live submission. */
  const assess = (claim: DemoClaim, options: { duplicateMatch?: boolean; authorizationDocumentPresent?: boolean } = {}) => {
    const claimPolicy = byNumber[claim.policyNumber]
    const submittedMs = Date.parse(claim.submittedAt)
    const submittedDate = insurerDate(submittedMs)
    const windowStart = addMonths(submittedMs, -scoring.thresholds.frequentClaimsWindowMonths)
    const holderClaimCount =
      seededSoFar.filter(
        (other) => byNumber[other.policyNumber].policyholderId === claimPolicy.policyholderId && Date.parse(other.submittedAt) >= windowStart,
      ).length + 1
    const assessment = scoring.assess({
      duplicateMatch: options.duplicateMatch ?? false,
      policyAgeDaysAtSubmission: daysBetween(claimPolicy.startDate, submittedDate),
      isVehicleTheft: scoring.isTheftClaimType(claim.claimType),
      incidentTime: claim.incidentTime,
      claimsInLast12MonthsIncludingCurrent: holderClaimCount,
      daysSinceIncident: daysBetween(claim.incidentDate, submittedDate),
      lateJustificationAccepted: false,
      policeReportFiled: claim.policeReportFiled,
      policeReportVerified: claim.policeReportFiled && isPoliceReportVerified(claim.policeReportNumber ?? '', claim.policeStationName ?? ''),
      requestedAmount: claim.requestedAmount,
      sumInsured: claimPolicy.sumInsured,
      claimantMismatch: !claim.claimantIsPolicyholder,
      authorizationDocumentPresent: options.authorizationDocumentPresent ?? false,
    })
    for (const match of assessment.matches) {
      claim.flags.push({
        ruleId: match.ruleId,
        weight: match.weight,
        reason: match.reason,
        severity: match.severity,
        action: match.action,
        isCleared: false,
        clearedBy: null,
        clearReason: null,
        clearedAt: null,
      })
    }
    claim.fraudScore = assessment.score
    seededSoFar.push(claim)
    return claim
  }

  const historyClaims = [
    createClaim({ policy: byNumber.AU1234567894, claimType: 'Accident / Collision', nature: 'Accident', incidentDate: addDays(today, -260), incidentTime: '11:20', submittedAt: nowMs - 260 * DAY, amount: 22_000, status: ClaimStates.Resolved, outcome: 'Approved' }),
    createClaim({ policy: byNumber.HM1234567890, claimType: 'Property Damage', nature: 'Property Damage', incidentDate: addDays(today, -170), incidentTime: '14:05', submittedAt: nowMs - 170 * DAY, amount: 45_000, status: ClaimStates.Resolved, outcome: 'Approved' }),
    createClaim({ policy: byNumber.AU1234567894, claimType: 'Vehicle Theft', nature: 'Theft', incidentDate: addDays(today, -115), incidentTime: '18:30', submittedAt: nowMs - 115 * DAY, amount: 80_000, status: ClaimStates.Resolved, outcome: 'Rejected' }),
  ]
  for (const claim of historyClaims) {
    claim.resolvedAt = isoTime(Date.parse(claim.submittedAt) + 10 * DAY)
    seededSoFar.push(claim)
  }

  const theft = assess(createClaim({ policy: byNumber.AU1234567890, claimType: 'Vehicle Theft', nature: 'Theft', incidentDate: addDays(today, -2), incidentTime: '16:10', submittedAt: nowMs - 2 * HOUR, amount: 180_000, status: ClaimStates.Submitted }))
  const late = assess(createClaim({ policy: byNumber.HM1234567891, claimType: 'Property Damage', nature: 'Property Damage', incidentDate: addDays(today, -70), incidentTime: '12:00', submittedAt: nowMs - HOUR, amount: 120_000, status: ClaimStates.Submitted }))

  const invalidReport = createClaim({ policy: byNumber.AU1234567892, claimType: 'Accident / Collision', nature: 'Accident', incidentDate: addDays(today, -1), incidentTime: '20:15', submittedAt: nowMs - 45 * MINUTE, amount: 95_000, status: ClaimStates.QueuedForInvestigation })
  Object.assign(invalidReport, {
    thirdPartyInvolved: true,
    thirdPartyName: 'Demo Third Party',
    thirdPartyContact: '9876500000',
    policeReportFiled: true,
    policeReportNumber: 'BAD00001',
    policeStationName: 'Unknown Station',
  })
  assess(invalidReport)

  // An accident (not a theft) on a 25-day-old policy, so FD007 alone fires and FD002 does not.
  const highAmount = assess(createClaim({ policy: byNumber.AU1234567891, claimType: 'Accident / Collision', nature: 'Accident', incidentDate: addDays(today, -3), incidentTime: '10:30', submittedAt: nowMs - 35 * MINUTE, amount: 475_000, status: ClaimStates.QueuedForInvestigation }))
  const oddHour = assess(createClaim({ policy: byNumber.AU1234567895, claimType: 'Accident / Collision', nature: 'Accident', incidentDate: addDays(today, -4), incidentTime: '02:15', submittedAt: nowMs - 20 * MINUTE, amount: 75_000, status: ClaimStates.Submitted }))
  const frequentAndOdd = assess(createClaim({ policy: byNumber.HM1234567890, claimType: 'Natural Disaster', nature: 'Natural Disaster', incidentDate: addDays(today, -1), incidentTime: '01:45', submittedAt: nowMs - 15 * MINUTE, amount: 70_000, status: ClaimStates.QueuedForInvestigation }))

  const mismatch = createClaim({ policy: byNumber.HL1234567890, claimType: 'Medical / Injury', nature: 'Medical', incidentDate: addDays(today, -5), incidentTime: '13:30', submittedAt: nowMs - 10 * MINUTE, amount: 35_000, status: ClaimStates.Submitted })
  Object.assign(mismatch, {
    claimantIsPolicyholder: false,
    claimantName: 'Unknown Representative',
    claimantRelationship: 'Other',
    claimantEmail: 'unknown.demo@example.test',
    claimantPhone: '9876500011',
  })
  assess(mismatch)

  // The later attempt for the same accident is logged below as a duplicate attempt.
  const duplicate = assess(createClaim({ policy: byNumber.AU1234567893, claimType: 'Accident / Collision', nature: 'Accident', incidentDate: addDays(today, -8), incidentTime: '18:30', submittedAt: nowMs - 8 * DAY, amount: 90_000, status: ClaimStates.QueuedForInvestigation }), { duplicateMatch: true })

  const authorizedParent = createClaim({ policy: byNumber.HM1234567892, claimType: 'Property Damage', nature: 'Property Damage', incidentDate: addDays(today, -3), incidentTime: '15:20', submittedAt: nowMs - 5 * MINUTE, amount: 55_000, status: ClaimStates.Submitted })
  Object.assign(authorizedParent, {
    claimantIsPolicyholder: false,
    claimantName: 'Anita Rao',
    claimantRelationship: 'Parent',
    claimantEmail: 'anita.demo@example.test',
    claimantPhone: '9876543217',
  })
  assess(authorizedParent, { authorizationDocumentPresent: true })

  // Same order as the .NET seeder, so claim ids and references match its output.
  const all = [...historyClaims, theft, late, invalidReport, highAmount, oddHour, frequentAndOdd, mismatch, duplicate, authorizedParent]
  for (const claim of all) {
    if (claim.fraudScore > HIGH_RISK_THRESHOLD) claim.assignedInvestigatorId = investigator.id
    const resolved = claim.status === ClaimStates.Resolved
    recordHistory(state, claim, null, resolved ? ClaimStates.Submitted : claim.status, HistoryActions.Submitted, HistoryActors.Claimant, `Seeded demo claim; fraud score ${claim.fraudScore}.`, claim.submittedAt)
    if (claim.assignedInvestigatorId !== null) {
      recordHistory(state, claim, null, claim.status, HistoryActions.Assigned, HistoryActors.System, `Assigned to ${investigator.fullName}.`, isoTime(Date.parse(claim.submittedAt) + 1000))
    }
    if (resolved) {
      recordHistory(state, claim, ClaimStates.Submitted, ClaimStates.Resolved, HistoryActions.Resolved, HistoryActors.Investigator, claim.resolutionOutcome, claim.resolvedAt ?? claim.submittedAt)
    }
    claim.id = state.nextClaimId++
    claim.reference = `CLM-${insurerDate(Date.parse(claim.submittedAt)).slice(0, 4)}-${String(claim.id).padStart(6, '0')}`
    state.claims.push(claim)
  }

  authorizedParent.documents.push({
    id: state.nextDocumentId++,
    purpose: 'Authorization',
    originalFileName: 'parent-authorization-demo.pdf',
    contentType: 'application/pdf',
    sizeBytes: demoAuthorizationPdfSize(),
    uploadedAt: isoTime(nowMs),
  })
  duplicate.duplicateAttempts.push({
    id: state.nextAttemptId++,
    attemptedClaimType: duplicate.claimType,
    submittedAt: isoTime(Date.parse(duplicate.submittedAt) + 7 * DAY),
    reason: 'A second claim for the same accident was submitted seven days later.',
    matchedFd001: true,
  })

  return state
}

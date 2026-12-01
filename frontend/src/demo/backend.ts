import type { ClaimDetail, ClaimSummary, Dashboard, Investigator, Policy } from '../types'
import { isValidEmail } from '../lib/validation'
import { addDays, addMonths, daysBetween, insurerDate, isoTime, MINUTE_MS } from './dates'
import { ClaimOutcomes, ClaimStates, displayStatus, HistoryActions, HistoryActors, isActiveStatus, recordHistory } from './history'
import { alertBody, alertSubject, otpEmail, receiptEmail } from './mail'
import { createScoringService, HIGH_RISK_THRESHOLD, type ScoringService } from './scoring'
import { buildSeedState, isPoliceReportVerified, STATE_VERSION } from './seed'
import type { DemoClaim, DemoEmail, DemoFlag, DemoState } from './state'
import {
  flag,
  mergeErrors,
  MAX_REQUEST_BYTES,
  TOO_LARGE_MESSAGE,
  validateClaimForm,
  validateDocuments,
  ValidationMessages,
  type FileInfo,
  type FormFields,
  type FormFiles,
  type PolicyView,
} from './validator'

export const STORAGE_KEY = 'claimassist-demo-state-v1'
const RESOLVED_MESSAGE = 'The claim is already resolved.'
const OTP_LIFETIME_MS = 10 * MINUTE_MS
const OTP_MAXIMUM_ATTEMPTS = 5
const OTP_PER_MINUTE = 5
const DOCUMENT_TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }

export type DemoResponse = { status: number; body: unknown }

export type DemoBackendOptions = {
  /** Where the state is kept; pass null for memory only. Defaults to window.localStorage when it is available. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  /** Current time in epoch milliseconds. */
  now?: () => number
  /** Six-digit code generator, replaceable in tests. */
  generateCode?: () => string
  /** Address shown as "Review queue" in alert emails. */
  reviewQueueUrl?: () => string
  scoring?: ScoringService
}

const problem = (status: number, detail: string): DemoResponse => ({ status, body: { title: detail, detail, status } })
const apiError = (status: number, message: string): DemoResponse => ({ status, body: { message } })
const validationProblem = (errors: Record<string, string[]>): DemoResponse => ({
  status: 400,
  body: { title: 'One or more validation errors occurred.', status: 400, errors },
})
const ok = (body: unknown): DemoResponse => ({ status: 200, body })

function defaultStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function defaultCode() {
  const values = new Uint32Array(1)
  globalThis.crypto.getRandomValues(values)
  return String(values[0] % 1_000_000).padStart(6, '0')
}

/** decimal.Round(x, 1) uses banker's rounding. */
function roundHalfEven(value: number): number {
  const scaled = Number((value * 10).toFixed(6))
  const floor = Math.floor(scaled)
  if (Math.abs(scaled - floor - 0.5) < 1e-9) return (floor % 2 === 0 ? floor : floor + 1) / 10
  return Math.round(scaled) / 10
}

type ParsedBody = { fields: FormFields; files: FormFiles; json: Record<string, unknown>; totalBytes: number }

function parseBody(body: BodyInit | null | undefined): ParsedBody {
  const parsed: ParsedBody = { fields: {}, files: {}, json: {}, totalBytes: 0 }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    for (const [key, value] of body.entries()) {
      if (typeof value === 'string') {
        parsed.fields[key] ??= value
      } else {
        const file: FileInfo = { name: value.name, size: value.size, type: value.type }
        parsed.totalBytes += value.size
        ;(parsed.files[key] ??= []).push(file)
      }
    }
  } else if (typeof body === 'string' && body.trim()) {
    try {
      const value: unknown = JSON.parse(body)
      if (typeof value === 'object' && value !== null) parsed.json = value as Record<string, unknown>
    } catch {
      // An unreadable JSON body is treated like an empty one; each endpoint reports its own missing values.
    }
  }
  return parsed
}

function basename(name: string) {
  return name.split(/[\\/]/).pop() ?? name
}

function extensionOf(name: string) {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot).toLowerCase() : ''
}

export function createDemoBackend(options: DemoBackendOptions = {}) {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const clock = options.now ?? (() => Date.now())
  const generateCode = options.generateCode ?? defaultCode
  const reviewQueueUrl = options.reviewQueueUrl ?? (() => (typeof window === 'undefined' ? '' : `${window.location.origin}${window.location.pathname}`))
  const scoring = options.scoring ?? createScoringService()
  const listeners = new Set<() => void>()

  const load = (): DemoState => {
    try {
      const raw = storage?.getItem(STORAGE_KEY)
      if (raw) {
        const saved = JSON.parse(raw) as DemoState
        if (saved?.version === STATE_VERSION && Array.isArray(saved.claims) && Array.isArray(saved.policies)) return saved
      }
    } catch {
      // Unreadable or blocked storage: fall back to the sample data.
    }
    return buildSeedState(clock(), scoring)
  }

  let state = load()
  let version = 0

  const persist = () => {
    version += 1
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // Storage may be full or blocked; the demo keeps working from memory.
    }
    for (const listener of listeners) listener()
  }

  const nowIso = () => isoTime(clock())
  const today = () => insurerDate(clock())
  const policyOf = (claim: DemoClaim): PolicyView => policyView(claim.policyNumber)!
  const policyView = (policyNumber: string): PolicyView | undefined => {
    const policy = state.policies.find((item) => item.policyNumber.toLowerCase() === policyNumber.toLowerCase())
    const policyholder = policy && state.policyholders.find((item) => item.id === policy.policyholderId)
    return policy && policyholder ? { ...policy, policyholder } : undefined
  }
  const investigatorName = (id: number | null) => state.investigators.find((item) => item.id === id)?.fullName ?? null
  const claimById = (id: number) => state.claims.find((item) => item.id === id)

  // ---- Email ---------------------------------------------------------------------------------------------------

  const sendEmail = (kind: DemoEmail['kind'], to: string, toName: string | null, subject: string, body: string) => {
    state.emails.push({ id: state.nextEmailId++, kind, to, toName, subject, body, sentAt: nowIso(), read: false })
  }

  const queueHighRiskAlert = (claim: DemoClaim, investigator: { fullName: string; email: string }) => {
    const policy = policyOf(claim)
    sendEmail('alert', investigator.email, investigator.fullName, alertSubject(claim), alertBody(claim, policy, investigator, scoring.rules, reviewQueueUrl()))
    claim.alertSent = true
  }

  // ---- OTP -----------------------------------------------------------------------------------------------------

  const otpKey = (email: string) => email.trim().toLowerCase()

  /** Checks the code without consuming it; wrong guesses count towards the attempt limit (OtpService.Verify). */
  const verifyOtp = (email: string, code: string): 'valid' | 'invalid' | 'tooMany' => {
    const key = otpKey(email)
    const entry = state.otps[key]
    if (!entry) return 'invalid'
    if (entry.expiresAt <= clock()) {
      delete state.otps[key]
      return 'invalid'
    }
    if (entry.attempts >= OTP_MAXIMUM_ATTEMPTS) return 'tooMany'
    if (entry.code === code.trim()) return 'valid'
    entry.attempts += 1
    return entry.attempts >= OTP_MAXIMUM_ATTEMPTS ? 'tooMany' : 'invalid'
  }

  const sendOtp = (email: string): DemoResponse => {
    if (!isValidEmail(email)) return validationProblem({ Email: [ValidationMessages.Email] })
    const now = clock()
    if (now - state.otpWindow.start >= MINUTE_MS) state.otpWindow = { start: now, count: 0 }
    if (state.otpWindow.count >= OTP_PER_MINUTE) {
      return apiError(429, 'Too many verification codes were requested. Wait a minute and try again.')
    }
    state.otpWindow.count += 1
    const code = generateCode()
    state.otps[otpKey(email)] = { code, expiresAt: now + OTP_LIFETIME_MS, attempts: 0 }
    const message = otpEmail(code)
    sendEmail('otp', email.trim(), null, message.subject, message.body)
    persist()
    return ok({ message: 'A verification code was sent to the supplied email address.' })
  }

  // ---- DTO mapping ---------------------------------------------------------------------------------------------

  const alertStatus = (claim: DemoClaim) =>
    claim.alertSent ? 'Sent to demo inbox' : claim.fraudScore > HIGH_RISK_THRESHOLD ? 'Seeded demo: alert not sent' : 'Not required'

  const toSummary = (claim: DemoClaim): ClaimSummary => {
    const policy = policyOf(claim)
    return {
      id: claim.id,
      reference: claim.reference,
      policyNumber: policy.policyNumber,
      policyType: policy.policyType,
      claimType: claim.claimType,
      natureOfClaim: claim.natureOfClaim,
      claimantName: claim.claimantName,
      incidentLocation: claim.incidentLocation,
      incidentDate: claim.incidentDate,
      incidentTime: claim.incidentTime ? `${claim.incidentTime}:00` : null,
      submittedAt: claim.submittedAt,
      fraudScore: claim.fraudScore,
      status: claim.status,
      resolutionOutcome: claim.resolutionOutcome,
      investigatorName: investigatorName(claim.assignedInvestigatorId),
      alertStatus: alertStatus(claim),
      flags: [...claim.flags]
        .sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0))
        .map((item) => ({
          ruleId: item.ruleId,
          ruleName: scoring.rules.nameFor(item.ruleId),
          weight: item.weight,
          reason: item.reason,
          isCleared: item.isCleared,
          severity: item.severity ?? scoring.rules.find(item.ruleId)?.severity ?? null,
          action: item.action ?? scoring.rules.find(item.ruleId)?.action ?? null,
        })),
    }
  }

  const toDetail = (claim: DemoClaim): ClaimDetail => {
    const policy = policyOf(claim)
    return {
      summary: toSummary(claim),
      incidentDescription: claim.incidentDescription,
      requestedAmount: claim.requestedAmount,
      sumInsured: policy.sumInsured,
      policyholderName: policy.policyholder.fullName,
      insuredPersonName: policy.insuredPersonName,
      claimantEmail: claim.claimantEmail,
      claimantPhone: claim.claimantPhone,
      claimantRelationship: claim.claimantRelationship,
      lateFilingReason: claim.lateFilingReason,
      lateJustificationAccepted: claim.lateJustificationAccepted,
      resolutionNotes: claim.resolutionNotes,
      documents: [...claim.documents].sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt) || a.id - b.id),
      duplicateAttempts: [...claim.duplicateAttempts].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)),
      history: [...claim.history].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id - b.id),
      lateJustificationReviewedAt: claim.lateJustificationReviewedAt,
      lateJustificationReviewNotes: claim.lateJustificationReviewNotes,
    } as ClaimDetail
  }

  // ---- Read endpoints ------------------------------------------------------------------------------------------

  const listPolicies = (): Policy[] =>
    // The .NET API hides inactive policies unless includeInactive=true. The demo form has no other way to type a
    // policy number, so it lists every policy, which lets the inactive-policy message be seen from the form.
    [...state.policies]
      .sort((a, b) => (a.policyNumber < b.policyNumber ? -1 : 1))
      .map((policy) => ({
        policyNumber: policy.policyNumber,
        policyType: policy.policyType,
        policyholderName: state.policyholders.find((item) => item.id === policy.policyholderId)!.fullName,
        insuredPersonName: policy.insuredPersonName,
        coveredAssetIdentifier: policy.coveredAssetIdentifier,
        startDate: policy.startDate,
        endDate: policy.endDate,
        sumInsured: policy.sumInsured,
        allowedClaimTypes: [...policy.allowedClaimTypes].sort(),
      }))

  const listInvestigators = (): Investigator[] =>
    state.investigators
      .filter((item) => item.isActive)
      .sort((a, b) => a.fullName.localeCompare(b.fullName))
      .map((item) => ({ id: item.id, username: item.username, fullName: item.fullName, email: item.email }))

  const dashboard = (): Dashboard => {
    const claims = state.claims
    const recent = [...claims].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || b.id - a.id)
    const total = claims.reduce((sum, claim) => sum + claim.fraudScore, 0)
    return {
      totalClaims: claims.length,
      highRiskClaims: claims.filter((claim) => claim.fraudScore > HIGH_RISK_THRESHOLD).length,
      openInvestigations: claims.filter((claim) => isActiveStatus(claim.status)).length,
      averageScore: claims.length === 0 ? 0 : roundHalfEven(total / claims.length),
      recentClaims: recent.slice(0, 8).map(toSummary),
    }
  }

  const listClaims = (query: URLSearchParams): ClaimSummary[] => {
    const status = query.get('status')
    const term = query.get('search')?.trim().toLowerCase()
    return state.claims
      .filter((claim) => !status?.trim() || claim.status === status)
      .filter((claim) => query.get('highRiskOnly') !== 'true' || claim.fraudScore > HIGH_RISK_THRESHOLD)
      .filter((claim) => {
        if (!term) return true
        const holder = policyOf(claim).policyholder.fullName
        return [claim.reference, claim.policyNumber, holder, claim.claimantName].some((value) => value.toLowerCase().includes(term))
      })
      .sort((a, b) => b.fraudScore - a.fraudScore || b.submittedAt.localeCompare(a.submittedAt) || b.id - a.id)
      .map(toSummary)
  }

  // ---- Submission ----------------------------------------------------------------------------------------------

  const recalculate = (claim: DemoClaim) => {
    claim.fraudScore = scoring.calculateScore(claim.flags.filter((item) => !item.isCleared).map((item) => item.weight))
    if (claim.fraudScore > HIGH_RISK_THRESHOLD && claim.status === ClaimStates.Submitted) claim.status = ClaimStates.QueuedForInvestigation
  }

  const toFlag = (match: { ruleId: string; weight: number; reason: string; severity: string; action: string }): DemoFlag => ({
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

  const submitClaim = (parsed: ParsedBody): DemoResponse => {
    if (parsed.totalBytes > MAX_REQUEST_BYTES) return problem(413, TOO_LARGE_MESSAGE)
    const { fields: form, files } = parsed
    const text = (name: string) => form[name]?.trim() ?? ''
    const policy = policyView(text('PolicyNumber'))
    if (!policy) return validationProblem({ PolicyNumber: [ValidationMessages.PolicyNumber] })

    const { errors: formErrors, validated } = validateClaimForm(form, policy, today())
    const errors = mergeErrors(formErrors, validateDocuments(form, files, policy))
    if (Object.keys(errors).length > 0 || !validated) return validationProblem(errors)

    const claimantEmail = text('ClaimantEmail')
    // Verify without consuming: the code is only burned once the claim has been saved.
    const otpResult = verifyOtp(claimantEmail, form.OtpCode ?? '')
    if (otpResult !== 'valid') {
      persist()
      return validationProblem({ OtpCode: [otpResult === 'tooMany' ? ValidationMessages.OtpTooManyAttempts : ValidationMessages.OtpInvalid] })
    }

    const submittedMs = clock()
    const submittedAt = isoTime(submittedMs)
    const claimType = text('ClaimType')
    const natureOfClaim = text('NatureOfClaim')
    const location = text('IncidentLocation')
    const activeInvestigator = [...state.investigators].filter((item) => item.isActive).sort((a, b) => a.id - b.id)[0]
    if (!activeInvestigator) return problem(503, 'No active investigator is configured; the claim was not submitted.')

    // One active claim per incident: same policy, same date, compatible time, same nature and location.
    const activeMatch = state.claims.find(
      (existing) =>
        existing.policyNumber === policy.policyNumber &&
        existing.incidentDate === validated.incidentDate &&
        existing.status !== ClaimStates.Resolved &&
        existing.natureOfClaim.toLowerCase() === natureOfClaim.toLowerCase() &&
        (existing.incidentTime === validated.incidentTime || existing.incidentTime === null || validated.incidentTime === null) &&
        existing.incidentLocation.toLowerCase() === location.toLowerCase(),
    )

    if (activeMatch) {
      // Same policy and same incident date is always inside the FD001 window, so only the claim type decides.
      const fd001Matches = activeMatch.claimType.toLowerCase() === claimType.toLowerCase()
      activeMatch.duplicateAttempts.push({
        id: state.nextAttemptId++,
        attemptedClaimType: claimType,
        submittedAt,
        reason: 'A matching active claim already exists for this policy and incident.',
        matchedFd001: fd001Matches,
      })
      if (fd001Matches && !activeMatch.flags.some((item) => item.ruleId === 'FD001' && !item.isCleared)) {
        activeMatch.flags.push(toFlag(scoring.duplicateMatch()))
        const statusBefore = activeMatch.status
        recalculate(activeMatch)
        activeMatch.analysisCompletedAt = submittedAt
        // The claim may have no assigned investigator yet; the alert goes to whoever owns it after this point.
        let owner = state.investigators.find((item) => item.id === activeMatch.assignedInvestigatorId)
        if (!owner) {
          owner = activeInvestigator
          activeMatch.assignedInvestigatorId = owner.id
          recordHistory(state, activeMatch, null, activeMatch.status, HistoryActions.Assigned, HistoryActors.System, `Assigned to ${owner.fullName}.`, submittedAt)
        }
        // An alert is raised only when the updated score is strictly above the threshold.
        if (activeMatch.fraudScore > HIGH_RISK_THRESHOLD) queueHighRiskAlert(activeMatch, owner)
        recordHistory(
          state,
          activeMatch,
          statusBefore,
          activeMatch.status,
          HistoryActions.DuplicateFlagged,
          HistoryActors.System,
          `A second ${claimType} submission for the same incident was rejected; FD001 added, score now ${activeMatch.fraudScore}.`,
          submittedAt,
        )
      }
      persist()
      return apiError(409, 'A matching active claim already exists. This second submission was not created.')
    }

    // FD001 on the new claim: another claim on this policy (any status) with the same type inside the window.
    const window = scoring.thresholds.duplicateWindowDays
    const earliest = addDays(validated.incidentDate, -window)
    const latest = addDays(validated.incidentDate, window)
    const duplicateMatch = state.claims.some(
      (item) =>
        item.policyNumber === policy.policyNumber &&
        item.incidentDate >= earliest &&
        item.incidentDate <= latest &&
        item.claimType.toLowerCase() === claimType.toLowerCase(),
    )

    const windowStart = addMonths(submittedMs, -scoring.thresholds.frequentClaimsWindowMonths)
    const holderClaimCount =
      state.claims.filter((item) => policyOf(item).policyholderId === policy.policyholderId && Date.parse(item.submittedAt) >= windowStart).length + 1

    const isPolicyholder = flag(form.ClaimantIsPolicyholder)
    const claimantName = isPolicyholder ? policy.policyholder.fullName : text('ClaimantName')
    const claimantPhone = text('ClaimantPhone')
    const different = (first: string, second: string) => first.trim().toLowerCase() !== second.trim().toLowerCase()
    const digits = (value: string) => value.replaceAll(/\D/g, '')
    // A claimant who says they are the policyholder is not a mismatch merely for typing another contact email or phone.
    const claimantMismatch =
      !isPolicyholder &&
      (different(claimantName, policy.policyholder.fullName) ||
        different(digits(claimantPhone), digits(policy.policyholder.phone)) ||
        different(claimantEmail, policy.policyholder.email))
    const policeReportFiled = flag(form.PoliceReportFiled)
    const assessment = scoring.assess({
      duplicateMatch,
      policyAgeDaysAtSubmission: daysBetween(policy.startDate, insurerDate(submittedMs)),
      isVehicleTheft: scoring.isTheftClaimType(claimType),
      incidentTime: validated.incidentTime,
      claimsInLast12MonthsIncludingCurrent: holderClaimCount,
      daysSinceIncident: daysBetween(validated.incidentDate, insurerDate(submittedMs)),
      lateJustificationAccepted: false,
      policeReportFiled,
      policeReportVerified: policeReportFiled && isPoliceReportVerified(text('PoliceReportNumber'), text('PoliceStationName')),
      requestedAmount: validated.requestedAmount,
      sumInsured: policy.sumInsured,
      claimantMismatch,
      authorizationDocumentPresent: (files.AuthorizationDocument?.[0]?.size ?? 0) > 0,
    })

    const orNull = (name: string) => text(name) || null
    const claim: DemoClaim = {
      id: state.nextClaimId++,
      reference: '',
      policyNumber: policy.policyNumber,
      claimType,
      natureOfClaim,
      incidentDate: validated.incidentDate,
      incidentTime: validated.incidentTime,
      incidentLocation: location,
      incidentDescription: text('IncidentDescription'),
      gpsLatitude: validated.gpsLatitude,
      gpsLongitude: validated.gpsLongitude,
      thirdPartyInvolved: flag(form.ThirdPartyInvolved),
      thirdPartyName: orNull('ThirdPartyName'),
      thirdPartyContact: orNull('ThirdPartyContact'),
      policeReportFiled,
      policeReportNumber: orNull('PoliceReportNumber'),
      policeStationName: orNull('PoliceStationName'),
      injuryOrDeathInvolved: flag(form.InjuryOrDeathInvolved),
      injuredPersonName: orNull('InjuredPersonName'),
      injuryType: orNull('InjuryType'),
      injuredPersonAge: validated.injuredPersonAge,
      driverLicenseNumber: orNull('DriverLicenseNumber'),
      vehicleRegistration: orNull('VehicleRegistration'),
      claimantIsPolicyholder: isPolicyholder,
      claimantName,
      claimantRelationship: isPolicyholder ? 'Self' : text('ClaimantRelationship'),
      claimantEmail,
      claimantPhone,
      requestedAmount: validated.requestedAmount,
      lateFilingReason: orNull('LateFilingReason'),
      lateJustificationAccepted: false,
      lateJustificationReviewedAt: null,
      lateJustificationReviewNotes: null,
      status: assessment.isHighRisk ? ClaimStates.QueuedForInvestigation : ClaimStates.Submitted,
      resolutionOutcome: null,
      resolutionNotes: null,
      resolvedAt: null,
      submittedAt,
      analysisCompletedAt: submittedAt,
      fraudScore: assessment.score,
      assignedInvestigatorId: activeInvestigator.id,
      alertSent: false,
      flags: assessment.matches.map(toFlag),
      documents: [],
      duplicateAttempts: [],
      history: [],
    }
    claim.reference = `CLM-${insurerDate(submittedMs).slice(0, 4)}-${String(claim.id).padStart(6, '0')}`
    recordHistory(
      state,
      claim,
      null,
      claim.status,
      HistoryActions.Submitted,
      HistoryActors.Claimant,
      `Fraud score ${claim.fraudScore}; ${assessment.matches.length} rule(s) fired. Assigned to ${activeInvestigator.fullName}.`,
      submittedAt,
    )

    // Documents are recorded by file name and size only; the bytes never leave the browser tab.
    const purposes: [string, string][] = [
      ['PoliceReportDocument', 'PoliceReport'],
      ['DriverLicenseDocument', 'DriverLicense'],
      ['VehicleRegistrationDocument', 'VehicleRegistration'],
      ['MedicalEvidenceDocument', 'MedicalEvidence'],
      ['AuthorizationDocument', 'Authorization'],
    ]
    const stored: [string, FileInfo][] = purposes.flatMap(([field, purpose]) => (files[field]?.[0]?.size ? [[purpose, files[field][0]] as [string, FileInfo]] : []))
    for (const file of files.OtherDocuments ?? []) if (file.size > 0) stored.push(['Other', file])
    for (const [purpose, file] of stored) {
      claim.documents.push({
        id: state.nextDocumentId++,
        purpose,
        originalFileName: basename(file.name),
        contentType: DOCUMENT_TYPES[extensionOf(file.name)],
        sizeBytes: file.size,
        uploadedAt: submittedAt,
      })
    }

    state.claims.push(claim)
    // The claim is saved; only now is the one-time code burned.
    delete state.otps[otpKey(claimantEmail)]
    const receipt = receiptEmail(claim.reference)
    sendEmail('receipt', claimantEmail, claim.claimantName, receipt.subject, receipt.body)
    if (assessment.isHighRisk) queueHighRiskAlert(claim, activeInvestigator)
    persist()
    return { status: 201, body: { id: claim.id, reference: claim.reference, receiptEmailSent: true, receiptEmailStatus: 'Sent' } }
  }

  // ---- Investigator actions ------------------------------------------------------------------------------------

  const notFound = () => apiError(404, 'Claim not found.')

  const assign = (claim: DemoClaim | undefined, body: Record<string, unknown>): DemoResponse => {
    if (!claim) return notFound()
    if (!isActiveStatus(claim.status)) return apiError(409, RESOLVED_MESSAGE)
    const investigator = state.investigators.find((item) => item.id === Number(body.investigatorId) && item.isActive)
    if (!investigator) return validationProblem({ InvestigatorId: ['Select an active investigator.'] })
    const previous = investigatorName(claim.assignedInvestigatorId)
    claim.assignedInvestigatorId = investigator.id
    recordHistory(
      state,
      claim,
      claim.status,
      claim.status,
      HistoryActions.Assigned,
      HistoryActors.Investigator,
      previous === null ? `Assigned to ${investigator.fullName}.` : `Reassigned from ${previous} to ${investigator.fullName}.`,
      nowIso(),
    )
    persist()
    return ok({ id: claim.id, fullName: investigator.fullName })
  }

  const ALLOWED_TRANSITIONS = new Set([
    `${ClaimStates.Submitted}>${ClaimStates.UnderInvestigation}`,
    `${ClaimStates.QueuedForInvestigation}>${ClaimStates.UnderInvestigation}`,
    `${ClaimStates.UnderInvestigation}>${ClaimStates.AwaitingInformation}`,
    `${ClaimStates.AwaitingInformation}>${ClaimStates.UnderInvestigation}`,
  ])

  const changeStatus = (claim: DemoClaim | undefined, body: Record<string, unknown>): DemoResponse => {
    if (!claim) return notFound()
    if (!isActiveStatus(claim.status)) return apiError(409, RESOLVED_MESSAGE)
    const requested = String(body.status ?? '')
    if (!ALLOWED_TRANSITIONS.has(`${claim.status}>${requested}`)) {
      return validationProblem({ Status: [`Transition from ${displayStatus(claim.status)} to ${displayStatus(requested)} is not allowed.`] })
    }
    const previous = claim.status
    claim.status = requested
    recordHistory(state, claim, previous, claim.status, HistoryActions.StatusChanged, HistoryActors.Investigator, null, nowIso())
    persist()
    return ok({ id: claim.id, status: claim.status })
  }

  const resolve = (claim: DemoClaim | undefined, body: Record<string, unknown>): DemoResponse => {
    const outcome = String(body.outcome ?? '')
    const notes = String(body.notes ?? '')
    const outcomeValid = (ClaimOutcomes as readonly string[]).includes(outcome)
    if (!outcomeValid || !notes.trim()) {
      return validationProblem({ Outcome: [outcomeValid ? 'Add investigator notes before resolving the claim.' : 'Choose Approved, Rejected, or Withdrawn.'] })
    }
    if (!claim) return notFound()
    if (!isActiveStatus(claim.status)) return apiError(409, RESOLVED_MESSAGE)
    const before = claim.status
    const resolvedAt = nowIso()
    claim.status = ClaimStates.Resolved
    claim.resolutionOutcome = outcome
    claim.resolutionNotes = notes.trim()
    claim.resolvedAt = resolvedAt
    recordHistory(state, claim, before, claim.status, HistoryActions.Resolved, HistoryActors.Investigator, `${outcome}: ${claim.resolutionNotes}`, resolvedAt)
    persist()
    return ok({ id: claim.id, status: claim.status, resolutionOutcome: claim.resolutionOutcome })
  }

  const reviewJustification = (claim: DemoClaim | undefined, body: Record<string, unknown>): DemoResponse => {
    const notes = String(body.notes ?? '')
    if (!notes.trim()) return validationProblem({ Notes: ['Add a reason for the review decision.'] })
    if (!claim) return notFound()
    if (!isActiveStatus(claim.status)) return apiError(409, RESOLVED_MESSAGE)
    const accepted = body.accepted === true
    if (accepted && !claim.lateFilingReason?.trim()) return apiError(409, 'The claimant did not provide a late-filing justification.')
    const reviewNotes = notes.trim()
    const now = nowIso()
    const reviewer = investigatorName(claim.assignedInvestigatorId)
    claim.lateJustificationReviewedAt = now
    claim.lateJustificationReviewNotes = reviewNotes
    recordHistory(
      state,
      claim,
      claim.status,
      claim.status,
      accepted ? HistoryActions.JustificationAccepted : HistoryActions.JustificationNotAccepted,
      reviewer ?? HistoryActors.Investigator,
      reviewNotes,
      now,
    )
    if (accepted) {
      claim.lateJustificationAccepted = true
      const lateFlag = claim.flags.find((item) => item.ruleId === 'FD005' && !item.isCleared)
      if (lateFlag) {
        lateFlag.isCleared = true
        lateFlag.clearedBy = reviewer ?? 'Demo investigator'
        lateFlag.clearReason = reviewNotes
        lateFlag.clearedAt = now
      }
      claim.fraudScore = scoring.calculateScore(claim.flags.filter((item) => !item.isCleared).map((item) => item.weight))
      claim.analysisCompletedAt = now
    }
    persist()
    return ok({ id: claim.id, fraudScore: claim.fraudScore, lateJustificationAccepted: claim.lateJustificationAccepted })
  }

  const reset = () => {
    state = buildSeedState(clock(), scoring)
    persist()
  }

  // ---- Router --------------------------------------------------------------------------------------------------

  const handle = (path: string, init?: RequestInit): DemoResponse => {
    const url = new URL(path, 'http://demo.local')
    const method = (init?.method ?? 'GET').toUpperCase()
    const route = `${method} ${url.pathname.replace(/\/+$/, '')}`
    const parsed = () => parseBody(init?.body)
    const claimRoute = /^(GET|POST) \/api\/claims\/(\d+)(?:\/(assign|status|resolve|justification-review))?$/.exec(route)

    switch (route) {
      case 'GET /api/health':
        return ok({ status: 'ok' })
      case 'GET /api/antiforgery/token':
        return ok({ requestToken: 'demo-token' })
      case 'GET /api/policies':
        return ok(listPolicies())
      case 'GET /api/investigators':
        return ok(listInvestigators())
      case 'GET /api/dashboard':
        return ok(dashboard())
      case 'GET /api/claims':
        return ok(listClaims(url.searchParams))
      case 'POST /api/claims':
        return submitClaim(parsed())
      case 'POST /api/otp/send':
        return sendOtp(String(parsed().json.email ?? ''))
      case 'POST /api/demo/reset':
        reset()
        return ok({ message: 'Synthetic demo data was reset.' })
    }

    if (claimRoute) {
      const [, verb, id, action] = claimRoute
      const claim = claimById(Number(id))
      if (verb === 'GET' && !action) return claim ? ok(toDetail(claim)) : notFound()
      const body = parsed().json
      if (verb === 'POST' && action === 'assign') return assign(claim, body)
      if (verb === 'POST' && action === 'status') return changeStatus(claim, body)
      if (verb === 'POST' && action === 'resolve') return resolve(claim, body)
      if (verb === 'POST' && action === 'justification-review') return reviewJustification(claim, body)
    }
    if (/^GET \/api\/claims\/\d+\/documents\/\d+$/.test(route)) {
      return apiError(404, 'Demo documents keep only a file name and size, so there is nothing to download.')
    }
    return apiError(404, 'Not found.')
  }

  return {
    /** Same contract as fetch: a status and a JSON body. Asynchronous so it can replace a network call. */
    request: async (path: string, init?: RequestInit): Promise<DemoResponse> => handle(path, init),
    getState: () => state,
    /** Changes whenever the state changes; use with useSyncExternalStore. */
    getVersion: () => version,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    inbox: () => [...state.emails].sort((a, b) => b.id - a.id),
    unreadCount: () => state.emails.filter((item) => !item.read).length,
    markRead: (id: number) => {
      const email = state.emails.find((item) => item.id === id)
      if (email && !email.read) {
        email.read = true
        persist()
      }
    },
    markAllRead: () => {
      if (state.emails.some((item) => !item.read)) {
        for (const email of state.emails) email.read = true
        persist()
      }
    },
    reset,
    scoring,
  }
}

export type DemoBackend = ReturnType<typeof createDemoBackend>

let shared: DemoBackend | undefined

/** The backend used by the running app: one instance per page, backed by localStorage. */
export function getDemoBackend(): DemoBackend {
  shared ??= createDemoBackend()
  return shared
}

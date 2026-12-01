import { describe, expect, it } from 'vitest'
import type { ClaimDetail, ClaimSummary, Dashboard, Investigator, Policy } from '../types'
import { claimForm, get, makeBackend, NOW, pdf, post, requestCode, sizedFile, submit, TODAY } from '../test/demoHelpers'
import { createDemoBackend, STORAGE_KEY } from './backend'
import { addDays, addMonths, addYears, insurerDate, isRealDate } from './dates'
import { getFraudRules, parseRules } from './rules'
import { calculateScore, createScoringService, isHighRisk, type FraudAssessmentInput } from './scoring'

type Errors = { errors: Record<string, string[]> }

async function claims(backend: ReturnType<typeof makeBackend>['backend'], query = '') {
  return (await get(backend, `/api/claims${query}`)).body as ClaimSummary[]
}

async function detail(backend: ReturnType<typeof makeBackend>['backend'], id: number) {
  return (await get(backend, `/api/claims/${id}`)).body as ClaimDetail
}

describe('fraud rules file', () => {
  it('derives the thresholds from the same Config/fraud-rules.json the API loads', () => {
    const rules = getFraudRules()
    expect(rules.rules.map((rule) => [rule.ruleId, rule.weight])).toEqual([
      ['FD001', 0.9], ['FD002', 0.7], ['FD003', 0.4], ['FD004', 0.6], ['FD005', 0.65], ['FD006', 0.95], ['FD007', 0.88], ['FD008', 0.7],
    ])
    expect(rules.thresholds).toEqual({
      duplicateWindowDays: 15,
      recentPolicyDays: 30,
      theftClaimTypeToken: 'vehicle_theft',
      oddHoursStart: '00:00',
      oddHoursEnd: '04:00',
      frequentClaimsOver: 3,
      frequentClaimsWindowMonths: 12,
      delayedFilingDays: 60,
      amountRatioOver: 0.9,
      newPolicyUnderDays: 90,
    })
    expect(rules.nameFor('FD005')).toBe('Delayed Claim Filing')
    expect(rules.nameFor('FD999')).toBe('FD999')
    expect(() => rules.get('FD999')).toThrow('not configured')
  })

  it('rejects an unusable file instead of scoring with defaults', () => {
    const rule = (ruleId: string, conditions: unknown = {}, weight = 0.5) => ({ ruleId, ruleName: ruleId, description: '', conditions, severity: 'low', weight, action: 'x' })
    expect(() => parseRules({ fraudDetectionRules: [] })).toThrow('must contain a fraudDetectionRules array')
    expect(() => parseRules(null)).toThrow('must contain')
    expect(() => parseRules({ fraudDetectionRules: [rule('FD001')] })).toThrow('missing: FD002')
    expect(() => parseRules({ fraudDetectionRules: [rule('FD001'), rule('fd001')] })).toThrow('more than once')
    expect(() => parseRules({ fraudDetectionRules: [rule('FD001', {}, 2)] })).toThrow('between 0 and 1')
    expect(() => parseRules({ fraudDetectionRules: [{ ...rule('FD001'), action: '' }] })).toThrow('needs a ruleId')
    expect(() => parseRules({ fraudDetectionRules: [{ ...rule('FD001'), severity: 'x'.repeat(21) }] })).toThrow('column limits')
    const file = JSON.parse(JSON.stringify({ fraudDetectionRules: getFraudRules().rules })) as { fraudDetectionRules: ReturnType<typeof rule>[] }
    const withCondition = (id: string, conditions: unknown) =>
      ({ fraudDetectionRules: file.fraudDetectionRules.map((item) => (item.ruleId === id ? { ...item, conditions } : item)) })
    expect(() => parseRules(withCondition('FD004', { other: 1 }))).toThrow('claimsInLast<N>Months')
    expect(() => parseRules(withCondition('FD003', { incidentTime: { between: ['04:00', '00:00'] } }))).toThrow('must end after')
    expect(() => parseRules(withCondition('FD003', { incidentTime: { between: ['0', '4'] } }))).toThrow('HH:mm')
    expect(() => parseRules(withCondition('FD003', { incidentTime: { between: ['00:00'] } }))).toThrow('array of two')
    expect(() => parseRules(withCondition('FD001', { dateOfIncident: 'soon' }))).toThrow('does not match')
    expect(() => parseRules(withCondition('FD007', { claimAmountToSumInsuredRatio: { greater_than: 0.9 } }))).toThrow('policyAgeInDays')
    expect(() => parseRules(withCondition('FD002', { policyStartDate: 'within_30_days_of_claim', claimType: 3 }))).toThrow('must be a string')
    expect(() => parseRules(withCondition('FD004', { claimsInLast12Months: { greater_than: 1.5 } }))).toThrow('whole number')
    expect(() => parseRules(withCondition('FD007', { claimAmountToSumInsuredRatio: { greater_than: 'x' }, policyAgeInDays: { less_than: 90 } }))).toThrow('not a number')
  })
})

describe('calendar helpers', () => {
  it('uses the Asia/Kolkata date', () => {
    expect(insurerDate(Date.UTC(2026, 11, 2, 18, 29))).toBe('2026-12-02')
    expect(insurerDate(Date.UTC(2026, 11, 2, 18, 30))).toBe('2026-12-03')
    expect(insurerDate(Date.UTC(2026, 11, 2, 0, 0))).toBe('2026-12-02')
  })

  it('adds days, years and months the way .NET does', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addYears('2028-02-29', 1)).toBe('2029-02-28')
    expect(new Date(addMonths(Date.UTC(2026, 2, 31, 10), -1)).toISOString()).toBe('2026-02-28T10:00:00.000Z')
    expect(new Date(addMonths(Date.UTC(2026, 0, 15), -12)).toISOString()).toBe('2025-01-15T00:00:00.000Z')
    expect(isRealDate('2026-02-30')).toBe(false)
    expect(isRealDate('2026-2-3')).toBe(false)
    expect(isRealDate('2026-02-28')).toBe(true)
  })
})

describe('scoring', () => {
  const scoring = createScoringService()
  const clear: FraudAssessmentInput = {
    duplicateMatch: false,
    policyAgeDaysAtSubmission: 200,
    isVehicleTheft: false,
    incidentTime: null,
    claimsInLast12MonthsIncludingCurrent: 1,
    daysSinceIncident: 1,
    lateJustificationAccepted: false,
    policeReportFiled: false,
    policeReportVerified: false,
    requestedAmount: 10,
    sumInsured: 100,
    claimantMismatch: false,
    authorizationDocumentPresent: false,
  }
  const fired = (overrides: Partial<FraudAssessmentInput>) => scoring.assess({ ...clear, ...overrides }).matches.map((match) => match.ruleId)

  it('scores min(100, round(sum of weights x 100)) and alerts strictly above 75', () => {
    expect(calculateScore([])).toBe(0)
    expect(calculateScore([0.4])).toBe(40)
    expect(calculateScore([0.7, 0.4])).toBe(100)
    expect(calculateScore([0.1, 0.2, 0.3])).toBe(60)
    expect(calculateScore([0.755])).toBe(76)
    expect(calculateScore([0.75])).toBe(75)
    expect(calculateScore([0.76])).toBe(76)
    expect(isHighRisk(75)).toBe(false)
    expect(isHighRisk(76)).toBe(true)
    expect(scoring.assess({ ...clear, incidentTime: '02:00' }).isHighRisk).toBe(false)
    expect(scoring.assess({ ...clear, policeReportFiled: true }).isHighRisk).toBe(true)
  })

  it('FD003 covers 00:00 up to but excluding 04:00', () => {
    expect(fired({ incidentTime: '00:00' })).toEqual(['FD003'])
    expect(fired({ incidentTime: '03:59' })).toEqual(['FD003'])
    expect(fired({ incidentTime: '04:00' })).toEqual([])
    expect(fired({ incidentTime: '23:59' })).toEqual([])
    expect(fired({ incidentTime: null })).toEqual([])
    expect(scoring.assess({ ...clear, incidentTime: '02:15' }).matches[0].reason).toBe('The incident occurred at 02:15 local time, within the 00:00 to 04:00 window.')
  })

  it('FD005 needs more than 60 days and no accepted justification', () => {
    expect(fired({ daysSinceIncident: 60 })).toEqual([])
    expect(fired({ daysSinceIncident: 61 })).toEqual(['FD005'])
    expect(fired({ daysSinceIncident: 61, lateJustificationAccepted: true })).toEqual([])
  })

  it('FD007 needs a ratio above 0.9 on a policy under 90 days old', () => {
    expect(fired({ requestedAmount: 90, policyAgeDaysAtSubmission: 10 })).toEqual([])
    expect(fired({ requestedAmount: 91, policyAgeDaysAtSubmission: 10 })).toEqual(['FD007'])
    expect(fired({ requestedAmount: 150, policyAgeDaysAtSubmission: 10 })).toEqual(['FD007'])
    expect(fired({ requestedAmount: 91, policyAgeDaysAtSubmission: 89 })).toEqual(['FD007'])
    expect(fired({ requestedAmount: 91, policyAgeDaysAtSubmission: 90 })).toEqual([])
    expect(fired({ requestedAmount: 91, policyAgeDaysAtSubmission: -1 })).toEqual([])
    expect(fired({ requestedAmount: 91, sumInsured: 0, policyAgeDaysAtSubmission: 10 })).toEqual([])
    expect(scoring.assess({ ...clear, requestedAmount: 95, policyAgeDaysAtSubmission: 25 }).matches[0].reason).toBe(
      'The requested amount is 95% of the sum insured and the policy is under 90 days old.',
    )
  })

  it('FD002, FD004, FD006 and FD008 follow their conditions', () => {
    expect(fired({ isVehicleTheft: true, policyAgeDaysAtSubmission: 30 })).toEqual(['FD002'])
    expect(fired({ isVehicleTheft: true, policyAgeDaysAtSubmission: 31 })).toEqual([])
    expect(fired({ isVehicleTheft: true, policyAgeDaysAtSubmission: -1 })).toEqual([])
    expect(fired({ isVehicleTheft: false, policyAgeDaysAtSubmission: 5 })).toEqual([])
    expect(fired({ claimsInLast12MonthsIncludingCurrent: 3 })).toEqual([])
    expect(fired({ claimsInLast12MonthsIncludingCurrent: 4 })).toEqual(['FD004'])
    expect(fired({ policeReportFiled: true, policeReportVerified: false })).toEqual(['FD006'])
    expect(fired({ policeReportFiled: true, policeReportVerified: true })).toEqual([])
    expect(fired({ claimantMismatch: true })).toEqual(['FD008'])
    expect(fired({ claimantMismatch: true, authorizationDocumentPresent: true })).toEqual([])
    expect(fired({ duplicateMatch: true })).toEqual(['FD001'])
    expect(scoring.isTheftClaimType('Vehicle Theft')).toBe(true)
    expect(scoring.isTheftClaimType('Accident / Collision')).toBe(false)
  })
})

describe('seeded data', () => {
  it('has the 11 policies, 3 investigators and 12 claims of the .NET seeder', async () => {
    const { backend } = makeBackend()
    const policies = (await get(backend, '/api/policies')).body as Policy[]
    expect(policies).toHaveLength(11)
    expect(policies.map((policy) => policy.policyNumber)).toContain('AU1234567896')
    expect(policies.find((policy) => policy.policyNumber === 'HL1234567890')?.allowedClaimTypes).toEqual(['Medical / Injury'])
    expect(policies.find((policy) => policy.policyNumber === 'AU1234567890')).toMatchObject({
      policyholderName: 'Aarav Sharma',
      startDate: addDays(TODAY, -10),
      endDate: addYears(TODAY, 1),
      sumInsured: 800000,
    })
    const investigators = (await get(backend, '/api/investigators')).body as Investigator[]
    expect(investigators.map((item) => [item.fullName, item.username])).toEqual([
      ['Anika Verma', 'anika.verma'],
      ['Rahul Menon', 'rahul.menon'],
      ["Sofia D'Souza", 'sofia.dsouza'],
    ])
    expect(await claims(backend)).toHaveLength(12)
  })

  it('reproduces the README score table', async () => {
    const { backend } = makeBackend()
    const rows = await claims(backend)
    const live = rows.filter((row) => row.status !== 'Resolved')
    const byPolicy = (policy: string, claimType?: string) => live.find((row) => row.policyNumber === policy && (!claimType || row.claimType === claimType))!
    const expectRow = (row: ClaimSummary, score: number, rules: string[]) => {
      expect([row.fraudScore, row.flags.map((flag) => flag.ruleId)]).toEqual([score, rules])
    }
    expectRow(byPolicy('AU1234567890'), 70, ['FD002'])
    expectRow(byPolicy('HM1234567891'), 65, ['FD005'])
    expectRow(byPolicy('AU1234567892'), 95, ['FD006'])
    expectRow(byPolicy('AU1234567891'), 88, ['FD007'])
    expectRow(byPolicy('AU1234567895'), 40, ['FD003'])
    expectRow(byPolicy('HM1234567890'), 100, ['FD003', 'FD004'])
    expectRow(byPolicy('HL1234567890'), 70, ['FD008'])
    expectRow(byPolicy('AU1234567893'), 90, ['FD001'])
    expectRow(byPolicy('HM1234567892'), 0, [])
    expect(rows.filter((row) => row.status === 'Resolved').map((row) => row.resolutionOutcome).sort()).toEqual(['Approved', 'Approved', 'Rejected'])
    expect(rows.map((row) => row.fraudScore)).toEqual([100, 95, 90, 88, 70, 70, 65, 40, 0, 0, 0, 0])
  })

  it('uses the same reference format, flag details and alert statuses as the API', async () => {
    const { backend } = makeBackend()
    const rows = await claims(backend)
    expect(rows.map((row) => row.reference).sort()[0]).toBe('CLM-2026-000001')
    expect(rows.every((row) => /^CLM-2026-\d{6}$/.test(row.reference))).toBe(true)
    const invalid = rows.find((row) => row.policyNumber === 'AU1234567892')!
    expect(invalid.flags[0]).toMatchObject({ ruleName: 'Invalid Police Report', severity: 'high', action: 'flag_for_fraud', weight: 0.95 })
    expect(invalid.alertStatus).toBe('Seeded demo: alert not sent')
    expect(rows.find((row) => row.policyNumber === 'AU1234567895')!.alertStatus).toBe('Not required')
    const duplicate = await detail(backend, rows.find((row) => row.policyNumber === 'AU1234567893')!.id)
    expect(duplicate.duplicateAttempts).toHaveLength(1)
    const parent = rows.find((row) => row.policyNumber === 'HM1234567892')!
    expect((await detail(backend, parent.id)).documents[0]).toMatchObject({ purpose: 'Authorization', originalFileName: 'parent-authorization-demo.pdf', contentType: 'application/pdf' })
    expect((await detail(backend, parent.id)).documents[0].sizeBytes).toBeGreaterThan(200)
    const history = (await detail(backend, invalid.id)).history!
    expect(history.map((entry) => entry.action)).toEqual(['Claim submitted', 'Investigator assigned'])
    expect(history[1].notes).toBe('Assigned to Anika Verma.')
  })

  it('reports dashboard metrics', async () => {
    const { backend } = makeBackend()
    const dashboard = (await get(backend, '/api/dashboard')).body as Dashboard
    expect(dashboard).toMatchObject({ totalClaims: 12, highRiskClaims: 4, openInvestigations: 9, averageScore: 51.5 })
    expect(dashboard.recentClaims).toHaveLength(8)
    expect(dashboard.recentClaims[0].submittedAt >= dashboard.recentClaims[1].submittedAt).toBe(true)
  })

  it('filters by search, high risk and status', async () => {
    const { backend } = makeBackend()
    expect(await claims(backend, '?highRiskOnly=true')).toHaveLength(4)
    expect(await claims(backend, '?search=tara')).toHaveLength(1)
    expect(await claims(backend, '?search=AU1234567893')).toHaveLength(1)
    expect(await claims(backend, '?search=anita')).toHaveLength(1)
    expect(await claims(backend, '?search=CLM-2026-000001')).toHaveLength(1)
    expect(await claims(backend, '?status=Resolved')).toHaveLength(3)
    expect(await claims(backend, '?search=nobody')).toHaveLength(0)
  })

  it('keeps dates relative to Asia/Kolkata today', async () => {
    const late = Date.UTC(2026, 11, 2, 19, 0) // 00:30 on 3 December in Kolkata
    const { backend } = makeBackend()
    const harness = makeBackend()
    harness.setNow(late)
    const reseeded = harness.backend
    await post(reseeded, '/api/demo/reset')
    const policies = (await get(reseeded, '/api/policies')).body as Policy[]
    expect(policies.find((policy) => policy.policyNumber === 'AU1234567890')!.startDate).toBe('2026-11-23')
    expect(addDays(TODAY, -10)).toBe('2026-11-22')
    expect(backend).toBeDefined()
  })
})

describe('OTP', () => {
  it('delivers a six digit code to the demo inbox', async () => {
    const { backend } = makeBackend()
    const response = await post(backend, '/api/otp/send', { email: 'isha.claimant@example.com' })
    expect(response).toEqual({ status: 200, body: { message: 'A verification code was sent to the supplied email address.' } })
    const [message] = backend.inbox()
    expect(message).toMatchObject({ kind: 'otp', to: 'isha.claimant@example.com', subject: 'Your claim submission code', read: false })
    expect(message.body).toBe('Your one-time code is 123456. It expires in 10 minutes.')
    expect(backend.unreadCount()).toBe(1)
  })

  it('rejects an invalid or disposable email with the brief message', async () => {
    const { backend } = makeBackend()
    for (const email of ['nope', 'a@b', 'x@mailinator.com', '']) {
      const response = await post(backend, '/api/otp/send', { email })
      expect(response.status).toBe(400)
      expect((response.body as Errors).errors.Email).toEqual(['Enter a valid email address.'])
    }
    expect(backend.inbox()).toHaveLength(0)
  })

  it('allows five requests per minute, then answers 429', async () => {
    const { backend, advance } = makeBackend()
    for (let index = 0; index < 5; index += 1) expect((await post(backend, '/api/otp/send', { email: 'a@example.com' })).status).toBe(200)
    const limited = await post(backend, '/api/otp/send', { email: 'a@example.com' })
    expect(limited).toEqual({ status: 429, body: { message: 'Too many verification codes were requested. Wait a minute and try again.' } })
    advance(60_000)
    expect((await post(backend, '/api/otp/send', { email: 'a@example.com' })).status).toBe(200)
  })

  it('rejects a wrong code, locks after five wrong tries and recovers with a new code', async () => {
    const { backend } = makeBackend()
    await requestCode(backend)
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const response = await submit(backend, { OtpCode: '000000' }, { otp: false })
      expect((response.body as Errors).errors.OtpCode).toEqual(['Enter the current one-time code sent to the claimant email.'])
    }
    const fifth = await submit(backend, { OtpCode: '000000' }, { otp: false })
    expect((fifth.body as Errors).errors.OtpCode).toEqual(['Too many incorrect attempts. Request a new code.'])
    const correctButLocked = await submit(backend, { OtpCode: '123456' }, { otp: false })
    expect((correctButLocked.body as Errors).errors.OtpCode).toEqual(['Too many incorrect attempts. Request a new code.'])
    expect((await submit(backend)).status).toBe(201)
  })

  it('expires after ten minutes and is single use', async () => {
    const { backend, advance } = makeBackend()
    await requestCode(backend)
    advance(10 * 60_000)
    const expired = await submit(backend, { OtpCode: '123456' }, { otp: false })
    expect((expired.body as Errors).errors.OtpCode).toHaveLength(1)

    const code = await requestCode(backend)
    advance(9 * 60_000)
    expect((await submit(backend, { OtpCode: code }, { otp: false })).status).toBe(201)
    const reused = await submit(backend, { OtpCode: code, IncidentDate: addDays(TODAY, -40) }, { otp: false })
    expect(reused.status).toBe(400)
    expect((reused.body as Errors).errors.OtpCode).toHaveLength(1)
  })

  it('does not burn the code when the submission is a 409 duplicate', async () => {
    const { backend } = makeBackend()
    const code = await requestCode(backend)
    const duplicate = await submit(backend, { OtpCode: code, IncidentDate: addDays(TODAY, -4), IncidentTime: '02:15' }, { otp: false })
    expect(duplicate.status).toBe(409)
    expect((await submit(backend, { OtpCode: code }, { otp: false })).status).toBe(201)
  })

  it('matches the email case-insensitively and ignores surrounding spaces', async () => {
    const { backend } = makeBackend()
    const code = await requestCode(backend, 'Isha.Claimant@Example.com')
    const response = await submit(backend, { OtpCode: ` ${code} `, ClaimantEmail: 'isha.claimant@example.com' }, { otp: false })
    expect(response.status).toBe(201)
  })
})

describe('claim submission', () => {
  it('creates a claim with a reference, receipt email, documents and status history', async () => {
    const { backend } = makeBackend()
    const response = await submit(backend, { OtherDocuments: [pdf('photo-1.pdf'), pdf('photo-2.pdf')] })
    expect(response).toEqual({ status: 201, body: { id: 13, reference: 'CLM-2026-000013', receiptEmailSent: true, receiptEmailStatus: 'Sent' } })
    const saved = await detail(backend, 13)
    expect(saved.summary).toMatchObject({ fraudScore: 0, status: 'Submitted', investigatorName: 'Anika Verma', alertStatus: 'Not required', claimantName: 'Isha Das' })
    expect(saved.documents.map((document) => [document.purpose, document.originalFileName, document.sizeBytes])).toEqual([
      ['DriverLicense', 'licence.pdf', 4],
      ['VehicleRegistration', 'registration.pdf', 4],
      ['Other', 'photo-1.pdf', 4],
      ['Other', 'photo-2.pdf', 4],
    ])
    expect(saved.history).toHaveLength(1)
    expect(saved.history![0]).toMatchObject({ action: 'Claim submitted', actor: 'Claimant', toStatus: 'Submitted', notes: 'Fraud score 0; 0 rule(s) fired. Assigned to Anika Verma.' })
    const receipt = backend.inbox().find((email) => email.kind === 'receipt')!
    expect(receipt).toMatchObject({ to: 'isha.claimant@example.com', subject: 'Claim received: CLM-2026-000013' })
    expect(receipt.body).toContain('Your reference is CLM-2026-000013.')
    expect(backend.inbox().some((email) => email.kind === 'alert')).toBe(false)
  })

  it('walkthrough step 4: FD003 plus FD006 scores 100 and sends the alert email', async () => {
    const { backend } = makeBackend()
    const response = await submit(backend, {
      IncidentDate: addDays(TODAY, -30),
      IncidentTime: '02:30',
      PoliceReportFiled: 'true',
      PoliceReportNumber: 'BAD12345',
      PoliceStationName: 'Unknown Station',
      PoliceReportDocument: pdf('police.pdf'),
    })
    expect(response.status).toBe(201)
    const saved = await detail(backend, 13)
    expect(saved.summary.fraudScore).toBe(100)
    expect(saved.summary.status).toBe('QueuedForInvestigation')
    expect(saved.summary.flags.map((flag) => flag.ruleId)).toEqual(['FD003', 'FD006'])
    expect(saved.summary.alertStatus).toBe('Sent to demo inbox')
    const alert = backend.inbox().find((email) => email.kind === 'alert')!
    expect(alert).toMatchObject({ to: 'investigator.demo@example.test', toName: 'Anika Verma', subject: 'High-risk claim CLM-2026-000013 (score 100)' })
    expect(alert.body).toContain('Claim CLM-2026-000013 received a fraud score of 100 and needs review.')
    expect(alert.body).toContain('  Policy:         AU1234567895 (Auto)')
    expect(alert.body).toContain('  Claim amount:   50,000.00')
    expect(alert.body).toContain('Triggered rules (2)')
    expect(alert.body).toContain('  - FD003 Unusual Claim Time (weight 0.4): The incident occurred at 02:30 local time, within the 00:00 to 04:00 window.')
    expect(alert.body).toContain('      Severity: low')
    expect(alert.body).toContain('      Action:   flag_for_review')
    expect(alert.body).toContain('  - FD006 Invalid Police Report (weight 0.95): The supplied police report number and station could not be verified.')
    expect(alert.body).toContain('      Action:   flag_for_fraud')
    expect(alert.body).toContain('Investigator: Anika Verma')
    expect(alert.body).toContain('Review queue: http://demo.test/')
    expect(alert.body).toMatch(/Analysis completed: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{7}\+00:00/)
    expect(alert.body).toMatch(/Submitted at:   \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z/)
  })

  it('a verified police report does not fire FD006, and FD003 alone scores 40 without an alert', async () => {
    const { backend } = makeBackend()
    await submit(backend, {
      IncidentTime: '02:30',
      PoliceReportFiled: 'true',
      PoliceReportNumber: 'mh20260001',
      PoliceStationName: 'central police station',
      PoliceReportDocument: pdf('police.pdf'),
    })
    const saved = await detail(backend, 13)
    expect(saved.summary.flags.map((flag) => flag.ruleId)).toEqual(['FD003'])
    expect(saved.summary.fraudScore).toBe(40)
    expect(backend.inbox().some((email) => email.kind === 'alert')).toBe(false)
  })

  it('FD001 fires when the other claim is 15 days away and not when it is 16', async () => {
    // The seeded Accident claim on this policy has its incident 4 days ago.
    const near = makeBackend().backend
    await submit(near, { IncidentDate: addDays(TODAY, -4 - 15) })
    const flagged = (await detail(near, 13)).summary
    expect(flagged.flags.map((flag) => flag.ruleId)).toEqual(['FD001'])
    expect(flagged.fraudScore).toBe(90)
    expect(flagged.flags[0].reason).toContain('within 15 days')

    const far = makeBackend().backend
    await submit(far, { IncidentDate: addDays(TODAY, -4 - 16) })
    expect((await detail(far, 13)).summary.flags).toEqual([])

    // A different claim type 15 days away is not a duplicate.
    const otherType = makeBackend().backend
    await submit(otherType, { IncidentDate: addDays(TODAY, -4 - 15), ClaimType: 'Vehicle Theft', NatureOfClaim: 'Theft' })
    expect((await detail(otherType, 13)).summary.flags).toEqual([])
  })

  it('counts a fourth claim in twelve months for FD004', async () => {
    const { backend } = makeBackend()
    // Dev Patel already has three claims on record; HM1234567890 is his home policy and the seed holds a fourth.
    await submit(backend, {
      PolicyNumber: 'HM1234567890',
      PolicyType: 'Home',
      ClaimType: 'Theft',
      NatureOfClaim: 'Theft',
      ClaimantEmail: 'dev.claimant@example.com',
      ClaimantPhone: '9876543215',
      DriverLicenseNumber: null,
      VehicleRegistration: null,
      DriverLicenseDocument: null,
      VehicleRegistrationDocument: null,
    })
    const saved = await detail(backend, 13)
    expect(saved.summary.flags.map((flag) => flag.ruleId)).toEqual(['FD004'])
    expect(saved.summary.flags[0].reason).toBe('The policyholder has 5 claims in the last 12 months.')
    expect(saved.summary.fraudScore).toBe(60)
  })

  it('FD008 fires for a different claimant without authorization and not with it', async () => {
    const { backend } = makeBackend()
    const other = { ClaimantIsPolicyholder: 'false', ClaimantName: 'Meera Joshi', ClaimantRelationship: 'Spouse', ClaimantPhone: '9876500022' }
    await submit(backend, other)
    expect((await detail(backend, 13)).summary.flags.map((flag) => flag.ruleId)).toEqual(['FD008'])
    expect((await detail(backend, 13)).summary.fraudScore).toBe(70)
    await submit(backend, { ...other, IncidentDate: addDays(TODAY, -45), AuthorizationDocument: pdf('authorization.pdf') })
    const second = await detail(backend, 14)
    expect(second.summary.flags).toEqual([])
    expect(second.documents.map((document) => document.purpose)).toContain('Authorization')
  })

  it('does not treat a policyholder who typed another phone or email as a mismatch', async () => {
    const { backend } = makeBackend()
    await submit(backend, { ClaimantPhone: '9123456780' })
    expect((await detail(backend, 13)).summary.flags).toEqual([])
  })

  it('FD005 fires after 60 days and an investigator can clear it by accepting the justification', async () => {
    const { backend } = makeBackend()
    await submit(backend, { IncidentDate: addDays(TODAY, -61), LateFilingReason: 'The claimant was hospitalised.' })
    const saved = await detail(backend, 13)
    expect(saved.summary.flags.map((flag) => flag.ruleId)).toEqual(['FD005'])
    expect(saved.summary.fraudScore).toBe(65)
    expect(saved.lateFilingReason).toBe('The claimant was hospitalised.')
    expect((await post(backend, '/api/claims/13/justification-review', { accepted: true, notes: '  ' })).status).toBe(400)
    const reviewed = await post(backend, '/api/claims/13/justification-review', { accepted: true, notes: 'Hospital letter seen.' })
    expect(reviewed).toEqual({ status: 200, body: { id: 13, fraudScore: 0, lateJustificationAccepted: true } })
    const after = await detail(backend, 13)
    expect(after.summary.flags[0].isCleared).toBe(true)
    expect(after.lateJustificationAccepted).toBe(true)
    expect(after.history!.at(-1)).toMatchObject({ action: 'Late-filing justification accepted', actor: 'Anika Verma', notes: 'Hospital letter seen.' })
    const notAccepted = await post(backend, '/api/claims/13/justification-review', { accepted: false, notes: 'Second look.' })
    expect(notAccepted.status).toBe(200)
    expect((await detail(backend, 13)).history!.at(-1)!.action).toBe('Late-filing justification not accepted')
  })

  it('answers 409 when there is no justification to accept', async () => {
    const { backend } = makeBackend()
    const late = (await claims(backend)).find((row) => row.policyNumber === 'HM1234567891')!
    const response = await post(backend, `/api/claims/${late.id}/justification-review`, { accepted: true, notes: 'ok' })
    expect(response).toEqual({ status: 409, body: { message: 'The claimant did not provide a late-filing justification.' } })
  })

  it('answers 409 for a second claim on the same incident and records the attempt', async () => {
    const { backend } = makeBackend()
    const before = await claims(backend)
    const oddHour = before.find((row) => row.policyNumber === 'AU1234567895')!
    expect(oddHour.fraudScore).toBe(40)
    const response = await submit(backend, { IncidentDate: addDays(TODAY, -4), IncidentTime: '02:15' })
    expect(response).toEqual({ status: 409, body: { message: 'A matching active claim already exists. This second submission was not created.' } })
    expect(await claims(backend)).toHaveLength(12)
    const saved = await detail(backend, oddHour.id)
    expect(saved.duplicateAttempts).toHaveLength(1)
    expect(saved.duplicateAttempts[0]).toMatchObject({ attemptedClaimType: 'Accident / Collision', matchedFd001: true })
    // FD001 is added to the existing claim: 0.4 + 0.9 = 130, capped at 100, which raises the alert.
    expect(saved.summary.flags.map((flag) => flag.ruleId)).toEqual(['FD001', 'FD003'])
    expect(saved.summary.fraudScore).toBe(100)
    expect(saved.summary.status).toBe('QueuedForInvestigation')
    expect(saved.summary.investigatorName).toBe('Anika Verma')
    expect(saved.history!.map((entry) => entry.action)).toEqual(['Claim submitted', 'Investigator assigned', 'Duplicate submission flagged'])
    expect(saved.history!.at(-1)!.notes).toBe('A second Accident / Collision submission for the same incident was rejected; FD001 added, score now 100.')
    expect(backend.inbox().filter((email) => email.kind === 'alert')).toHaveLength(1)

    // A third attempt is logged but does not add a second FD001 flag.
    const again = await submit(backend, { IncidentDate: addDays(TODAY, -4), IncidentTime: '02:15' })
    expect(again.status).toBe(409)
    const final = await detail(backend, oddHour.id)
    expect(final.duplicateAttempts).toHaveLength(2)
    expect(final.summary.flags).toHaveLength(2)
  })

  it('logs a duplicate of another claim type without adding FD001', async () => {
    const { backend } = makeBackend()
    const oddHour = (await claims(backend)).find((row) => row.policyNumber === 'AU1234567895')!
    const response = await submit(backend, { IncidentDate: addDays(TODAY, -4), IncidentTime: '02:15', ClaimType: 'Vehicle Theft' })
    expect(response.status).toBe(409)
    const saved = await detail(backend, oddHour.id)
    expect(saved.duplicateAttempts[0].matchedFd001).toBe(false)
    expect(saved.summary.flags.map((flag) => flag.ruleId)).toEqual(['FD003'])
    expect(saved.summary.fraudScore).toBe(40)
  })

  it('allows a new claim for the same incident once the first one is resolved', async () => {
    const { backend } = makeBackend()
    const oddHour = (await claims(backend)).find((row) => row.policyNumber === 'AU1234567895')!
    await post(backend, `/api/claims/${oddHour.id}/resolve`, { outcome: 'Rejected', notes: 'Not covered.' })
    expect((await submit(backend, { IncidentDate: addDays(TODAY, -4), IncidentTime: '02:15' })).status).toBe(201)
  })

  it('sends an alert and links it to the claim for a score above 75', async () => {
    const { backend } = makeBackend()
    const response = await submit(backend, { PolicyNumber: 'AU1234567891', RequestedAmount: '480000', IncidentDate: addDays(TODAY, -20), ClaimantEmail: 'rohan.claimant@example.com', ClaimantPhone: '9876543211' })
    expect(response.status).toBe(201)
    const saved = await detail(backend, 13)
    expect(saved.summary.flags.map((flag) => flag.ruleId)).toEqual(['FD007'])
    expect(saved.summary.fraudScore).toBe(88)
    expect(backend.inbox().find((email) => email.kind === 'alert')!.subject).toBe('High-risk claim CLM-2026-000013 (score 88)')
  })

  it('rejects an upload over 30 MB in total', async () => {
    const { backend } = makeBackend()
    const make = (name: string) => sizedFile(name, 10 * 1024 * 1024)
    const code = await requestCode(backend)
    const response = await backend.request('/api/claims', {
      method: 'POST',
      body: claimForm({ OtpCode: code, DriverLicenseDocument: make('a.pdf'), VehicleRegistrationDocument: make('b.pdf'), AuthorizationDocument: make('c.pdf'), OtherDocuments: [sizedFile('d.pdf', 1000)] }),
    })
    expect(response.status).toBe(413)
  })
})

describe('server validation', () => {
  const errorsOf = async (overrides: Parameters<typeof claimForm>[0]) => {
    const { backend } = makeBackend()
    const response = await submit(backend, overrides, { otp: false })
    expect(response.status).toBe(400)
    return (response.body as Errors).errors
  }

  it('answers an inactive policy with the brief message', async () => {
    const errors = await errorsOf({ PolicyNumber: 'AU1234567896', IncidentDate: addDays(TODAY, -100) })
    expect(errors.PolicyNumber).toEqual(['Invalid or inactive policy number.'])
  })

  it('answers an unknown or malformed policy number with only that message', async () => {
    expect(await errorsOf({ PolicyNumber: 'ZZ9999999999' })).toEqual({ PolicyNumber: ['Invalid or inactive policy number.'] })
    expect(await errorsOf({ PolicyNumber: 'AU12' })).toEqual({ PolicyNumber: ['Invalid or inactive policy number.'] })
  })

  it('checks policy type, claim type and nature against the policy', async () => {
    const errors = await errorsOf({ PolicyType: 'Home', ClaimType: 'Medical / Injury', NatureOfClaim: 'Medical' })
    expect(errors.PolicyType).toEqual(['Policy type mismatch with selected policy.'])
    expect(errors.ClaimType).toEqual(['Selected claim type is not applicable for this policy.'])
    expect(errors.NatureOfClaim).toEqual(['Nature of claim is not allowed for the selected policy type.'])
  })

  it('checks the incident date, time, location and description', async () => {
    const message = 'Incident date must be within the policy period and not in the future.'
    expect((await errorsOf({ IncidentDate: TODAY })).IncidentDate).toEqual([message])
    expect((await errorsOf({ IncidentDate: addDays(TODAY, 3) })).IncidentDate).toEqual([message])
    expect((await errorsOf({ IncidentDate: addDays(TODAY, -161) })).IncidentDate).toEqual([message])
    expect((await errorsOf({ IncidentDate: '2026-02-30' })).IncidentDate).toEqual([message])
    expect((await errorsOf({ IncidentDate: '' })).IncidentDate).toEqual([message])
    expect((await errorsOf({ IncidentTime: '25:00' })).IncidentTime).toEqual(['Invalid time format. Use HH:mm.'])
    expect((await errorsOf({ IncidentLocation: '12' })).IncidentLocation).toEqual(['Enter a valid location.'])
    expect((await errorsOf({ IncidentLocation: 'A1' })).IncidentLocation).toEqual(['Enter a valid location.'])
    const description = 'Please provide a valid, detailed description of the incident.'
    expect((await errorsOf({ IncidentDescription: 'too short' })).IncidentDescription).toEqual([description])
    expect((await errorsOf({ IncidentDescription: 'THE CAR WAS HIT FROM BEHIND' })).IncidentDescription).toEqual([description])
    expect((await errorsOf({ IncidentDescription: 'aaaaaaaa aaaaaaaa aaaaaaaa' })).IncidentDescription).toEqual([description])
  })

  it('requires third party, police report and injury details', async () => {
    const errors = await errorsOf({ ThirdPartyInvolved: 'true', InjuryOrDeathInvolved: 'true', InjuredPersonAge: '130' })
    expect(errors.ThirdPartyName).toEqual(['Please enter third party details.'])
    expect(errors.ThirdPartyContact).toEqual(['Please enter third party details.'])
    expect(errors.PoliceReportFiled).toEqual(['A police report is required when a third party is involved.'])
    expect(errors.InjuredPersonName).toEqual(['Injury details are required.'])
    expect(errors.InjuryType).toEqual(['Injury details are required.'])
    expect(errors.InjuredPersonAge).toEqual(['Enter a valid age from 0 to 120.'])
    expect(errors.MedicalEvidenceDocument).toEqual(['Upload the required document.'])
    const police = await errorsOf({ PoliceReportFiled: 'true' })
    expect(police.PoliceReportNumber).toEqual(["Police report details are mandatory if you selected 'Yes'."])
    expect(police.PoliceStationName).toEqual(["Police report details are mandatory if you selected 'Yes'."])
    expect(police.PoliceReportDocument).toEqual(['Upload the required document.'])
    const bad = await errorsOf({ PoliceReportFiled: 'true', PoliceReportNumber: 'ab', PoliceStationName: 'Stn 9', PoliceReportDocument: pdf() })
    expect(bad.PoliceReportNumber).toEqual(['Invalid police report number.'])
    expect(bad.PoliceStationName).toEqual(['Invalid police station name.'])
  })

  it('requires licence, registration and their documents for an auto policy', async () => {
    const errors = await errorsOf({ DriverLicenseNumber: '', VehicleRegistration: null, DriverLicenseDocument: null, VehicleRegistrationDocument: null })
    expect(errors.DriverLicenseNumber).toEqual(['Driver license details are required for an auto claim.'])
    expect(errors.VehicleRegistration).toEqual(['Vehicle registration is required for an auto claim.'])
    expect(errors.DriverLicenseDocument).toEqual(['Upload the required document.'])
    expect(errors.VehicleRegistrationDocument).toEqual(['Upload the required document.'])
  })

  it('validates the claimant, contact details, amount, GPS and declarations', async () => {
    expect((await errorsOf({ ClaimantIsPolicyholder: 'false', ClaimantName: 'R2D2', ClaimantRelationship: 'Cousin' }))).toMatchObject({
      ClaimantName: ['Enter a valid name without numbers or symbols.'],
      ClaimantRelationship: ['Select a valid relationship.'],
    })
    expect((await errorsOf({ ClaimantEmail: 'a@mailinator.com' })).ClaimantEmail).toEqual(['Enter a valid email address.'])
    expect((await errorsOf({ ClaimantEmail: 'a..b@example.com' })).ClaimantEmail).toEqual(['Enter a valid email address.'])
    for (const phone of ['1234567890', '9999999999', '98765']) expect((await errorsOf({ ClaimantPhone: phone })).ClaimantPhone).toEqual(['Enter a valid mobile number.'])
    for (const amount of ['0', '-5', 'abc', '']) expect((await errorsOf({ RequestedAmount: amount })).RequestedAmount).toEqual(['Requested amount must be a positive number.'])
    expect((await errorsOf({ RequestedAmount: '99999999999999999' })).RequestedAmount).toEqual(['Requested amount is too large.'])
    expect((await errorsOf({ GpsLatitude: '18.5' })).GpsLatitude).toEqual(['Provide both GPS coordinates or leave both blank.'])
    expect((await errorsOf({ GpsLatitude: '91', GpsLongitude: '10' })).GpsLatitude).toEqual(['GPS coordinates are outside the valid range.'])
    // Same as the .NET validator: an unreadable value is also a missing coordinate.
    expect((await errorsOf({ GpsLatitude: 'north', GpsLongitude: '10' })).GpsLatitude).toEqual(['Enter a valid GPS coordinate.', 'Provide both GPS coordinates or leave both blank.'])
    const declarations = await errorsOf({ AccuracyConfirmed: 'false', DataSharingConsent: 'false' })
    expect(declarations.AccuracyConfirmed).toEqual(['You must accept the declaration to proceed.'])
    expect(declarations.DataSharingConsent).toEqual(['You must accept the declaration to proceed.'])
  })

  it('checks each uploaded document type and size', async () => {
    const wrongType = new File(['x'], 'licence.exe', { type: 'application/octet-stream' })
    const mismatch = new File(['x'], 'licence.png', { type: 'application/pdf' })
    const huge = sizedFile('registration.pdf', 10 * 1024 * 1024 + 1)
    const errors = await errorsOf({ DriverLicenseDocument: wrongType, VehicleRegistrationDocument: huge, OtherDocuments: [pdf('ok.pdf'), mismatch] })
    expect(errors.DriverLicenseDocument).toEqual(['Upload a PDF, PNG, or JPEG document.'])
    expect(errors.VehicleRegistrationDocument).toEqual(['Each document must be 10 MB or smaller.'])
    expect(errors['OtherDocuments[1]']).toEqual(['Upload a PDF, PNG, or JPEG document.'])
    expect(errors['OtherDocuments[0]']).toBeUndefined()
  })

  it('answers the OTP error last, only after the form is otherwise valid', async () => {
    const { backend } = makeBackend()
    const response = await submit(backend, {}, { otp: false })
    expect((response.body as Errors).errors).toEqual({ OtpCode: ['Enter the current one-time code sent to the claimant email.'] })
  })
})

describe('investigator actions', () => {
  it('assigns and reassigns an investigator and records it', async () => {
    const { backend } = makeBackend()
    const target = (await claims(backend)).find((row) => row.policyNumber === 'AU1234567890')!
    expect(target.investigatorName).toBeNull()
    expect(await post(backend, `/api/claims/${target.id}/assign`, { investigatorId: 2 })).toEqual({ status: 200, body: { id: target.id, fullName: 'Rahul Menon' } })
    await post(backend, `/api/claims/${target.id}/assign`, { investigatorId: 3 })
    const saved = await detail(backend, target.id)
    expect(saved.summary.investigatorName).toBe("Sofia D'Souza")
    expect(saved.history!.slice(-2).map((entry) => entry.notes)).toEqual(['Assigned to Rahul Menon.', "Reassigned from Rahul Menon to Sofia D'Souza."])
    const invalid = await post(backend, `/api/claims/${target.id}/assign`, { investigatorId: 99 })
    expect(invalid.status).toBe(400)
    expect((invalid.body as Errors).errors.InvestigatorId).toEqual(['Select an active investigator.'])
    expect((await post(backend, '/api/claims/999/assign', { investigatorId: 1 })).status).toBe(404)
  })

  it('follows the allowed status transitions and rejects the rest', async () => {
    const { backend } = makeBackend()
    const target = (await claims(backend)).find((row) => row.policyNumber === 'AU1234567890')!
    const path = `/api/claims/${target.id}/status`
    expect((await post(backend, path, { status: 'AwaitingInformation' })).body).toMatchObject({ errors: { Status: ['Transition from Submitted to Awaiting information is not allowed.'] } })
    expect((await post(backend, path, { status: 'UnderInvestigation' })).body).toEqual({ id: target.id, status: 'UnderInvestigation' })
    expect((await post(backend, path, { status: 'AwaitingInformation' })).status).toBe(200)
    expect((await post(backend, path, { status: 'UnderInvestigation' })).status).toBe(200)
    expect((await post(backend, path, { status: 'Resolved' })).status).toBe(400)
    const history = (await detail(backend, target.id)).history!
    expect(history.at(-1)).toMatchObject({ action: 'Status changed', fromStatus: 'AwaitingInformation', toStatus: 'UnderInvestigation', actor: 'Demo investigator' })
    expect((await post(backend, '/api/claims/999/status', { status: 'UnderInvestigation' })).status).toBe(404)
    const queued = (await claims(backend)).find((row) => row.status === 'QueuedForInvestigation')!
    expect((await post(backend, `/api/claims/${queued.id}/status`, { status: 'UnderInvestigation' })).status).toBe(200)
  })

  it('resolves a claim once and then answers 409 to every further action', async () => {
    const { backend } = makeBackend()
    const target = (await claims(backend)).find((row) => row.policyNumber === 'AU1234567890')!
    const path = `/api/claims/${target.id}`
    expect((await post(backend, `${path}/resolve`, { outcome: 'Maybe', notes: 'x' })).body).toMatchObject({ errors: { Outcome: ['Choose Approved, Rejected, or Withdrawn.'] } })
    expect((await post(backend, `${path}/resolve`, { outcome: 'Approved', notes: ' ' })).body).toMatchObject({ errors: { Outcome: ['Add investigator notes before resolving the claim.'] } })
    expect((await post(backend, `${path}/resolve`, { outcome: 'Approved', notes: ' Documents checked. ' })).body).toEqual({ id: target.id, status: 'Resolved', resolutionOutcome: 'Approved' })
    const saved = await detail(backend, target.id)
    expect(saved).toMatchObject({ resolutionNotes: 'Documents checked.', summary: { status: 'Resolved', resolutionOutcome: 'Approved' } })
    expect(saved.history!.at(-1)).toMatchObject({ action: 'Claim resolved', notes: 'Approved: Documents checked.', fromStatus: 'Submitted', toStatus: 'Resolved' })
    const conflict = { status: 409, body: { message: 'The claim is already resolved.' } }
    expect(await post(backend, `${path}/resolve`, { outcome: 'Approved', notes: 'again' })).toEqual(conflict)
    expect(await post(backend, `${path}/assign`, { investigatorId: 1 })).toEqual(conflict)
    expect(await post(backend, `${path}/status`, { status: 'UnderInvestigation' })).toEqual(conflict)
    expect(await post(backend, `${path}/justification-review`, { accepted: false, notes: 'late' })).toEqual(conflict)
    expect((await post(backend, '/api/claims/999/resolve', { outcome: 'Approved', notes: 'x' })).status).toBe(404)
    expect((await post(backend, '/api/claims/999/justification-review', { accepted: false, notes: 'x' })).status).toBe(404)
    expect((await get(backend, '/api/claims/999')).status).toBe(404)
    expect(((await get(backend, '/api/dashboard')).body as Dashboard).openInvestigations).toBe(8)
  })
})

describe('misc routes', () => {
  it('answers health, antiforgery and unknown routes', async () => {
    const { backend } = makeBackend()
    expect(await get(backend, '/api/health')).toEqual({ status: 200, body: { status: 'ok' } })
    expect((await get(backend, '/api/antiforgery/token')).status).toBe(200)
    expect((await get(backend, '/api/nothing')).status).toBe(404)
    expect((await get(backend, '/api/claims/1/documents/1')).status).toBe(404)
    expect((await backend.request('/api/otp/send', { method: 'POST', body: '{not json' })).status).toBe(400)
  })
})

describe('inbox, reset and persistence', () => {
  it('tracks unread messages and marks them read', async () => {
    const { backend } = makeBackend()
    await requestCode(backend)
    await requestCode(backend, 'second@example.com')
    expect(backend.unreadCount()).toBe(2)
    const versionBefore = backend.getVersion()
    backend.markRead(backend.inbox()[0].id)
    expect(backend.unreadCount()).toBe(1)
    backend.markRead(backend.inbox()[0].id)
    backend.markRead(9999)
    expect(backend.getVersion()).toBe(versionBefore + 1)
    backend.markAllRead()
    backend.markAllRead()
    expect(backend.unreadCount()).toBe(0)
    expect(backend.inbox().map((email) => email.to)).toEqual(['second@example.com', 'isha.claimant@example.com'])
  })

  it('notifies subscribers when the state changes', async () => {
    const { backend } = makeBackend()
    let calls = 0
    const unsubscribe = backend.subscribe(() => void (calls += 1))
    await requestCode(backend)
    unsubscribe()
    await requestCode(backend)
    expect(calls).toBe(1)
  })

  it('reset restores the sample data and empties the inbox', async () => {
    const { backend } = makeBackend()
    await submit(backend)
    await post(backend, '/api/claims/1/resolve', { outcome: 'Withdrawn', notes: 'Closed.' })
    expect(await claims(backend)).toHaveLength(13)
    await requestCode(backend)
    expect((await post(backend, '/api/demo/reset')).status).toBe(200)
    expect(await claims(backend)).toHaveLength(12)
    expect(backend.inbox()).toHaveLength(0)
    expect((await detail(backend, 1)).summary.status).toBe('Resolved')
    expect((await claims(backend)).map((row) => row.fraudScore)).toEqual([100, 95, 90, 88, 70, 70, 65, 40, 0, 0, 0, 0])
    const rejected = await submit(backend, {}, { otp: false })
    expect((rejected.body as Errors).errors.OtpCode).toHaveLength(1)
    expect((await submit(backend)).body).toMatchObject({ reference: 'CLM-2026-000013' })
  })

  it('persists to storage under a versioned key and reloads it', async () => {
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) }
    const first = makeBackend({ storage })
    await submit(first.backend)
    expect(STORAGE_KEY).toMatch(/-v1$/)
    expect(store.has(STORAGE_KEY)).toBe(true)
    const second = makeBackend({ storage })
    expect(await claims(second.backend)).toHaveLength(13)
    expect(second.backend.inbox().some((email) => email.kind === 'receipt')).toBe(true)
    await post(second.backend, '/api/demo/reset')
    expect(JSON.parse(store.get(STORAGE_KEY)!).claims).toHaveLength(12)
  })

  it('falls back to the sample data for unreadable, outdated or blocked storage', async () => {
    const make = (raw: string | null, failWrites = false) =>
      createDemoBackend({
        now: () => NOW,
        storage: {
          getItem: () => raw,
          setItem: () => {
            if (failWrites) throw new Error('quota')
          },
          removeItem: () => undefined,
        },
      })
    expect(await claims(make('not json'))).toHaveLength(12)
    expect(await claims(make(JSON.stringify({ version: 0, claims: [], policies: [] })))).toHaveLength(12)
    const blocked = make(null, true)
    expect((await post(blocked, '/api/otp/send', { email: 'a@example.com' })).status).toBe(200)
    expect(await claims(createDemoBackend({ now: () => NOW, storage: { getItem: () => { throw new Error('blocked') }, setItem: () => undefined, removeItem: () => undefined } }))).toHaveLength(12)
  })

  it('uses the real clock and a random six digit code by default', async () => {
    const backend = createDemoBackend({ storage: null })
    await post(backend, '/api/otp/send', { email: 'a@example.com' })
    expect(backend.inbox()[0].body).toMatch(/one-time code is \d{6}\./)
    const today = insurerDate(Date.now())
    expect(((await get(backend, '/api/policies')).body as Policy[]).find((policy) => policy.policyNumber === 'AU1234567890')!.startDate).toBe(addDays(today, -10))
  })
})

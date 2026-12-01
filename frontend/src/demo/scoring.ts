import { getFraudRules, type FraudRules } from './rules'

/** An alert is raised only for scores strictly above this value. */
export const HIGH_RISK_THRESHOLD = 75

export type FraudAssessmentInput = {
  duplicateMatch: boolean
  policyAgeDaysAtSubmission: number
  isVehicleTheft: boolean
  /** HH:mm or null */
  incidentTime: string | null
  claimsInLast12MonthsIncludingCurrent: number
  daysSinceIncident: number
  lateJustificationAccepted: boolean
  policeReportFiled: boolean
  policeReportVerified: boolean
  requestedAmount: number
  sumInsured: number
  claimantMismatch: boolean
  authorizationDocumentPresent: boolean
}

export type FraudRuleMatch = {
  ruleId: string
  ruleName: string
  weight: number
  severity: string
  action: string
  reason: string
}

export type FraudAssessment = { score: number; matches: FraudRuleMatch[]; isHighRisk: boolean }

/** min(100, round(sum of weights x 100)), rounding halves away from zero. */
export function calculateScore(weights: Iterable<number>): number {
  let sum = 0
  for (const weight of weights) sum += weight
  // toFixed removes binary floating-point noise (0.1 + 0.2) before rounding.
  return Math.min(100, Math.round(Number((sum * 100).toFixed(6))))
}

export const isHighRisk = (score: number) => score > HIGH_RISK_THRESHOLD

const normalize = (value: string) => value.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, '_')

export function createScoringService(rules: FraudRules = getFraudRules()) {
  const t = rules.thresholds

  const match = (ruleId: string, reason: string): FraudRuleMatch => {
    const rule = rules.get(ruleId)
    return { ruleId: rule.ruleId, ruleName: rule.ruleName, weight: rule.weight, severity: rule.severity, action: rule.action, reason }
  }

  const duplicateMatch = () =>
    match('FD001', `Another claim on this policy with the same claim type has an incident date within ${t.duplicateWindowDays} days of this one.`)

  return {
    rules,
    thresholds: t,
    calculateScore,
    duplicateMatch,

    /** True when the claim type is the one FD002 names (for example "Vehicle Theft" for vehicle_theft). */
    isTheftClaimType: (claimType: string) => normalize(claimType) === normalize(t.theftClaimTypeToken),

    assess(input: FraudAssessmentInput): FraudAssessment {
      const matches: FraudRuleMatch[] = []
      if (input.duplicateMatch) matches.push(duplicateMatch())

      if (input.isVehicleTheft && input.policyAgeDaysAtSubmission >= 0 && input.policyAgeDaysAtSubmission <= t.recentPolicyDays) {
        matches.push(match('FD002', `The vehicle-theft claim was filed when the policy was ${input.policyAgeDaysAtSubmission} days old.`))
      }

      if (input.incidentTime !== null && input.incidentTime >= t.oddHoursStart && input.incidentTime < t.oddHoursEnd) {
        matches.push(match('FD003', `The incident occurred at ${input.incidentTime} local time, within the ${t.oddHoursStart} to ${t.oddHoursEnd} window.`))
      }

      if (input.claimsInLast12MonthsIncludingCurrent > t.frequentClaimsOver) {
        matches.push(match('FD004', `The policyholder has ${input.claimsInLast12MonthsIncludingCurrent} claims in the last ${t.frequentClaimsWindowMonths} months.`))
      }

      if (input.daysSinceIncident > t.delayedFilingDays && !input.lateJustificationAccepted) {
        matches.push(match('FD005', `The claim was filed ${input.daysSinceIncident} days after the incident without an accepted justification.`))
      }

      if (input.policeReportFiled && !input.policeReportVerified) {
        matches.push(match('FD006', 'The supplied police report number and station could not be verified.'))
      }

      // A ratio above 1 (a request larger than the sum insured) is a stronger signal, not an invalid input.
      if (
        input.sumInsured > 0 &&
        input.requestedAmount / input.sumInsured > t.amountRatioOver &&
        input.policyAgeDaysAtSubmission >= 0 &&
        input.policyAgeDaysAtSubmission < t.newPolicyUnderDays
      ) {
        const percent = Math.round((input.requestedAmount / input.sumInsured) * 100)
        matches.push(match('FD007', `The requested amount is ${percent}% of the sum insured and the policy is under ${t.newPolicyUnderDays} days old.`))
      }

      if (input.claimantMismatch && !input.authorizationDocumentPresent) {
        matches.push(match('FD008', 'Claimant details differ from the policyholder and no authorization document was provided.'))
      }

      const score = calculateScore(matches.map((item) => item.weight))
      return { score, matches, isHighRisk: isHighRisk(score) }
    },
  }
}

export type ScoringService = ReturnType<typeof createScoringService>

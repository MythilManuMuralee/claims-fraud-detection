import rulesFile from '../../../backend/ClaimsFraud.Api/Config/fraud-rules.json'

/** One entry of fraud-rules.json, exactly as the .NET API reads it. */
export type FraudRuleDefinition = {
  ruleId: string
  ruleName: string
  description: string
  conditions: Record<string, unknown>
  severity: string
  weight: number
  action: string
}

/** Numeric thresholds derived from the rule conditions (same derivation as FraudRulesOptions.ReadThresholds). */
export type FraudThresholds = {
  duplicateWindowDays: number
  recentPolicyDays: number
  theftClaimTypeToken: string
  oddHoursStart: string
  oddHoursEnd: string
  frequentClaimsOver: number
  frequentClaimsWindowMonths: number
  delayedFilingDays: number
  amountRatioOver: number
  newPolicyUnderDays: number
}

export type FraudRules = {
  rules: FraudRuleDefinition[]
  thresholds: FraudThresholds
  find: (ruleId: string) => FraudRuleDefinition | undefined
  get: (ruleId: string) => FraudRuleDefinition
  nameFor: (ruleId: string) => string
}

export const REQUIRED_RULE_IDS = ['FD001', 'FD002', 'FD003', 'FD004', 'FD005', 'FD006', 'FD007', 'FD008']
const MAX_SEVERITY_LENGTH = 20
const MAX_ACTION_LENGTH = 60

type Json = Record<string, unknown>

function property(element: unknown, ruleId: string, ...path: string[]): unknown {
  let current = element
  for (const name of path) {
    if (typeof current !== 'object' || current === null || !(name in current)) {
      throw new Error(`${ruleId} is missing the condition '${path.join('.')}'.`)
    }
    current = (current as Json)[name]
  }
  return current
}

function readDays(conditions: unknown, ruleId: string, name: string, pattern: RegExp): number {
  const value = String(property(conditions, ruleId, name) ?? '')
  const match = pattern.exec(value)
  if (!match) throw new Error(`${ruleId} ${name} '${value}' does not match the expected form.`)
  return Number(match[1])
}

function readInt(value: unknown, ruleId: string): number {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  throw new Error(`${ruleId} has a threshold that is not a whole number.`)
}

function readNumber(value: unknown, ruleId: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  throw new Error(`${ruleId} has a threshold that is not a number.`)
}

function parseTime(value: unknown): string {
  if (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return value
  throw new Error('FD003 incidentTime.between values must be HH:mm.')
}

function readThresholds(rules: FraudRuleDefinition[]): FraudThresholds {
  const conditions = (id: string) => rules.find((rule) => rule.ruleId.toLowerCase() === id.toLowerCase())!.conditions
  const fd004 = conditions('FD004')
  const windowName = Object.keys(fd004).find((name) => /^claimsInLast(\d+)Months$/.test(name))
  if (!windowName) throw new Error('FD004 needs a claimsInLast<N>Months condition.')
  const between = property(conditions('FD003'), 'FD003', 'incidentTime', 'between')
  if (!Array.isArray(between) || between.length !== 2) {
    throw new Error('FD003 incidentTime.between must be an array of two HH:mm values.')
  }
  const start = parseTime(between[0])
  const end = parseTime(between[1])
  if (end <= start) throw new Error('FD003 incidentTime.between must end after it starts.')
  const fd002 = conditions('FD002')
  const fd007 = conditions('FD007')
  const theftToken = property(fd002, 'FD002', 'claimType')
  if (typeof theftToken !== 'string') throw new Error('FD002 claimType must be a string.')
  return {
    duplicateWindowDays: readDays(conditions('FD001'), 'FD001', 'dateOfIncident', /^within_(\d+)_days$/),
    recentPolicyDays: readDays(fd002, 'FD002', 'policyStartDate', /^within_(\d+)_days_of_claim$/),
    theftClaimTypeToken: theftToken,
    oddHoursStart: start,
    oddHoursEnd: end,
    frequentClaimsOver: readInt(property(fd004, 'FD004', windowName, 'greater_than'), 'FD004'),
    frequentClaimsWindowMonths: Number(/^claimsInLast(\d+)Months$/.exec(windowName)![1]),
    delayedFilingDays: readInt(property(conditions('FD005'), 'FD005', 'daysSinceIncident', 'greater_than'), 'FD005'),
    amountRatioOver: readNumber(property(fd007, 'FD007', 'claimAmountToSumInsuredRatio', 'greater_than'), 'FD007'),
    newPolicyUnderDays: readInt(property(fd007, 'FD007', 'policyAgeInDays', 'less_than'), 'FD007'),
  }
}

function validate(rules: FraudRuleDefinition[]) {
  if (rules.length === 0) throw new Error('The fraud rules file must contain a fraudDetectionRules array of rule objects.')
  for (const rule of rules) {
    if (!rule.ruleId?.trim() || !rule.ruleName?.trim() || !rule.severity?.trim() || !rule.action?.trim()) {
      throw new Error(`Fraud rule '${rule.ruleId}' needs a ruleId, ruleName, severity and action.`)
    }
    if (rule.severity.length > MAX_SEVERITY_LENGTH || rule.action.length > MAX_ACTION_LENGTH) {
      throw new Error(`Fraud rule ${rule.ruleId} has a severity or action over the column limits.`)
    }
    if (!(rule.weight >= 0 && rule.weight <= 1)) {
      throw new Error(`Fraud rule ${rule.ruleId} has weight ${rule.weight}; it must be between 0 and 1.`)
    }
  }
  const seen = new Set<string>()
  for (const rule of rules) {
    const key = rule.ruleId.toLowerCase()
    if (seen.has(key)) throw new Error(`Fraud rule ${rule.ruleId} is defined more than once.`)
    seen.add(key)
  }
  const missing = REQUIRED_RULE_IDS.filter((id) => !seen.has(id.toLowerCase()))
  if (missing.length > 0) throw new Error(`The fraud rules file is missing: ${missing.join(', ')}.`)
}

/** Validates the rule file and derives the thresholds, failing loudly rather than scoring with defaults. */
export function parseRules(file: unknown): FraudRules {
  const rules = ((file as { fraudDetectionRules?: FraudRuleDefinition[] } | null)?.fraudDetectionRules ?? []) as FraudRuleDefinition[]
  validate(rules)
  const find = (ruleId: string) => rules.find((rule) => rule.ruleId.toLowerCase() === ruleId.toLowerCase())
  return {
    rules,
    thresholds: readThresholds(rules),
    find,
    get: (ruleId) => {
      const rule = find(ruleId)
      if (!rule) throw new Error(`Fraud rule ${ruleId} is not configured.`)
      return rule
    },
    nameFor: (ruleId) => find(ruleId)?.ruleName ?? ruleId,
  }
}

let cached: FraudRules | undefined

/**
 * The rules used by the demo: the same Config/fraud-rules.json file the .NET API loads. Parsed on first use rather than at
 * import time, so the normal build can drop this whole module.
 */
export function getFraudRules(): FraudRules {
  cached ??= parseRules(rulesFile)
  return cached
}

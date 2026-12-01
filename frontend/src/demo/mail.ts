import type { FraudRules } from './rules'
import type { DemoClaim, DemoPolicy } from './state'

/** Email text in the demo inbox. The wording and layout follow SmtpEmailSender, OtpService and AlertEmailComposer. */

export const otpEmail = (code: string) => ({
  subject: 'Your claim submission code',
  body: `Your one-time code is ${code}. It expires in 10 minutes.`,
})

export const receiptEmail = (reference: string) => ({
  subject: `Claim received: ${reference}`,
  body:
    `Thank you for submitting your claim. Your reference is ${reference}. ` +
    'We will review your submission and update you after a decision.',
})

export const alertSubject = (claim: DemoClaim) => `High-risk claim ${claim.reference} (score ${claim.fraudScore})`

const weightText = (weight: number) => String(Number(weight.toFixed(2)))

/** .NET "u" format: yyyy-MM-dd HH:mm:ssZ in UTC. */
const universalTime = (iso: string) => `${new Date(iso).toISOString().slice(0, 19).replace('T', ' ')}Z`

/** .NET "O" format: seven fractional digits and a numeric offset. */
const roundTripTime = (iso: string) => new Date(iso).toISOString().replace(/\.(\d{3})Z$/, (_match, ms: string) => `.${ms}0000+00:00`)

const amountText = (amount: number) => amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function alertBody(
  claim: DemoClaim,
  policy: DemoPolicy,
  investigator: { fullName: string },
  rules: FraudRules,
  reviewQueueUrl: string,
): string {
  const lines: string[] = []
  lines.push(`Claim ${claim.reference} received a fraud score of ${claim.fraudScore} and needs review.`, '')
  lines.push('Claim details')
  lines.push(`  Reference:      ${claim.reference}`)
  lines.push(`  Claimant:       ${claim.claimantName}`)
  lines.push(`  Policy:         ${policy.policyNumber} (${policy.policyType})`)
  lines.push(`  Claim type:     ${claim.claimType}`)
  lines.push(`  Nature:         ${claim.natureOfClaim}`)
  lines.push(`  Incident:       ${claim.incidentDate}${claim.incidentTime ? ` ${claim.incidentTime}` : ''}`)
  lines.push(`  Location:       ${claim.incidentLocation}`)
  lines.push(`  Claim amount:   ${amountText(claim.requestedAmount)}`)
  lines.push(`  Submitted at:   ${universalTime(claim.submittedAt)}`, '')
  const active = claim.flags.filter((item) => !item.isCleared).sort((a, b) => a.ruleId.localeCompare(b.ruleId))
  lines.push(`Triggered rules (${active.length})`)
  for (const item of active) {
    const rule = rules.find(item.ruleId)
    lines.push(`  - ${item.ruleId} ${rules.nameFor(item.ruleId)} (weight ${weightText(item.weight)}): ${item.reason}`)
    const severity = item.severity ?? rule?.severity
    const action = item.action ?? rule?.action
    if (severity?.trim()) lines.push(`      Severity: ${severity}`)
    if (action?.trim()) lines.push(`      Action:   ${action}`)
  }
  lines.push('')
  lines.push(`Investigator: ${investigator.fullName}`)
  lines.push(`Analysis completed: ${roundTripTime(claim.analysisCompletedAt)}`)
  lines.push(`Review queue: ${reviewQueueUrl}`)
  return `${lines.join('\n')}\n`
}

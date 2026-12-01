import { useState } from 'react'
import { API, DEMO } from '../api/client'
import { formatBytes, formatDate, formatDateTime, formatTime, humanizeAction, humanizeStatus, money } from '../lib/format'
import type { ClaimDetail, FraudFlag, Investigator, StatusHistoryEntry } from '../types'
import { Icon } from './icons'
import { riskOf } from '../lib/risk'
import { Fact, StatusBadge } from './ui'

type Props = {
  claim: ClaimDetail
  investigators: Investigator[]
  busy: boolean
  onClose: () => void
  onAssign: (id: number) => void
  onStatus: (status: string) => void
  onResolve: (outcome: string, notes: string) => void
  onReview: (accepted: boolean, notes: string) => void
}

/** A real transition reads "From → To"; entries without one (assignments, submissions) read as their action. */
function historyTitle(entry: StatusHistoryEntry) {
  const to = entry.toStatus ?? entry.status
  if (entry.fromStatus && to && entry.fromStatus !== to) return `${humanizeStatus(entry.fromStatus)} → ${humanizeStatus(to)}`
  if (entry.action) return entry.action
  return to ? humanizeStatus(to) : 'Status updated'
}

/**
 * One bar of 100 points. Each active rule fills its share in firing order, so the bar reads like the score formula:
 * the sum of weights, capped at 100. The tick marks the alert threshold at 75.
 */
function ContributionBar({ score, flags }: { score: number; flags: FraudFlag[] }) {
  const risk = riskOf(score)
  const segments = flags
    .filter((flag) => !flag.isCleared)
    .reduce<{ key: string; ruleId: string; points: number; shown: number }[]>((list, flag) => {
      const used = list.reduce((total, segment) => total + segment.shown, 0)
      const points = Math.round(flag.weight * 100)
      const shown = Math.max(0, Math.min(points, 100 - used))
      return shown > 0 ? [...list, { key: `${flag.ruleId}-${flag.reason}`, ruleId: flag.ruleId, points, shown }] : list
    }, [])
  return (
    <div className={`contribution ${risk}`} aria-hidden="true">
      <div className="contribution-track">
        {segments.map((segment) => (
          <span className="contribution-segment" key={segment.key} style={{ width: `${segment.shown}%` }} title={`${segment.ruleId} +${segment.points}`}>
            {segment.shown >= 9 ? segment.ruleId : ''}
          </span>
        ))}
        <span className="contribution-tick" />
      </div>
      <div className="contribution-scale"><span>0</span><span className="contribution-threshold">75 alert</span><span>100</span></div>
    </div>
  )
}

export default function ClaimPanel({ claim, investigators, busy, onClose, onAssign, onStatus, onResolve, onReview }: Props) {
  const [assignee, setAssignee] = useState('')
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [outcome, setOutcome] = useState('Approved')
  const [reviewNotes, setReviewNotes] = useState('')
  const summary = claim.summary
  const history = claim.history ?? claim.statusHistory ?? []
  const assignedId = investigators.find((item) => item.fullName === summary.investigatorName)?.id

  const risk = riskOf(summary.fraudScore)

  return (
    <section className="detail-card" aria-label={`Claim ${summary.reference}`}>
      <div className="detail-header">
        <div>
          <div className="eyebrow">Claim detail</div>
          <h2>{summary.reference}</h2>
          <p className="detail-sub">{summary.claimantName} · {summary.claimType}</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close claim details"><Icon name="close" /></button>
      </div>

      <div className={`score-hero ${risk}`}>
        <div className="score-figure"><b>{summary.fraudScore}</b><span>/ 100</span></div>
        <div className="score-verdict">
          <strong>{risk === 'high' ? 'High risk' : risk === 'watch' ? 'Needs review' : 'Low risk'}</strong>
          <small>{summary.fraudScore > 75 ? 'Above the 75-point alert threshold' : 'At or below the 75-point alert threshold'}</small>
        </div>
        <StatusBadge status={summary.status} />
      </div>

      <div className="rules-heading"><div><h3>Why this score?</h3><p>Each active rule contributes points to the total.</p></div><span className="score-formula">Sum of weights × 100, capped at 100</span></div>
      {summary.flags.some((flag) => !flag.isCleared) && <ContributionBar score={summary.fraudScore} flags={summary.flags} />}
      <div className="rule-list">
        {summary.flags.length > 0 ? summary.flags.map((flag) => (
          <div className={`rule-item ${flag.isCleared ? 'cleared' : ''}`} key={`${flag.ruleId}-${flag.reason}`}>
            <span className={`rule-code ${flag.isCleared ? 'cleared' : ''}`}>{flag.ruleId}</span>
            <div>
              <strong>{flag.isCleared ? 'Reviewed · ' : ''}{flag.reason}</strong>
              <small>{flag.isCleared ? 'This signal was cleared after investigator review.' : `${Math.round(flag.weight * 100)} points added`}</small>
              {(flag.severity || flag.action) && (
                <small className="rule-meta">
                  {flag.severity && <span className={`rule-severity ${flag.severity.toLowerCase()}`}><span className="rule-meta-label">Severity</span> {flag.severity}</span>}
                  {flag.action && <span className="rule-action"><span className="rule-meta-label">Action</span> {humanizeAction(flag.action)}</span>}
                </small>
              )}
            </div>
            <b>{flag.isCleared ? 'Cleared' : `+${Math.round(flag.weight * 100)}`}</b>
          </div>
        )) : <div className="no-rules">No fraud rules fired for this claim.</div>}
      </div>

      <aside className="investigator-actions" aria-label="Investigator actions">
        <div className="action-card">
          <span className="detail-label">Investigation</span>
          <label className="field-label" htmlFor="assignee">Assigned investigator</label>
          <div className="assign-row">
            <select id="assignee" value={assignee || assignedId || ''} onChange={(event) => setAssignee(event.target.value)}>
              <option value="">Select investigator</option>
              {investigators.map((investigator) => <option key={investigator.id} value={investigator.id}>{investigator.fullName}{investigator.username ? ` (${investigator.username})` : ''}</option>)}
            </select>
            <button type="button" className="button button-secondary" disabled={busy || !assignee} onClick={() => onAssign(Number(assignee))}>Assign claim</button>
          </div>
          {summary.status === 'Submitted' || summary.status === 'QueuedForInvestigation' ? (
            <button type="button" className="button button-primary full-width" disabled={busy} onClick={() => onStatus('UnderInvestigation')}>Start investigation</button>
          ) : summary.status === 'AwaitingInformation' ? (
            <button type="button" className="button button-primary full-width" disabled={busy} onClick={() => onStatus('UnderInvestigation')}>Resume investigation</button>
          ) : summary.status === 'UnderInvestigation' ? (
            <button type="button" className="button button-secondary full-width" disabled={busy} onClick={() => onStatus('AwaitingInformation')}>Awaiting information</button>
          ) : null}
        </div>
        {summary.flags.some((flag) => flag.ruleId === 'FD005' && !flag.isCleared) && (
          <form className="action-card review-card" onSubmit={(event) => { event.preventDefault(); onReview(true, reviewNotes) }}>
            <span className="detail-label">Late-filing review</span>
            <p>Accepting a valid explanation clears FD005 and recalculates the score.</p>
            <textarea value={reviewNotes} onChange={(event) => setReviewNotes(event.target.value)} placeholder="Investigator decision notes" aria-label="Late-filing decision notes" required />
            <button className="button button-secondary full-width" disabled={busy}>Accept justification</button>
            <button className="text-button" type="button" disabled={busy || !reviewNotes} onClick={() => onReview(false, reviewNotes)}>Do not accept</button>
          </form>
        )}
        {summary.status !== 'Resolved' && (
          <form className="action-card resolve-card" onSubmit={(event) => { event.preventDefault(); onResolve(outcome, resolutionNotes) }}>
            <span className="detail-label">Resolve claim</span>
            <select value={outcome} onChange={(event) => setOutcome(event.target.value)} aria-label="Resolution outcome"><option>Approved</option><option>Rejected</option><option>Withdrawn</option></select>
            <textarea value={resolutionNotes} onChange={(event) => setResolutionNotes(event.target.value)} placeholder="Resolution rationale" aria-label="Resolution rationale" required />
            <button className="button button-dark full-width" disabled={busy}>Record decision</button>
          </form>
        )}
        {summary.status === 'Resolved' && <div className="resolved-note">Decision: <strong>{summary.resolutionOutcome}</strong><p>{claim.resolutionNotes}</p></div>}
        <div className="alert-card"><span className="alert-icon"><Icon name="mail" /></span><div><strong>Alert delivery</strong><small>{summary.alertStatus}</small></div></div>
      </aside>

      <div className="detail-section">
        <h3>Case facts</h3>
        <div className="detail-facts">
          <Fact label="Claimant" value={summary.claimantName} />
          <Fact label="Policy / insured" value={`${summary.policyNumber} · ${claim.insuredPersonName}`} />
          <Fact label="Incident" value={`${formatDate(summary.incidentDate)}${summary.incidentTime ? ` at ${formatTime(summary.incidentTime)}` : ''} · ${summary.incidentLocation}`} />
          <Fact label="Requested amount" value={`${money.format(claim.requestedAmount)} of ${money.format(claim.sumInsured)}`} />
        </div>
        <div className="detail-description"><span className="detail-label">Incident description</span><p>{claim.incidentDescription}</p></div>
      </div>

      <div className="detail-section">
        <h3>Submitted documents</h3>
        {claim.documents.length ? claim.documents.map((document) => (
          <a className="document-row" key={document.id} {...(DEMO ? {} : { href: `${API}/api/claims/${summary.id}/documents/${document.id}`, target: '_blank', rel: 'noreferrer' })}>
            <span className="file-icon"><Icon name="file" /></span><span>{document.originalFileName}<small>{document.purpose} · {formatBytes(document.sizeBytes)}</small></span><b className="document-open">{DEMO ? null : <Icon name="external" />}</b>
          </a>
        )) : <p className="muted">No documents uploaded for this sample claim.</p>}
      </div>
      {claim.duplicateAttempts.length > 0 && (
        <div className="detail-section">
          <h3>Duplicate submission log</h3>
          {claim.duplicateAttempts.map((attempt) => <p className="duplicate-note" key={attempt.id}>{formatDateTime(attempt.submittedAt)} · {attempt.reason} {attempt.matchedFd001 && <strong>FD001</strong>}</p>)}
        </div>
      )}
      {claim.lateFilingReason && <div className="detail-section"><h3>Late-filing explanation</h3><p>{claim.lateFilingReason}</p></div>}
      {history.length > 0 && (
        <div className="detail-section">
          <h3>Status history</h3>
          <ol className="timeline" aria-label="Status history">
            {history.map((entry, index) => (
              <li key={entry.id ?? index}>
                <strong>{historyTitle(entry)}</strong>
                <small>
                  {entry.occurredAt ? formatDateTime(entry.occurredAt) : ''}
                  {entry.actor ? ` · ${entry.actor}` : ''}
                </small>
                {entry.notes && <p>{entry.notes}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  )
}

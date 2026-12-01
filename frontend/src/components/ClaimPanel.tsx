import { useState } from 'react'
import { API, DEMO } from '../api/client'
import { formatBytes, formatDate, formatDateTime, formatTime, humanizeAction, humanizeStatus, money } from '../lib/format'
import type { ClaimDetail, Investigator, StatusHistoryEntry } from '../types'
import { Fact, ScoreBadge, StatusBadge } from './ui'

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

export default function ClaimPanel({ claim, investigators, busy, onClose, onAssign, onStatus, onResolve, onReview }: Props) {
  const [assignee, setAssignee] = useState('')
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [outcome, setOutcome] = useState('Approved')
  const [reviewNotes, setReviewNotes] = useState('')
  const summary = claim.summary
  const history = claim.history ?? claim.statusHistory ?? []
  const assignedId = investigators.find((item) => item.fullName === summary.investigatorName)?.id

  return (
    <section className="detail-card" aria-label={`Claim ${summary.reference}`}>
      <div className="detail-header">
        <div><div className="eyebrow">CLAIM DETAIL</div><h2>{summary.reference} <ScoreBadge score={summary.fraudScore} /></h2></div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close claim details">×</button>
      </div>
      <div className="detail-grid">
        <div className="detail-main">
          <div className="detail-facts">
            <Fact label="Claimant" value={summary.claimantName} />
            <Fact label="Policy / insured" value={`${summary.policyNumber} · ${claim.insuredPersonName}`} />
            <Fact label="Incident" value={`${formatDate(summary.incidentDate)}${summary.incidentTime ? ` at ${formatTime(summary.incidentTime)}` : ''} · ${summary.incidentLocation}`} />
            <Fact label="Requested amount" value={`${money.format(claim.requestedAmount)} of ${money.format(claim.sumInsured)}`} />
          </div>
          <div className="detail-description"><span className="detail-label">INCIDENT DESCRIPTION</span><p>{claim.incidentDescription}</p></div>

          <div className="rules-heading"><div><h3>Why this score?</h3><p>Each active rule contributes points to the total.</p></div><span className="score-formula">SUM OF WEIGHTS × 100 · CAPPED AT 100</span></div>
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
                <b>{flag.isCleared ? 'CLEARED' : `+${Math.round(flag.weight * 100)}`}</b>
              </div>
            )) : <div className="no-rules">No fraud rules fired for this claim.</div>}
          </div>
          <div className="detail-section">
            <h3>Submitted documents</h3>
            {claim.documents.length ? claim.documents.map((document) => (
              <a className="document-row" key={document.id} {...(DEMO ? {} : { href: `${API}/api/claims/${summary.id}/documents/${document.id}`, target: '_blank', rel: 'noreferrer' })}>
                <span className="file-icon">▤</span><span>{document.originalFileName}<small>{document.purpose} · {formatBytes(document.sizeBytes)}</small></span><b>↗</b>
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
        </div>

        <aside className="investigator-actions">
          <div className="action-card">
            <span className="detail-label">INVESTIGATION</span>
            <StatusBadge status={summary.status} />
            <label className="field-label" htmlFor="assignee">Assigned investigator</label>
            <select id="assignee" value={assignee || assignedId || ''} onChange={(event) => setAssignee(event.target.value)}>
              <option value="">Select investigator</option>
              {investigators.map((investigator) => <option key={investigator.id} value={investigator.id}>{investigator.fullName}{investigator.username ? ` (${investigator.username})` : ''}</option>)}
            </select>
            <button type="button" className="button button-secondary full-width" disabled={busy || !assignee} onClick={() => onAssign(Number(assignee))}>Assign claim</button>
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
              <span className="detail-label">LATE-FILING REVIEW</span>
              <p>Accepting a valid explanation clears FD005 and recalculates the score.</p>
              <textarea value={reviewNotes} onChange={(event) => setReviewNotes(event.target.value)} placeholder="Investigator decision notes" aria-label="Late-filing decision notes" required />
              <button className="button button-secondary full-width" disabled={busy}>Accept justification</button>
              <button className="text-button" type="button" disabled={busy || !reviewNotes} onClick={() => onReview(false, reviewNotes)}>Do not accept</button>
            </form>
          )}
          {summary.status !== 'Resolved' && (
            <form className="action-card resolve-card" onSubmit={(event) => { event.preventDefault(); onResolve(outcome, resolutionNotes) }}>
              <span className="detail-label">RESOLVE CLAIM</span>
              <select value={outcome} onChange={(event) => setOutcome(event.target.value)} aria-label="Resolution outcome"><option>Approved</option><option>Rejected</option><option>Withdrawn</option></select>
              <textarea value={resolutionNotes} onChange={(event) => setResolutionNotes(event.target.value)} placeholder="Resolution rationale" aria-label="Resolution rationale" required />
              <button className="button button-dark full-width" disabled={busy}>Record decision</button>
            </form>
          )}
          {summary.status === 'Resolved' && <div className="resolved-note">Decision: <strong>{summary.resolutionOutcome}</strong><p>{claim.resolutionNotes}</p></div>}
          <div className="alert-card"><span>✉</span><div><strong>Alert delivery</strong><small>{summary.alertStatus}</small></div></div>
        </aside>
      </div>
    </section>
  )
}

import { useState } from 'react'
import { formatDate } from '../lib/format'
import type { ClaimSummary, Dashboard } from '../types'
import { Metric, ScoreBadge, StatusBadge } from './ui'

type QueueProps = {
  dashboard: Dashboard | null
  claims: ClaimSummary[]
  selectedId?: number
  search: string
  highRiskOnly: boolean
  onSearch: (value: string) => void
  onHighRiskOnly: (value: boolean) => void
  onRefresh: () => void
  onOpen: (id: number) => void
}

export function InvestigatorQueue({ dashboard, claims, selectedId, search, highRiskOnly, onSearch, onHighRiskOnly, onRefresh, onOpen }: QueueProps) {
  return (
    <>
      <div className="metric-grid">
        <Metric label="Total claims" value={dashboard?.totalClaims ?? 0} icon="▤" detail="All recorded submissions" />
        <Metric label="High risk" value={dashboard?.highRiskClaims ?? 0} icon="⚑" detail="Score above 75 points" tone="orange" />
        <Metric label="Open investigations" value={dashboard?.openInvestigations ?? 0} icon="◷" detail="Awaiting review or resolution" tone="blue" />
        <Metric label="Average score" value={`${dashboard?.averageScore ?? 0}`} icon="◉" detail="Points, not a probability" tone="purple" />
      </div>

      <section className="queue-card">
        <div className="section-heading">
          <div><h2>Claims queue</h2><p>Prioritized by explainable fraud score</p></div>
          <button type="button" className="button button-quiet" onClick={onRefresh}>↻ Refresh</button>
        </div>
        <div className="filters">
          <label className="search-box"><span>⌕</span><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search reference, policy, claimant" aria-label="Search claims" /></label>
          <label className="check-filter"><input type="checkbox" checked={highRiskOnly} onChange={(event) => onHighRiskOnly(event.target.checked)} /> High risk only</label>
        </div>
        <div className="table-wrap">
          <table className="claims-table">
            <thead><tr><th>CLAIM</th><th>CLAIMANT / POLICY</th><th>INCIDENT</th><th>SCORE</th><th>STATUS</th><th>ALERT</th></tr></thead>
            <tbody>
              {claims.map((claim) => (
                <tr key={claim.id} className={selectedId === claim.id ? 'selected-row' : ''} onClick={() => onOpen(claim.id)}>
                  <td><button type="button" className="claim-reference" onClick={(event) => { event.stopPropagation(); onOpen(claim.id) }}>{claim.reference}<small>{claim.claimType}</small></button></td>
                  <td>{claim.claimantName}<small className="sub-cell">{claim.policyNumber} · {claim.policyType}</small></td>
                  <td>{formatDate(claim.incidentDate)}<small className="sub-cell">{claim.incidentLocation}</small></td>
                  <td><ScoreBadge score={claim.fraudScore} /></td>
                  <td><StatusBadge status={claim.status} /></td>
                  <td className="alert-cell"><span className={`alert-status ${claim.alertStatus.includes('Queued') ? 'alert-queued' : ''}`}>{claim.alertStatus}</span></td>
                </tr>
              ))}
              {claims.length === 0 && <tr><td colSpan={6} className="empty-row">No claims match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="queue-footer"><span>Showing {claims.length} claims</span><span>High risk threshold <strong>&gt; 75</strong></span></div>
      </section>
    </>
  )
}

/** Demo reset with an inline two-step confirmation (no browser dialogs). */
export function DemoControls({ busy, onReset }: { busy: boolean; onReset: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const confirm = async () => {
    try {
      await onReset()
    } finally {
      setConfirming(false)
    }
  }
  return (
    <div className="demo-controls">
      {confirming ? (
        <>
          <span role="alert">Reset the demo database and replace its contents with synthetic sample claims?</span>
          <span className="demo-confirm-actions">
            <button type="button" className="button button-dark" disabled={busy} onClick={() => void confirm()}>Yes, reset data</button>
            <button type="button" className="button button-quiet" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </span>
        </>
      ) : (
        <>
          <span>Need a clean presentation run? Restore the built-in scenarios.</span>
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => setConfirming(true)}>Reset synthetic demo data</button>
        </>
      )}
    </div>
  )
}

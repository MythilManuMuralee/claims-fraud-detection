import { useState } from 'react'
import { formatDate } from '../lib/format'
import type { ClaimSummary, Dashboard } from '../types'
import { Icon } from './icons'
import { riskOf } from '../lib/risk'
import { Metric, ScoreBadge, StatusBadge } from './ui'

type OverviewProps = {
  dashboard: Dashboard | null
  claims: ClaimSummary[]
  selectedId?: number
  onOpen: (id: number) => void
}

const DOT = 12
const DOT_GAP = 4

/**
 * Each claim in the queue is one dot placed at its score. Claims with the same score stack upwards.
 * The band to the right of 75 is where alerts fire. Selecting a dot opens the claim.
 */
function ScoreChart({ claims, selectedId, onOpen }: Omit<OverviewProps, 'dashboard'>) {
  const stacks = new Map<number, number>()
  const dots = [...claims]
    .sort((a, b) => a.fraudScore - b.fraudScore || a.id - b.id)
    .map((claim) => {
      const score = Math.min(100, Math.max(0, claim.fraudScore))
      const level = stacks.get(score) ?? 0
      stacks.set(score, level + 1)
      return { claim, score, level }
    })
  const tallest = Math.max(4, ...stacks.values())
  const plotHeight = tallest * (DOT + DOT_GAP) + 32

  return (
    <section className="chart-card" aria-labelledby="score-chart-title">
      <div className="chart-heading">
        <div>
          <h2 id="score-chart-title">Claims by score</h2>
          <p>Each dot is one claim in the queue. Select a dot to open it.</p>
        </div>
        <div className="chart-legend" aria-hidden="true">
          <span><i className="dot high" /> Above 75</span>
          <span><i className="dot watch" /> 60 to 75</span>
          <span><i className="dot low" /> Below 60</span>
        </div>
      </div>
      <div className="chart-plot" style={{ height: plotHeight }}>
        <div className="chart-alert-band"><span>Alert zone</span></div>
        {[0, 25, 50, 75, 100].map((tick) => <span key={tick} className={`chart-grid ${tick === 75 ? 'grid-threshold' : ''}`} style={{ left: `${tick}%` }} />)}
        {dots.map(({ claim, score, level }) => (
          <button
            type="button"
            key={claim.id}
            className={`chart-dot ${riskOf(claim.fraudScore)} ${claim.id === selectedId ? 'selected' : ''}`}
            style={{ left: `${score}%`, bottom: 8 + level * (DOT + DOT_GAP) }}
            data-label={`${claim.reference} · ${claim.fraudScore}`}
            aria-label={`Open ${claim.reference}, score ${claim.fraudScore}`}
            onClick={() => onOpen(claim.id)}
          />
        ))}
      </div>
      <div className="chart-axis" aria-hidden="true">
        {[0, 25, 50, 75, 100].map((tick) => <span key={tick} className={tick === 75 ? 'axis-threshold' : ''} style={{ left: `${tick}%` }}>{tick}</span>)}
      </div>
    </section>
  )
}

export function Overview({ dashboard, claims, selectedId, onOpen }: OverviewProps) {
  return (
    <div className="overview">
      <ScoreChart claims={claims} selectedId={selectedId} onOpen={onOpen} />
      <div className="metric-grid">
        <Metric label="Total claims" value={dashboard?.totalClaims ?? 0} detail="All recorded submissions" />
        <Metric label="High risk" value={dashboard?.highRiskClaims ?? 0} detail="Score above 75 points" emphasis />
        <Metric label="Open investigations" value={dashboard?.openInvestigations ?? 0} detail="Awaiting review or resolution" />
        <Metric label="Average score" value={`${dashboard?.averageScore ?? 0}`} detail="Points, not a probability" />
      </div>
    </div>
  )
}

type QueueProps = {
  claims: ClaimSummary[]
  selectedId?: number
  search: string
  highRiskOnly: boolean
  onSearch: (value: string) => void
  onHighRiskOnly: (value: boolean) => void
  onRefresh: () => void
  onOpen: (id: number) => void
}

export function InvestigatorQueue({ claims, selectedId, search, highRiskOnly, onSearch, onHighRiskOnly, onRefresh, onOpen }: QueueProps) {
  return (
    <section className="queue-card">
      <div className="section-heading">
        <div><h2>Claims queue</h2><p>Prioritized by explainable fraud score</p></div>
        <button type="button" className="button button-quiet" onClick={onRefresh}><Icon name="refresh" /> Refresh</button>
      </div>
      <div className="filters">
        <label className="search-box"><Icon name="search" /><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search reference, policy, claimant" aria-label="Search claims" /></label>
        <label className="check-filter"><input type="checkbox" checked={highRiskOnly} onChange={(event) => onHighRiskOnly(event.target.checked)} /> High risk only</label>
      </div>
      <div className="table-wrap">
        <table className="claims-table">
          <thead><tr><th>Claim</th><th>Claimant / policy</th><th>Incident</th><th className="score-col">Score</th><th>Status / alert</th></tr></thead>
          <tbody>
            {claims.map((claim) => (
              <tr key={claim.id} className={selectedId === claim.id ? 'selected-row' : ''} onClick={() => onOpen(claim.id)}>
                <td><button type="button" className="claim-reference" onClick={(event) => { event.stopPropagation(); onOpen(claim.id) }}>{claim.reference}<small>{claim.claimType}</small></button></td>
                <td>{claim.claimantName}<small className="sub-cell">{claim.policyNumber} · {claim.policyType}</small></td>
                <td>{formatDate(claim.incidentDate)}<small className="sub-cell">{claim.incidentLocation}</small></td>
                <td className="score-col"><ScoreBadge score={claim.fraudScore} /></td>
                <td className="alert-cell"><StatusBadge status={claim.status} /><small className={`alert-status ${claim.alertStatus.includes('Queued') ? 'alert-queued' : ''}`}>{claim.alertStatus}</small></td>
              </tr>
            ))}
            {claims.length === 0 && <tr><td colSpan={5} className="empty-row">No claims match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="queue-footer"><span>Showing {claims.length} claims</span><span>High risk threshold <strong>&gt; 75</strong></span></div>
    </section>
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

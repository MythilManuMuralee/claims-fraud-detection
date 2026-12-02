import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import { DEMO, errorMessage, request } from './api/client'
import ClaimForm from './components/ClaimForm'
import ClaimPanel from './components/ClaimPanel'
import { Intro } from './components/Intro'
import { DemoControls, InvestigatorQueue, Overview } from './components/InvestigatorQueue'
import { DemoBanner, DemoInbox, DemoInboxCount } from './demo/DemoUi'
import { BrandMark, Icon } from './components/icons'
import { Banner } from './components/ui'
import { humanizeStatus } from './lib/format'
import type { ClaimDetail, ClaimSummary, Dashboard, Investigator, Policy } from './types'

type Message = { id: number; text: string }

const QUEUED_ALERT = 'Queued for email'
const ALERT_POLL_MS = 4000

function App() {
  const [page, setPage] = useState<'dashboard' | 'submit' | 'inbox'>('dashboard')
  const [formOpened, setFormOpened] = useState(false)
  const [policies, setPolicies] = useState<Policy[]>([])
  const [investigators, setInvestigators] = useState<Investigator[]>([])
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [claims, setClaims] = useState<ClaimSummary[]>([])
  const [selectedClaim, setSelectedClaim] = useState<ClaimDetail | null>(null)
  const [highRiskOnly, setHighRiskOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [notice, setNoticeState] = useState<Message | null>(null)
  const [error, setErrorState] = useState<Message | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  // The co-branded opening screen plays once per page load; tests skip it.
  const [intro, setIntro] = useState(import.meta.env.MODE !== 'test')
  const endIntro = useCallback(() => setIntro(false), [])
  const workspaceRequest = useRef(0)
  const messageId = useRef(0)

  const setNotice = (text: string) => setNoticeState(text ? { id: ++messageId.current, text } : null)
  const setError = (text: string) => setErrorState(text ? { id: ++messageId.current, text } : null)

  const loadWorkspace = useCallback(async (filterSearch: string, filterHighRisk: boolean) => {
    const requestId = ++workspaceRequest.current
    const [summary, claimList] = await Promise.all([
      request<Dashboard>('/api/dashboard'),
      request<ClaimSummary[]>(`/api/claims?highRiskOnly=${filterHighRisk}&search=${encodeURIComponent(filterSearch)}`),
    ])
    if (requestId !== workspaceRequest.current) return
    setDashboard(summary)
    setClaims(claimList)
  }, [])
  const refreshWorkspace = useCallback(() => loadWorkspace(search, highRiskOnly), [highRiskOnly, loadWorkspace, search])

  useEffect(() => {
    let active = true
    const initialize = async () => {
      try {
        const [policyList, investigatorList] = await Promise.all([
          request<Policy[]>('/api/policies'),
          request<Investigator[]>('/api/investigators'),
        ])
        if (!active) return
        setPolicies(policyList)
        setInvestigators(investigatorList)
        await loadWorkspace('', false)
      } catch (caught) {
        if (active) setError(errorMessage(caught, 'Could not load the application.'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void initialize()
    return () => {
      active = false
    }
  }, [loadWorkspace])

  /** Switching views drops the previous view's banners so a stale success message never lingers. */
  const changePage = (next: 'dashboard' | 'submit' | 'inbox') => {
    setErrorState(null)
    setNoticeState(null)
    if (next === 'submit') setFormOpened(true)
    setPage(next)
  }

  const refreshFailed = (caught: unknown) => setError(errorMessage(caught, 'Could not refresh the investigator queue.'))

  const updateSearch = (value: string) => {
    setSearch(value)
    void loadWorkspace(value, highRiskOnly).catch(refreshFailed)
  }

  const updateRiskFilter = (value: boolean) => {
    setHighRiskOnly(value)
    void loadWorkspace(search, value).catch(refreshFailed)
  }

  const openClaim = async (id: number) => {
    try {
      setSelectedClaim(await request<ClaimDetail>(`/api/claims/${id}`))
      setErrorState(null)
    } catch (caught) {
      setError(errorMessage(caught, 'Could not load claim details.'))
    }
  }

  const selectedId = selectedClaim?.summary.id
  const alertsPending = claims.some((claim) => claim.alertStatus === QUEUED_ALERT)
    || selectedClaim?.summary.alertStatus === QUEUED_ALERT

  // While an alert email is still queued, poll so its status flips to "published" without a manual Refresh.
  useEffect(() => {
    if (!alertsPending || page !== 'dashboard') return
    const timer = setInterval(() => {
      void (async () => {
        try {
          await refreshWorkspace()
          if (selectedId !== undefined) {
            const detail = await request<ClaimDetail>(`/api/claims/${selectedId}`)
            setSelectedClaim((current) => (current?.summary.id === detail.summary.id ? detail : current))
          }
        } catch {
          // A failed background refresh is silent; the next tick or the Refresh button retries.
        }
      })()
    }, ALERT_POLL_MS)
    return () => clearInterval(timer)
  }, [alertsPending, page, refreshWorkspace, selectedId])

  const performAction = async (id: number, path: string, body: unknown, success: string) => {
    setBusy(true)
    setErrorState(null)
    setNoticeState(null)
    try {
      await request(path, { method: 'POST', body: JSON.stringify(body) })
      await refreshWorkspace()
      setSelectedClaim(await request<ClaimDetail>(`/api/claims/${id}`))
      setNotice(success)
    } catch (caught) {
      setError(errorMessage(caught, 'The requested action failed.'))
    } finally {
      setBusy(false)
    }
  }

  const resetDemo = async () => {
    setBusy(true)
    setErrorState(null)
    setNoticeState(null)
    try {
      await request('/api/demo/reset', { method: 'POST' })
      setSelectedClaim(null)
      await refreshWorkspace()
      setNotice(
        DEMO
          ? 'Sample claims restored and the Demo inbox cleared.'
          : 'Synthetic demo claims restored. Mailpit is not cleared; old emails may reuse claim references.',
      )
    } catch (caught) {
      setError(errorMessage(caught, 'Could not reset the demo data.'))
    } finally {
      setBusy(false)
    }
  }

  const claimSubmitted = (message: string) => {
    setErrorState(null)
    setNotice(message)
    void refreshWorkspace().catch(refreshFailed)
  }

  if (loading) {
    return <>{intro && <Intro onDone={endIntro} />}<main className="loading-screen"><span className="spinner" /> Connecting to ClaimAssist…</main></>
  }

  const claimId = selectedClaim?.summary.id

  return (
    <>
    {intro && <Intro onDone={endIntro} />}
    <main className="app-shell">
      {DEMO && <DemoBanner />}
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="/" onClick={(event) => event.preventDefault()} aria-label="ClaimAssist × ValueMomentum home">
            <BrandMark />
            <span>ClaimAssist</span>
            <span className="brand-x" aria-hidden="true">×</span>
            <span className="brand-partner">ValueMomentum</span>
          </a>
          <nav className="topnav" aria-label="Workspace">
            <button type="button" className={`nav-link ${page === 'dashboard' ? 'active' : ''}`} aria-current={page === 'dashboard' ? 'page' : undefined} onClick={() => changePage('dashboard')}>
              <Icon name="queue" /> Investigator queue
              {dashboard && <span className="nav-count">{dashboard.openInvestigations}</span>}
            </button>
            <button type="button" className={`nav-link ${page === 'submit' ? 'active' : ''}`} aria-current={page === 'submit' ? 'page' : undefined} onClick={() => changePage('submit')}>
              <Icon name="plus" /> File a claim <span className="nav-for">(claimant)</span>
            </button>
            {DEMO && (
              <button type="button" className={`nav-link ${page === 'inbox' ? 'active' : ''}`} aria-current={page === 'inbox' ? 'page' : undefined} onClick={() => changePage('inbox')}>
                <Icon name="mail" /> Demo inbox
                <DemoInboxCount />
              </button>
            )}
          </nav>
          <div className="topbar-right">
            <span className="environment-tag" title={DEMO ? 'Runs in this browser tab' : 'SQL Server · Dapr · Mailpit'}>
              <i /> {DEMO ? 'Browser demo' : 'Local services'}
              <small>{DEMO ? 'Runs in this browser tab' : 'SQL Server · Dapr · Mailpit'}</small>
            </span>
            <button type="button" className="avatar" title="Demo investigator">AV</button>
          </div>
        </div>
      </header>

      <section className="main-content">
        {error && <Banner key={`e${error.id}`} kind="error" onDismiss={() => setErrorState(null)}>{error.text}</Banner>}
        {notice && <Banner key={`n${notice.id}`} kind="success" onDismiss={() => setNoticeState(null)}>{notice.text}</Banner>}

        {DEMO && page === 'inbox' ? (
          <DemoInbox />
        ) : page === 'dashboard' ? (
          <>
            <div className="page-heading">
              <div>
                <div className="eyebrow">Overview <span> / </span> Investigations</div>
                <h1>Investigator workspace</h1>
                <p>Review claims, understand risk signals, and decide what needs a closer look.</p>
              </div>
              <button type="button" className="button button-primary" onClick={() => changePage('submit')}><Icon name="plus" /> File a claim</button>
            </div>

            <DemoControls busy={busy} onReset={resetDemo} />

            <Overview dashboard={dashboard} claims={claims} selectedId={claimId} onOpen={(id) => void openClaim(id)} />

            <div className="desk">
              <InvestigatorQueue
                claims={claims}
                selectedId={claimId}
                search={search}
                highRiskOnly={highRiskOnly}
                onSearch={updateSearch}
                onHighRiskOnly={updateRiskFilter}
                onRefresh={() => void refreshWorkspace().catch(refreshFailed)}
                onOpen={(id) => void openClaim(id)}
              />

              <div className="desk-detail">
                {selectedClaim && claimId !== undefined ? (
                  <ClaimPanel
                    key={claimId}
                    claim={selectedClaim}
                    investigators={investigators}
                    busy={busy}
                    onClose={() => setSelectedClaim(null)}
                    onAssign={(investigatorId) => void performAction(claimId, `/api/claims/${claimId}/assign`, { investigatorId }, 'Investigator assignment updated.')}
                    onStatus={(status) => void performAction(claimId, `/api/claims/${claimId}/status`, { status }, `Claim moved to ${humanizeStatus(status).toLowerCase()}.`)}
                    onResolve={(outcome, notes) => void performAction(claimId, `/api/claims/${claimId}/resolve`, { outcome, notes }, `Claim ${outcome.toLowerCase()}.`)}
                    onReview={(accepted, notes) => void performAction(claimId, `/api/claims/${claimId}/justification-review`, { accepted, notes }, accepted ? 'Late-filing justification accepted and score recalculated.' : 'Late-filing justification was not accepted.')}
                  />
                ) : (
                  <div className="detail-empty">
                    <div className="detail-empty-bar" aria-hidden="true"><span /><span /><span /><i /></div>
                    <h2>No claim open</h2>
                    <p>Select a claim in the queue or a dot in the chart to see why it scored, its evidence and the actions available.</p>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : DEMO ? null : (
          <ClaimForm policies={policies} onBack={() => changePage('dashboard')} onSubmitted={claimSubmitted} />
        )}
        {/* Demo only: the form stays mounted while the Demo inbox is open, so a half-filled claim survives reading the code. */}
        {DEMO && (page === 'submit' || formOpened) && (
          <div hidden={page !== 'submit'}>
            <ClaimForm policies={policies} onBack={() => changePage('dashboard')} onSubmitted={claimSubmitted} />
          </div>
        )}
      </section>
    </main>
    </>
  )
}

export default App

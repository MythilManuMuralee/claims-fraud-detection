import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import App from './App'
import { ClaimPanelHarness } from './test/harness'
import { autoPolicy, dashboard, investigators, makeDetail, makeSummary, mockApi } from './test/fixtures'

const claim1 = makeSummary()
const claim2 = makeSummary({ id: 2, reference: 'CLM-0002', claimantName: 'Ravi Nair', fraudScore: 40, status: 'Submitted', alertStatus: 'Not required', flags: [] })

function routes(extra: Record<string, unknown> = {}) {
  return {
    'GET /api/policies': [autoPolicy],
    'GET /api/investigators': investigators,
    'GET /api/dashboard': dashboard,
    'GET /api/claims': [claim1, claim2],
    'GET /api/claims/1': makeDetail(),
    'GET /api/claims/2': makeDetail({ id: 2, reference: 'CLM-0002', claimantName: 'Ravi Nair', fraudScore: 40, status: 'Submitted', flags: [] }),
    ...extra,
  }
}

async function renderApp(extra: Record<string, unknown> = {}) {
  const api = mockApi(routes(extra))
  const user = userEvent.setup()
  render(<App />)
  await screen.findByText('Claims queue')
  return { user, ...api }
}

describe('App investigator queue', () => {
  it('renders metrics and claims', async () => {
    await renderApp()
    expect(screen.getByText('CLM-0001')).toBeInTheDocument()
    expect(screen.getByText('CLM-0002')).toBeInTheDocument()
    expect(screen.getByText('Showing 2 claims')).toBeInTheDocument()
  })

  it('reports a load failure', async () => {
    mockApi({})
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent('No route')
  })

  it('filters through the API', async () => {
    const { user, calls } = await renderApp()
    await user.type(screen.getByLabelText('Search claims'), 'a')
    await user.click(screen.getByLabelText(/high risk only/i))
    await waitFor(() => expect(calls.filter((call) => call.key === 'GET /api/claims').length).toBeGreaterThan(2))
    await user.click(screen.getByRole('button', { name: /refresh/i }))
  })

  it('does not keep notes, outcome or assignee when switching claims', async () => {
    const { user } = await renderApp()
    await user.click(screen.getByText('CLM-0001'))
    await screen.findByRole('region', { name: 'Claim CLM-0001' })
    await user.type(screen.getByLabelText('Resolution rationale'), 'old notes')
    await user.selectOptions(screen.getByLabelText('Resolution outcome'), 'Rejected')
    await user.selectOptions(screen.getByLabelText('Assigned investigator'), '2')
    await user.click(screen.getByText('CLM-0002'))
    await screen.findByRole('region', { name: 'Claim CLM-0002' })
    expect(screen.getByLabelText('Resolution rationale')).toHaveValue('')
    expect(screen.getByLabelText('Resolution outcome')).toHaveValue('Approved')
    expect(screen.getByLabelText('Assigned investigator')).toHaveValue('')
  })

  it('shows an error when a claim cannot be loaded', async () => {
    const { user } = await renderApp({ 'GET /api/claims/1': () => ({ status: 404, body: { message: 'Claim not found.' } }) })
    await user.click(screen.getByText('CLM-0001'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Claim not found.')
  })

  it('runs investigator actions and shows a success message', async () => {
    const { user, calls } = await renderApp({
      'POST /api/claims/1/assign': {},
      'POST /api/claims/1/status': {},
      'POST /api/claims/1/resolve': {},
    })
    await user.click(screen.getByText('CLM-0001'))
    await screen.findByRole('region', { name: 'Claim CLM-0001' })
    await user.selectOptions(screen.getByLabelText('Assigned investigator'), '1')
    await user.click(screen.getByRole('button', { name: 'Assign claim' }))
    expect(await screen.findByText('Investigator assignment updated.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Start investigation' }))
    await screen.findByText('Claim moved to under investigation.')
    await user.type(screen.getByLabelText('Resolution rationale'), 'Verified')
    await user.click(screen.getByRole('button', { name: 'Record decision' }))
    await screen.findByText('Claim approved.')
    expect(JSON.parse(calls.find((call) => call.key === 'POST /api/claims/1/assign')!.body as string)).toEqual({ investigatorId: 1 })
    expect(JSON.parse(calls.find((call) => call.key === 'POST /api/claims/1/resolve')!.body as string)).toEqual({ outcome: 'Approved', notes: 'Verified' })
    await user.click(screen.getByRole('button', { name: 'Close claim details' }))
    expect(screen.queryByRole('region', { name: 'Claim CLM-0001' })).not.toBeInTheDocument()
  })

  it('shows an action failure', async () => {
    const { user } = await renderApp({ 'POST /api/claims/1/status': () => ({ status: 409, body: { message: 'Not allowed.' } }) })
    await user.click(screen.getByText('CLM-0001'))
    await screen.findByRole('region', { name: 'Claim CLM-0001' })
    await user.click(screen.getByRole('button', { name: 'Start investigation' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed.')
  })
})

describe('App demo reset', () => {
  it('asks for inline confirmation and can be cancelled without calling the API', async () => {
    const { user, calls } = await renderApp({ 'POST /api/demo/reset': {} })
    await user.click(screen.getByRole('button', { name: 'Reset synthetic demo data' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/replace its contents/i)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Reset synthetic demo data' })).toBeInTheDocument()
    expect(calls.some((call) => call.key === 'POST /api/demo/reset')).toBe(false)
  })

  it('resets after confirmation and closes the open claim', async () => {
    const { user, calls } = await renderApp({ 'POST /api/demo/reset': {} })
    await user.click(screen.getByText('CLM-0001'))
    await screen.findByRole('region', { name: 'Claim CLM-0001' })
    await user.click(screen.getByRole('button', { name: 'Reset synthetic demo data' }))
    await user.click(screen.getByRole('button', { name: 'Yes, reset data' }))
    expect(await screen.findByText('Synthetic demo claims restored. Mailpit is not cleared; old emails may reuse claim references.')).toBeInTheDocument()
    expect(calls.some((call) => call.key === 'POST /api/demo/reset')).toBe(true)
    expect(screen.queryByRole('region', { name: 'Claim CLM-0001' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset synthetic demo data' })).toBeInTheDocument()
  })

  it('reports reset failures without crashing', async () => {
    const { user } = await renderApp({ 'POST /api/demo/reset': () => ({ status: 500, body: { detail: 'Database unavailable.' } }) })
    await user.click(screen.getByRole('button', { name: 'Reset synthetic demo data' }))
    await user.click(screen.getByRole('button', { name: 'Yes, reset data' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Database unavailable.')
    expect(screen.getByRole('button', { name: 'Reset synthetic demo data' })).toBeInTheDocument()
  })
})

describe('App navigation and submission', () => {
  it('shows a sticky success message after a claim is filed and refreshes the queue', async () => {
    const { user, calls } = await renderApp({
      'GET /api/antiforgery/token': { requestToken: 't' },
      'POST /api/claims': { status: 201, body: { reference: 'CLM-0042', receiptEmailSent: true } },
    })
    await user.click(within(screen.getByRole('navigation', { name: 'Workspace' })).getByRole('button', { name: /file a claim/i }))
    expect(await screen.findByRole('heading', { name: 'File a claim' })).toBeInTheDocument()
    const before = calls.filter((call) => call.key === 'GET /api/dashboard').length
    const el = (id: string) => document.getElementById(id) as HTMLInputElement
    await user.selectOptions(el('ClaimType'), 'Accident')
    await user.selectOptions(el('NatureOfClaim'), 'Accident')
    fireEvent.change(el('IncidentDate'), { target: { value: '2024-03-10' } })
    await user.type(el('IncidentLocation'), 'Pune')
    await user.type(el('IncidentDescription'), 'Car was hit from behind at a signal.')
    await user.type(el('RequestedAmount'), '5000')
    await user.type(el('DriverLicenseNumber'), 'DL123')
    await user.type(el('ClaimantEmail'), 'a@example.com')
    await user.type(el('ClaimantPhone'), '9876543210')
    await user.upload(el('DriverLicenseDocument'), new File(['x'], 'dl.pdf'))
    await user.upload(el('VehicleRegistrationDocument'), new File(['x'], 'rc.pdf'))
    await user.type(el('OtpCode'), '123456')
    await user.click(el('AccuracyConfirmed'))
    await user.click(el('DataSharingConsent'))
    await user.click(screen.getByRole('button', { name: /submit claim/i }))
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('CLM-0042')
    expect(status).toHaveFocus()
    await waitFor(() => expect(calls.filter((call) => call.key === 'GET /api/dashboard').length).toBeGreaterThan(before))
    await user.click(screen.getByRole('button', { name: 'Dismiss message' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('returns to the queue from the form', async () => {
    const { user } = await renderApp()
    await user.click(screen.getAllByRole('button', { name: /file a claim/i })[0])
    await user.click(await screen.findByRole('button', { name: /back to queue/i }))
    expect(await screen.findByText('Claims queue')).toBeInTheDocument()
  })
})

describe('App notices, demo controls and alert polling', () => {
  it('shows the demo controls above the queue and the claim panel', async () => {
    const { user } = await renderApp()
    const reset = screen.getByRole('button', { name: 'Reset synthetic demo data' })
    const queue = screen.getByText('Claims queue')
    expect(reset.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(screen.getByText('CLM-0001'))
    const panel = await screen.findByRole('region', { name: 'Claim CLM-0001' })
    expect(reset.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('clears the success banner when the view changes', async () => {
    const { user } = await renderApp({
      'POST /api/claims/1/status': {},
    })
    await user.click(screen.getByText('CLM-0001'))
    await screen.findByRole('region', { name: 'Claim CLM-0001' })
    await user.click(screen.getByRole('button', { name: 'Start investigation' }))
    await screen.findByText('Claim moved to under investigation.')
    await user.click(screen.getAllByRole('button', { name: /file a claim/i })[0])
    expect(screen.queryByText('Claim moved to under investigation.')).not.toBeInTheDocument()
  })

  it('polls while an alert is queued and stops once it is published', async () => {
    let published = false
    const queued = makeSummary({ alertStatus: 'Queued for email' })
    const done = makeSummary({ alertStatus: 'Published to email service' })
    const { calls } = await renderApp({
      'GET /api/claims': () => ({ body: [published ? done : queued, claim2] }),
      'GET /api/claims/1': () => ({ body: makeDetail({ alertStatus: published ? 'Published to email service' : 'Queued for email' }) }),
    })
    expect(screen.getByText('Queued for email')).toBeInTheDocument()
    published = true
    expect(await screen.findByText('Published to email service', {}, { timeout: 6000 })).toBeInTheDocument()
    const settled = calls.filter((call) => call.key === 'GET /api/claims').length
    await new Promise((resolve) => setTimeout(resolve, 4500))
    expect(calls.filter((call) => call.key === 'GET /api/claims').length).toBe(settled)
  }, 15000)
})

describe('ClaimPanel', () => {
  it('shows incident time as HH:mm and severity/action for fired rules', () => {
    render(<ClaimPanelHarness claim={makeDetail()} />)
    expect(screen.getByText(/at 14:30 ·/)).toBeInTheDocument()
    expect(screen.queryByText(/14:30:00/)).not.toBeInTheDocument()
    const severity = screen.getByText('Severity')
    const action = screen.getByText('Action')
    expect(severity.parentElement).toHaveTextContent('Severity high')
    expect(action.parentElement).toHaveTextContent('Action Flag for manual review')
    expect(severity.parentElement).not.toBe(action.parentElement)
    expect(screen.queryByRole('list', { name: 'Status history' })).not.toBeInTheDocument()
  })

  it('omits severity/action when the backend does not send them', () => {
    const claim = makeDetail({ flags: [{ ruleId: 'FD002', weight: 0.7, reason: 'New policy', isCleared: false }] })
    render(<ClaimPanelHarness claim={claim} />)
    expect(screen.queryByText(/Severity/)).not.toBeInTheDocument()
    expect(screen.getByText('+70')).toBeInTheDocument()
  })

  it('renders a status history timeline when present', () => {
    const claim = makeDetail({}, {
      history: [
        { id: 1, fromStatus: 'Submitted', toStatus: 'UnderInvestigation', occurredAt: '2024-03-12T10:00:00Z', actor: 'Anil Rao', notes: 'Picked up' },
        { id: 2, status: 'Resolved' },
        {},
      ],
    })
    render(<ClaimPanelHarness claim={claim} />)
    const timeline = screen.getByRole('list', { name: 'Status history' })
    expect(within(timeline).getByText('Submitted → Under investigation')).toBeInTheDocument()
    expect(within(timeline).getByText(/Anil Rao/)).toBeInTheDocument()
    expect(within(timeline).getByText('Picked up')).toBeInTheDocument()
    expect(within(timeline).getByText('Resolved')).toBeInTheDocument()
    expect(within(timeline).getByText('Status updated')).toBeInTheDocument()
  })

  it('reads assignment entries as the action instead of a repeated status', () => {
    const claim = makeDetail({}, {
      history: [
        { id: 1, fromStatus: null, toStatus: 'QueuedForInvestigation', action: 'Claim submitted', notes: 'Seeded.' },
        { id: 2, fromStatus: null, toStatus: 'QueuedForInvestigation', action: 'Investigator assigned', notes: 'Assigned to Anika Verma.' },
        { id: 3, fromStatus: 'QueuedForInvestigation', toStatus: 'QueuedForInvestigation', action: 'Investigator assigned', notes: 'Reassigned.' },
      ],
    })
    render(<ClaimPanelHarness claim={claim} />)
    const timeline = screen.getByRole('list', { name: 'Status history' })
    expect(within(timeline).getAllByText('Investigator assigned')).toHaveLength(2)
    expect(within(timeline).getByText('Assigned to Anika Verma.')).toBeInTheDocument()
    expect(within(timeline).queryByText(/Queued for investigation → Queued for investigation/i)).not.toBeInTheDocument()
  })

  it('also accepts statusHistory and shows usernames in the investigator list', () => {
    const claim = makeDetail({}, { statusHistory: [{ toStatus: 'Submitted' }] })
    render(<ClaimPanelHarness claim={claim} />)
    expect(screen.getByRole('list', { name: 'Status history' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Anil Rao (arao)' })).toBeInTheDocument()
  })

  it('handles late filing review, awaiting information and resolved claims', async () => {
    const user = userEvent.setup()
    const lateFlag = { ruleId: 'FD005', weight: 0.3, reason: 'Late filing', isCleared: false }
    const handlers = { onReview: vi.fn(), onStatus: vi.fn() }
    const { rerender } = render(<ClaimPanelHarness claim={makeDetail({ status: 'UnderInvestigation', flags: [lateFlag] }, { lateFilingReason: 'Was abroad', duplicateAttempts: [{ id: 1, attemptedClaimType: 'Accident', submittedAt: '2024-03-12T10:00:00Z', reason: 'Same incident', matchedFd001: true }] })} {...handlers} />)
    expect(screen.getByText('Was abroad')).toBeInTheDocument()
    expect(screen.getByText('FD001', { selector: 'strong' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Awaiting information' }))
    expect(handlers.onStatus).toHaveBeenCalledWith('AwaitingInformation')
    expect(screen.getByRole('button', { name: 'Do not accept' })).toBeDisabled()
    await user.type(screen.getByLabelText('Late-filing decision notes'), 'Valid')
    await user.click(screen.getByRole('button', { name: 'Accept justification' }))
    expect(handlers.onReview).toHaveBeenCalledWith(true, 'Valid')
    await user.click(screen.getByRole('button', { name: 'Do not accept' }))
    expect(handlers.onReview).toHaveBeenCalledWith(false, 'Valid')

    rerender(<ClaimPanelHarness claim={makeDetail({ status: 'AwaitingInformation', flags: [] })} {...handlers} />)
    await user.click(screen.getByRole('button', { name: 'Resume investigation' }))
    expect(handlers.onStatus).toHaveBeenLastCalledWith('UnderInvestigation')

    rerender(<ClaimPanelHarness claim={makeDetail({ status: 'Resolved', resolutionOutcome: 'Rejected', flags: [] }, { resolutionNotes: 'Fraud confirmed', documents: [] })} {...handlers} />)
    expect(screen.getByText('Rejected')).toBeInTheDocument()
    expect(screen.getByText('Fraud confirmed')).toBeInTheDocument()
    expect(screen.getByText(/No documents uploaded/)).toBeInTheDocument()
    expect(screen.getByText(/No fraud rules fired/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Record decision' })).not.toBeInTheDocument()
  })
})

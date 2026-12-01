import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiRequestError as ApiError } from '../api/client'
import { makeBackend, pdf, requestCode, submit, TODAY } from '../test/demoHelpers'
import { addDays } from './dates'
import { DemoBanner, DemoInbox, DemoInboxCount } from './DemoUi'
import { QUICK_START_URL, REPOSITORY_URL } from './hooks'

describe('DemoBanner', () => {
  it('explains the browser demo and links to the repository and the Quick start', () => {
    render(<DemoBanner />)
    const note = screen.getByRole('complementary', { name: 'Browser demo notice' })
    expect(note).toHaveTextContent('Browser demo: this version runs entirely in your browser with the same fraud rules and validation.')
    expect(note).toHaveTextContent('The full application (.NET API, SQL Server, Dapr, email worker) is in the GitHub repository')
    expect(note).toHaveTextContent('Data stays in this browser, and Reset restores the sample data.')
    expect(within(note).getByRole('link', { name: 'GitHub repository' })).toHaveAttribute('href', REPOSITORY_URL)
    expect(within(note).getByRole('link', { name: 'README Quick start' })).toHaveAttribute('href', QUICK_START_URL)
    expect(REPOSITORY_URL).toBe('https://github.com/MythilManuMuralee/claims-fraud-detection')
    expect(QUICK_START_URL).toBe(`${REPOSITORY_URL}#quick-start`)
  })
})

describe('DemoInbox', () => {
  it('starts empty and shows an unread count as mail arrives', async () => {
    const { backend } = makeBackend()
    render(
      <>
        <DemoInboxCount backend={backend} />
        <DemoInbox backend={backend} />
      </>,
    )
    expect(screen.getByText(/No messages yet/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/unread/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled()
    await act(async () => void (await requestCode(backend)))
    expect(screen.getByLabelText('1 unread')).toHaveTextContent('1')
    expect(screen.getByText('1 message, 1 unread')).toBeInTheDocument()
  })

  it('opens a message, marks it read and shows the one-time code', async () => {
    const { backend } = makeBackend()
    await requestCode(backend)
    await requestCode(backend, 'second@example.com')
    const user = userEvent.setup()
    render(
      <>
        <DemoInboxCount backend={backend} />
        <DemoInbox backend={backend} />
      </>,
    )
    expect(screen.getByText('Select a message to read it.')).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Messages' })
    await user.click(within(list).getAllByRole('button')[0])
    const message = screen.getByRole('article', { name: 'Message' })
    expect(message).toHaveTextContent('Your one-time code is 123456. It expires in 10 minutes.')
    expect(message).toHaveTextContent('second@example.com')
    expect(screen.getByLabelText('1 unread')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }))
    expect(screen.queryByLabelText(/unread/)).toBeNull()
    expect(screen.getByText('2 messages, 0 unread')).toBeInTheDocument()
  })

  it('shows the investigator and each fired rule on an alert email', async () => {
    const { backend } = makeBackend()
    await submit(backend, {
      IncidentDate: addDays(TODAY, -30),
      IncidentTime: '02:30',
      PoliceReportFiled: 'true',
      PoliceReportNumber: 'BAD12345',
      PoliceStationName: 'Unknown Station',
      PoliceReportDocument: pdf('police.pdf'),
    })
    const user = userEvent.setup()
    render(<DemoInbox backend={backend} />)
    await user.click(screen.getByRole('button', { name: /High-risk claim CLM-2026-000013 \(score 100\)/ }))
    const message = screen.getByRole('article', { name: 'Message' })
    expect(message).toHaveTextContent('Anika Verma <investigator.demo@example.test>')
    expect(message).toHaveTextContent('FD006 Invalid Police Report')
  })
})

describe('browser demo wired into the app', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('MODE', 'demo')
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    window.localStorage.clear()
  })

  it('answers requests from the in-browser backend and reports problems like the API', async () => {
    const { ApiRequestError, request } = await import('../api/client')
    const policies = await request<{ policyNumber: string }[]>('/api/policies')
    expect(policies).toHaveLength(11)
    const failure = await request('/api/otp/send', { method: 'POST', body: JSON.stringify({ email: 'bad' }) }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiRequestError)
    expect((failure as ApiError).fieldErrors.Email).toEqual(['Enter a valid email address.'])
    const missing = await request('/api/claims/999/resolve', { method: 'POST', body: JSON.stringify({ outcome: 'Approved', notes: 'x' }) }).catch((error: unknown) => error)
    expect((missing as ApiError).status).toBe(404)
    expect((missing as ApiError).message).toBe('Claim not found.')
    await expect(request('/api/health')).resolves.toEqual({ status: 'ok' })
  })

  it('shows the banner, the seeded queue and a working Demo inbox', async () => {
    const { default: App } = await import('../App')
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Claims queue')
    expect(screen.getByRole('complementary', { name: 'Browser demo notice' })).toBeInTheDocument()
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows).toHaveLength(12)
    expect(within(rows[0]).getByText('100')).toBeInTheDocument()
    expect(screen.getByText('Showing 12 claims')).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: /File a claim/ })[0])
    await user.type(screen.getByLabelText(/Claimant email/), 'isha.claimant@example.com')
    await user.click(screen.getByRole('button', { name: 'Send verification code' }))
    expect(await screen.findByText(/Open the Demo inbox in the top bar to read it\./)).toBeInTheDocument()
    expect(screen.getByText('Demo emails appear in the Demo inbox.', { exact: false })).toBeInTheDocument()

    const nav = screen.getByRole('button', { name: /Demo inbox/ })
    expect(within(nav).getByLabelText('1 unread')).toBeInTheDocument()
    await user.click(nav)
    await user.click(await screen.findByRole('button', { name: /Your claim submission code/ }))
    await waitFor(() => expect(screen.getByRole('article', { name: 'Message' })).toHaveTextContent(/one-time code is \d{6}/))
    expect(within(nav).queryByLabelText(/unread/)).toBeNull()

    // Reading the code must not wipe the half-filled claim.
    await user.click(screen.getAllByRole('button', { name: /File a claim/ })[0])
    expect(screen.getByLabelText(/Claimant email/)).toHaveValue('isha.claimant@example.com')
  })

  it('moves a claim through the investigator actions and restores the sample data on reset', async () => {
    const { default: App } = await import('../App')
    const user = userEvent.setup()
    render(<App />)
    await screen.findByText('Claims queue')
    const theftRow = () => screen.getAllByRole('row').find((row) => row.textContent?.includes('AU1234567890') && row.textContent.includes('Vehicle Theft'))!
    expect(within(theftRow()).getByText('Submitted')).toBeInTheDocument()

    await user.click(theftRow())
    await user.click(await screen.findByRole('button', { name: 'Start investigation' }))
    expect(await screen.findByText('Claim moved to under investigation.')).toBeInTheDocument()
    await waitFor(() => expect(within(theftRow()).getByText('Under investigation')).toBeInTheDocument())
    expect(screen.getByText('Submitted → Under investigation')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reset synthetic demo data' }))
    await user.click(screen.getByRole('button', { name: 'Yes, reset data' }))
    expect(await screen.findByText('Sample claims restored and the Demo inbox cleared.')).toBeInTheDocument()
    await waitFor(() => expect(within(theftRow()).getByText('Submitted')).toBeInTheDocument())
  })
})

import { vi } from 'vitest'
import type { ClaimDetail, ClaimSummary, Dashboard, Investigator, Policy } from '../types'

export const autoPolicy: Policy = {
  policyNumber: 'AUTO123456789',
  policyType: 'Auto',
  policyholderName: 'Asha Verma',
  insuredPersonName: 'Asha Verma',
  coveredAssetIdentifier: 'MH12AB1234',
  startDate: '2020-01-01',
  endDate: '2099-12-31',
  sumInsured: 500000,
  allowedClaimTypes: ['Accident', 'Theft'],
}

export const healthPolicy: Policy = {
  policyNumber: 'HLTH123456789',
  policyType: 'Health',
  policyholderName: 'Ravi Nair',
  insuredPersonName: 'Ravi Nair',
  coveredAssetIdentifier: 'HLTH-1',
  startDate: '2020-01-01',
  endDate: '2099-12-31',
  sumInsured: 300000,
  allowedClaimTypes: ['Medical'],
}

export const investigators: Investigator[] = [
  { id: 1, fullName: 'Anil Rao', email: 'anil@example.com', username: 'arao' },
  { id: 2, fullName: 'Meera Iyer', email: 'meera@example.com' },
]

export function makeSummary(overrides: Partial<ClaimSummary> = {}): ClaimSummary {
  return {
    id: 1,
    reference: 'CLM-0001',
    policyNumber: autoPolicy.policyNumber,
    policyType: 'Auto',
    claimType: 'Accident',
    natureOfClaim: 'Accident',
    claimantName: 'Asha Verma',
    incidentLocation: 'Pune',
    incidentDate: '2024-03-10',
    incidentTime: '14:30:00',
    submittedAt: '2024-03-12T10:00:00Z',
    fraudScore: 82,
    status: 'QueuedForInvestigation',
    resolutionOutcome: null,
    investigatorName: null,
    alertStatus: 'Queued for delivery',
    flags: [{ ruleId: 'FD001', weight: 0.9, reason: 'Duplicate claim', isCleared: false, severity: 'high', action: 'flag_for_manual_review' }],
    ...overrides,
  }
}

export function makeDetail(summaryOverrides: Partial<ClaimSummary> = {}, overrides: Partial<ClaimDetail> = {}): ClaimDetail {
  return {
    summary: makeSummary(summaryOverrides),
    incidentDescription: 'Car was hit from behind at a signal.',
    requestedAmount: 120000,
    sumInsured: 500000,
    policyholderName: 'Asha Verma',
    insuredPersonName: 'Asha Verma',
    claimantEmail: 'asha@example.com',
    claimantPhone: '9876543210',
    claimantRelationship: 'Self',
    lateFilingReason: null,
    lateJustificationAccepted: false,
    resolutionNotes: null,
    documents: [{ id: 5, purpose: 'PoliceReport', originalFileName: 'fir.pdf', contentType: 'application/pdf', sizeBytes: 2048, uploadedAt: '2024-03-12T10:00:00Z' }],
    duplicateAttempts: [],
    ...overrides,
  }
}

export const dashboard: Dashboard = {
  totalClaims: 2,
  highRiskClaims: 1,
  openInvestigations: 2,
  averageScore: 55,
  recentClaims: [],
}

type Handler = (request: { url: string; method: string; body: BodyInit | null | undefined; headers: Headers }) => { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }>

/** Stub global fetch with a `METHOD /path` -> handler table. Unknown routes return 404. */
export function mockApi(routes: Record<string, Handler | unknown>) {
  const calls: { key: string; body: BodyInit | null | undefined; headers: Headers }[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.split('?')[0]
    const key = `${method} ${path}`
    const headers = new Headers(init?.headers)
    calls.push({ key, body: init?.body, headers })
    const route = routes[key]
    if (route === undefined) return new Response(JSON.stringify({ message: `No route ${key}` }), { status: 404 })
    const isResult = typeof route === 'object' && route !== null && 'status' in route && 'body' in route
    const result: { status?: number; body?: unknown } =
      typeof route === 'function'
        ? await (route as Handler)({ url, method, body: init?.body, headers })
        : isResult
          ? (route as { status?: number; body?: unknown })
          : { body: route }
    const status = result.status ?? 200
    if (status === 204) return new Response(null, { status })
    return new Response(JSON.stringify(result.body ?? {}), { status, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, calls }
}

import { createDemoBackend, type DemoBackend } from '../demo/backend'
import { addDays, insurerDate } from '../demo/dates'

/** 2026-12-02 12:00 in Asia/Kolkata. */
export const NOW = Date.UTC(2026, 11, 2, 6, 30)
export const TODAY = insurerDate(NOW)

export type Harness = { backend: DemoBackend; advance: (ms: number) => void; setNow: (value: number) => void }

export function makeBackend(options: Parameters<typeof createDemoBackend>[0] = {}): Harness {
  let current = NOW
  const backend = createDemoBackend({ storage: null, now: () => current, generateCode: () => '123456', reviewQueueUrl: () => 'http://demo.test/', ...options })
  return { backend, advance: (ms) => void (current += ms), setNow: (value) => void (current = value) }
}

/** A file that reports the given size without allocating it. */
export const sizedFile = (name: string, size: number) =>
  Object.defineProperty(new File(['x'], name, { type: 'application/pdf' }), 'size', { value: size })

export const pdf = (name = 'evidence.pdf', content = 'demo') => new File([content], name, { type: 'application/pdf' })

export const get = (backend: DemoBackend, path: string) => backend.request(path)
export const post = (backend: DemoBackend, path: string, body?: unknown) =>
  backend.request(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })

export type FormOverrides = Record<string, string | File | File[] | null>

/** A valid Auto claim on AU1234567895 for a date 25 days ago; any field can be replaced or removed with null. */
export function claimForm(overrides: FormOverrides = {}): FormData {
  const defaults: FormOverrides = {
    PolicyNumber: 'AU1234567895',
    PolicyType: 'Auto',
    ClaimType: 'Accident / Collision',
    NatureOfClaim: 'Accident',
    IncidentDate: addDays(TODAY, -25),
    IncidentTime: '12:00',
    IncidentLocation: 'Pune',
    IncidentDescription: 'The car was hit from behind at a junction.',
    RequestedAmount: '50000',
    ThirdPartyInvolved: 'false',
    PoliceReportFiled: 'false',
    InjuryOrDeathInvolved: 'false',
    DriverLicenseNumber: 'DL1234567',
    VehicleRegistration: 'MH12AB1234',
    ClaimantIsPolicyholder: 'true',
    ClaimantEmail: 'isha.claimant@example.com',
    ClaimantPhone: '9876543216',
    AccuracyConfirmed: 'true',
    DataSharingConsent: 'true',
    DriverLicenseDocument: pdf('licence.pdf'),
    VehicleRegistrationDocument: pdf('registration.pdf'),
  }
  const merged = { ...defaults, ...overrides }
  const data = new FormData()
  for (const [key, value] of Object.entries(merged)) {
    if (value === null) continue
    if (Array.isArray(value)) value.forEach((file) => data.append(key, file))
    else data.append(key, value)
  }
  return data
}

/** Requests a code for the claimant email and returns it from the demo inbox, as a person would. */
export async function requestCode(backend: DemoBackend, email = 'isha.claimant@example.com') {
  const response = await post(backend, '/api/otp/send', { email })
  if (response.status !== 200) throw new Error(`OTP request failed with ${response.status}`)
  const message = backend.inbox().find((item) => item.kind === 'otp' && item.to === email)!
  return /one-time code is (\d{6})/.exec(message.body)![1]
}

export async function submit(backend: DemoBackend, overrides: FormOverrides = {}, options: { otp?: boolean } = {}) {
  const email = typeof overrides.ClaimantEmail === 'string' ? overrides.ClaimantEmail : 'isha.claimant@example.com'
  const code = options.otp === false ? null : await requestCode(backend, email)
  const form = claimForm({ ...(code ? { OtpCode: code } : {}), ...overrides })
  return backend.request('/api/claims', { method: 'POST', body: form })
}

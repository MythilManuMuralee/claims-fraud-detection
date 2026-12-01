import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { autoPolicy, healthPolicy, mockApi } from '../test/fixtures'
import ClaimForm from './ClaimForm'

type User = ReturnType<typeof userEvent.setup>

const el = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T
const pdf = (name: string) => new File(['x'], name, { type: 'application/pdf' })

function setup() {
  const onSubmitted = vi.fn()
  const onBack = vi.fn()
  const user = userEvent.setup()
  render(<ClaimForm policies={[autoPolicy, healthPolicy]} onBack={onBack} onSubmitted={onSubmitted} />)
  return { user, onSubmitted, onBack }
}

async function fillCommon(user: User, policy: 'auto' | 'health') {
  if (policy === 'health') await user.selectOptions(el('PolicyNumber'), healthPolicy.policyNumber)
  await user.selectOptions(el('ClaimType'), policy === 'auto' ? 'Accident' : 'Medical')
  await user.selectOptions(el('NatureOfClaim'), policy === 'auto' ? 'Accident' : 'Medical')
  fireEvent.change(el('IncidentDate'), { target: { value: '2024-03-10' } })
  fireEvent.change(el('IncidentTime'), { target: { value: '14:30' } })
  await user.type(el('IncidentLocation'), 'Pune')
  await user.type(el('IncidentDescription'), 'Car was hit from behind at a signal.')
  await user.type(el('RequestedAmount'), '120000')
  await user.type(el('ClaimantEmail'), 'asha@example.com')
  await user.type(el('ClaimantPhone'), '9876543210')
  if (policy === 'auto') {
    await user.type(el('DriverLicenseNumber'), 'DL0420110012345')
    await user.upload(el('DriverLicenseDocument'), pdf('licence.pdf'))
    await user.upload(el('VehicleRegistrationDocument'), pdf('rc.pdf'))
  }
  await user.type(el('OtpCode'), '123456')
  await user.click(el('AccuracyConfirmed'))
  await user.click(el('DataSharingConsent'))
}

const submit = (user: User) => user.click(screen.getByRole('button', { name: /submit claim/i }))

describe('ClaimForm conditional fields', () => {
  it('shows third-party fields only when involved and marks them required', async () => {
    const { user } = setup()
    expect(el('ThirdPartyName')).toBeNull()
    await user.click(el('ThirdPartyInvolved'))
    expect(el('ThirdPartyName')).toBeInTheDocument()
    expect(document.querySelector('label[for="ThirdPartyName"] .required-mark')).toBeInTheDocument()
    expect(document.querySelector('label[for="ThirdPartyContact"] .required-mark')).toBeInTheDocument()
    await user.click(el('ThirdPartyInvolved'))
    expect(el('ThirdPartyName')).toBeNull()
    expect(el('ThirdPartyContact')).toBeNull()
  })

  it('shows police report fields and a required document only when filed', async () => {
    const { user } = setup()
    expect(el('PoliceReportNumber')).toBeNull()
    expect(document.querySelector('label[for="PoliceReportDocument"] .required-mark')).toBeNull()
    await user.click(el('PoliceReportFiled'))
    expect(el('PoliceReportNumber')).toBeInTheDocument()
    expect(el('PoliceStationName')).toBeInTheDocument()
    expect(document.querySelector('label[for="PoliceReportDocument"] .required-mark')).toBeInTheDocument()
  })

  it('shows injury fields and medical evidence only when injury is involved', async () => {
    const { user } = setup()
    expect(el('InjuredPersonName')).toBeNull()
    expect(el('MedicalEvidenceDocument')).toBeNull()
    await user.click(el('InjuryOrDeathInvolved'))
    expect(el('InjuredPersonName')).toBeInTheDocument()
    expect(el('InjuryType')).toBeInTheDocument()
    expect(el('MedicalEvidenceDocument')).toBeInTheDocument()
  })

  it('shows claimant and authorization fields only when not the policyholder', async () => {
    const { user } = setup()
    expect(el('ClaimantName')).toBeNull()
    expect(el('AuthorizationDocument')).toBeNull()
    await user.click(el('ClaimantIsPolicyholder'))
    expect(el('ClaimantName')).toBeInTheDocument()
    expect(el('ClaimantRelationship')).toBeInTheDocument()
    expect(el('AuthorizationDocument')).toBeInTheDocument()
    await user.click(el('ClaimantIsPolicyholder'))
    expect(el('ClaimantName')).toBeNull()
  })

  it('shows auto documents only for auto policies and prefills the registration', async () => {
    const { user } = setup()
    expect(el('DriverLicenseDocument')).toBeInTheDocument()
    expect(el('VehicleRegistrationDocument')).toBeInTheDocument()
    expect(el('VehicleRegistration')).toHaveValue('MH12AB1234')
    await user.selectOptions(el('PolicyNumber'), healthPolicy.policyNumber)
    expect(el('DriverLicenseDocument')).toBeNull()
    expect(el('DriverLicenseNumber')).toBeNull()
    expect(within(el('ClaimType')).getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose category', 'Medical'])
  })

  it('shows chosen filenames', async () => {
    const { user } = setup()
    await user.upload(el('DriverLicenseDocument'), pdf('licence.pdf'))
    expect(screen.getByText('licence.pdf')).toBeInTheDocument()
    await user.upload(el('OtherDocuments'), [pdf('a.pdf'), pdf('b.pdf')])
    expect(screen.getByText('a.pdf')).toBeInTheDocument()
    expect(screen.getByText('b.pdf')).toBeInTheDocument()
  })

  it('limits the incident date to before today in local time', () => {
    setup()
    expect(el('IncidentDate').getAttribute('max')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('goes back when asked', async () => {
    const { user, onBack } = setup()
    await user.click(screen.getByRole('button', { name: /back to queue/i }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onBack).toHaveBeenCalledTimes(2)
  })
})

describe('ClaimForm client validation', () => {
  it('shows custom messages per field and a summary without calling the server', async () => {
    const { fetchMock } = mockApi({})
    const { user } = setup()
    await submit(user)
    expect(el('ClaimantPhone-error')).toHaveTextContent('Enter a valid mobile number.')
    expect(el('ClaimantEmail-error')).toHaveTextContent('Enter a valid email address.')
    expect(el('IncidentDescription-error')).toHaveTextContent('Please provide a valid, detailed description of the incident.')
    expect(el('AccuracyConfirmed-error')).toHaveTextContent('You must accept the declaration to proceed.')
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(/Please fix \d+ fields/)
    expect(within(alert).getByRole('button', { name: 'Claimant phone' })).toBeInTheDocument()
    expect(el('ClaimantPhone')).toHaveAttribute('aria-invalid', 'true')
    expect(fetchMock).not.toHaveBeenCalled()
    await user.click(within(alert).getByRole('button', { name: 'Claimant phone' }))
    expect(el('ClaimantPhone')).toHaveFocus()
  })

  it('rejects repeated-digit phone numbers and requires third-party details when involved', async () => {
    const { fetchMock } = mockApi({})
    const { user } = setup()
    await fillCommon(user, 'auto')
    await user.clear(el('ClaimantPhone'))
    await user.type(el('ClaimantPhone'), '9999999999')
    await user.click(el('ThirdPartyInvolved'))
    await submit(user)
    expect(el('ClaimantPhone-error')).toHaveTextContent('Enter a valid mobile number.')
    expect(el('ThirdPartyName-error')).toHaveTextContent('Please enter third party details.')
    expect(el('PoliceReportFiled-error')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('validates police report fields', async () => {
    mockApi({})
    const { user } = setup()
    await user.click(el('PoliceReportFiled'))
    await user.type(el('PoliceReportNumber'), 'ab')
    await user.type(el('PoliceStationName'), 'x1')
    await submit(user)
    expect(el('PoliceReportNumber-error')).toHaveTextContent('Invalid police report number.')
    expect(el('PoliceStationName-error')).toHaveTextContent('Invalid police station name.')
    expect(el('PoliceReportDocument-error')).toBeInTheDocument()
  })
})

describe('ClaimForm submission', () => {
  it('submits, omits third-party fields, announces success and resets all state', async () => {
    const { calls } = mockApi({
      'GET /api/antiforgery/token': { requestToken: 'csrf-1' },
      'POST /api/claims': { status: 201, body: { id: 9, reference: 'CLM-0009', receiptEmailSent: true } },
    })
    const { user, onSubmitted } = setup()
    await user.click(el('PoliceReportFiled'))
    await user.type(el('PoliceReportNumber'), 'FIR12345')
    await user.type(el('PoliceStationName'), 'Central')
    await user.upload(el('PoliceReportDocument'), pdf('fir.pdf'))
    await user.click(el('InjuryOrDeathInvolved'))
    await user.type(el('InjuredPersonName'), 'Asha')
    await user.type(el('InjuryType'), 'Fracture')
    await user.upload(el('MedicalEvidenceDocument'), pdf('bill.pdf'))
    await user.click(el('ClaimantIsPolicyholder'))
    await user.type(el('ClaimantName'), 'Ravi Kumar')
    await user.selectOptions(el('ClaimantRelationship'), 'Spouse')
    await user.upload(el('AuthorizationDocument'), pdf('auth.pdf'))
    await fillCommon(user, 'auto')
    await submit(user)

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    expect(onSubmitted.mock.calls[0][0]).toContain('CLM-0009')
    expect(onSubmitted.mock.calls[0][0]).toContain('confirmation email was sent')

    const post = calls.find((call) => call.key === 'POST /api/claims')!
    expect(post.headers.get('X-CSRF-TOKEN')).toBe('csrf-1')
    const body = post.body as FormData
    expect(body.get('PolicyType')).toBe('Auto')
    expect(body.get('PolicyNumber')).toBe(autoPolicy.policyNumber)
    expect(body.get('ThirdPartyInvolved')).toBe('false')
    expect(body.get('PoliceReportFiled')).toBe('true')
    expect(body.get('ClaimantIsPolicyholder')).toBe('false')
    expect(body.has('ThirdPartyName')).toBe(false)
    expect(body.get('PoliceReportDocument')).toBeInstanceOf(File)

    // Every piece of state is reset, not just the DOM inputs.
    expect(el('PolicyNumber')).toHaveValue(autoPolicy.policyNumber)
    expect(el('PoliceReportFiled')).not.toBeChecked()
    expect(el('PoliceReportNumber')).toBeNull()
    expect(el('InjuryOrDeathInvolved')).not.toBeChecked()
    expect(el('MedicalEvidenceDocument')).toBeNull()
    expect(el('ClaimantIsPolicyholder')).toBeChecked()
    expect(el('ClaimantName')).toBeNull()
    expect(el('IncidentLocation')).toHaveValue('')
    expect(screen.queryByText('fir.pdf')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /send verification code/i })).toBeInTheDocument()
  })

  it('lets a different claimant submit without an authorisation document and explains the consequence', async () => {
    const { calls } = mockApi({
      'GET /api/antiforgery/token': { requestToken: 't' },
      'POST /api/claims': { status: 201, body: { reference: 'CLM-0011', receiptEmailSent: true } },
    })
    const { user, onSubmitted } = setup()
    await user.click(el('ClaimantIsPolicyholder'))
    expect(screen.getByText('Optional. Without an authorisation document the claim is flagged for identity verification.')).toBeInTheDocument()
    expect(document.querySelector('label[for="AuthorizationDocument"] .required-mark')).toBeNull()
    await user.type(el('ClaimantName'), 'Ravi Kumar')
    await user.selectOptions(el('ClaimantRelationship'), 'Other')
    await fillCommon(user, 'auto')
    await submit(user)
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    const body = calls.find((call) => call.key === 'POST /api/claims')!.body as FormData
    expect(body.get('AuthorizationDocument')).toBeInstanceOf(File)
    expect((body.get('AuthorizationDocument') as File).size).toBe(0)
  })

  it('describes the late-filing reason as optional and reviewed by an investigator', () => {
    setup()
    expect(screen.getByText('Reason for late filing (if more than 60 days after the incident). An investigator reviews it before the late-filing flag is cleared.')).toBeInTheDocument()
    expect(document.querySelector('label[for="LateFilingReason"] .required-mark')).toBeNull()
  })

  it('submits a health claim and reports an unsent confirmation email', async () => {
    mockApi({
      'GET /api/antiforgery/token': { requestToken: 't' },
      'POST /api/claims': { status: 201, body: { reference: 'CLM-0010', receiptEmailSent: false } },
    })
    const { user, onSubmitted } = setup()
    await fillCommon(user, 'health')
    await submit(user)
    await waitFor(() => expect(onSubmitted).toHaveBeenCalled())
    expect(onSubmitted.mock.calls[0][0]).toContain('could not be sent')
  })

  it('maps server validation errors to fields case-insensitively and lists them', async () => {
    mockApi({
      'GET /api/antiforgery/token': { requestToken: 't' },
      'POST /api/claims': {
        status: 400,
        body: {
          title: 'One or more validation errors occurred.',
          errors: {
            claimantphone: ['Server says phone is bad.'],
            PolicyType: ['Policy type does not match the selected policy.'],
            IncidentDate: ['Incident date must be in the past.'],
            Mystery: ['Something unmapped.'],
          },
        },
      },
    })
    const { user, onSubmitted } = setup()
    await fillCommon(user, 'auto')
    await submit(user)
    await waitFor(() => expect(el('ClaimantPhone-error')).toHaveTextContent('Server says phone is bad.'))
    expect(el('IncidentDate-error')).toHaveTextContent('Incident date must be in the past.')
    expect(el('PolicyNumber-error')).toHaveTextContent('Policy type does not match')
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Something unmapped.')
    expect(within(alert).getByRole('button', { name: 'Incident date' })).toBeInTheDocument()
    expect(onSubmitted).not.toHaveBeenCalled()
    // The submit button is usable again after the failure.
    expect(screen.getByRole('button', { name: /submit claim/i })).toBeEnabled()
  })

  it('shows a plain banner for non-field server errors', async () => {
    mockApi({
      'GET /api/antiforgery/token': { requestToken: 't' },
      'POST /api/claims': { status: 409, body: { message: 'An active claim already exists for this incident.' } },
    })
    const { user } = setup()
    await fillCommon(user, 'auto')
    await submit(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('An active claim already exists')
  })

  it('shows the fallback message when the request itself fails', async () => {
    vi.stubGlobal('fetch', () => Promise.reject('network down'))
    const { user } = setup()
    await fillCommon(user, 'auto')
    await submit(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Claim submission failed.')
  })
})

describe('ClaimForm verification code', () => {
  it('requires a valid email before sending', async () => {
    const { fetchMock } = mockApi({})
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: /send verification code/i }))
    expect(el('ClaimantEmail-error')).toHaveTextContent('Enter a valid email address.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends the code and confirms', async () => {
    const { calls } = mockApi({ 'POST /api/otp/send': { message: 'sent' } })
    const { user } = setup()
    await user.type(el('ClaimantEmail'), 'asha@example.com')
    await user.click(screen.getByRole('button', { name: /send verification code/i }))
    expect(await screen.findByRole('status')).toHaveTextContent('Verification code sent')
    expect(JSON.parse(calls[0].body as string)).toEqual({ email: 'asha@example.com' })
    expect(screen.getByRole('button', { name: /send a new code/i })).toBeInTheDocument()
  })

  it('maps server errors for the email and handles generic failures', async () => {
    let attempt = 0
    mockApi({
      'POST /api/otp/send': () => {
        attempt += 1
        return attempt === 1
          ? { status: 400, body: { errors: { Email: ['Mail rejected.'] } } }
          : { status: 500, body: { detail: 'Mail server offline.' } }
      },
    })
    const { user } = setup()
    await user.type(el('ClaimantEmail'), 'asha@example.com')
    const send = screen.getByRole('button', { name: /send verification code/i })
    await user.click(send)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Please fix'))
    await user.click(send)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Mail server offline.'))
  })
})

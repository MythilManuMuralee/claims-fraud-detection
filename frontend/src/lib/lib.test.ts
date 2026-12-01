import { describe, expect, it } from 'vitest'
import { formatBytes, formatDate, formatDateTime, formatTime, humanizeAction, humanizeStatus, localDateString, naturesFor } from './format'
import { isMeaningfulDescription, isValidEmail, mapServerErrors, resolveFieldName, summarizeErrors, validateClaim, type FormValues, type ValidationContext } from './validation'
import { autoPolicy, healthPolicy } from '../test/fixtures'

const context = (overrides: Partial<ValidationContext> = {}): ValidationContext => ({
  policy: autoPolicy,
  today: '2025-06-15',
  claimantIsPolicyholder: true,
  thirdPartyInvolved: false,
  policeReportFiled: false,
  injuryInvolved: false,
  files: {
    DriverLicenseDocument: [new File(['x'], 'dl.pdf')],
    VehicleRegistrationDocument: [new File(['x'], 'rc.png')],
  },
  ...overrides,
})

const valid: FormValues = {
  PolicyNumber: autoPolicy.policyNumber,
  ClaimType: 'Accident',
  NatureOfClaim: 'Accident',
  IncidentDate: '2025-06-01',
  IncidentTime: '14:30',
  IncidentLocation: 'Pune',
  IncidentDescription: 'Car was hit from behind at a signal.',
  RequestedAmount: '1000',
  DriverLicenseNumber: 'DL1',
  VehicleRegistration: 'MH12',
  ClaimantEmail: 'a@b.co',
  ClaimantPhone: '9876543210',
  OtpCode: '123456',
  AccuracyConfirmed: 'true',
  DataSharingConsent: 'true',
}

describe('format helpers', () => {
  it('humanises status and action names', () => {
    expect(humanizeStatus('UnderInvestigation')).toBe('Under investigation')
    expect(humanizeStatus('QueuedForInvestigation')).toBe('Queued for investigation')
    expect(humanizeStatus('AwaitingInformation')).toBe('Awaiting information')
    expect(humanizeStatus('Resolved')).toBe('Resolved')
    expect(humanizeStatus('Submitted')).toBe('Submitted')
    expect(humanizeAction('flag_for_fraud')).toBe('Flag for fraud')
    expect(humanizeAction('flag_for_manual_review')).toBe('Flag for manual review')
  })

  it('formats local dates with an offset', () => {
    expect(localDateString(new Date(2025, 0, 1))).toBe('2025-01-01')
    expect(localDateString(new Date(2025, 0, 1), -1)).toBe('2024-12-31')
    expect(localDateString()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('reduces times to HH:mm', () => {
    expect(formatTime('14:30:00')).toBe('14:30')
    expect(formatTime('9:05')).toBe('09:05')
    expect(formatTime('late')).toBe('late')
    expect(formatTime(null)).toBe('')
  })

  it('formats dates, bytes and natures', () => {
    expect(formatDate('2024-03-10T00:00:00')).toContain('2024')
    expect(formatDateTime('2024-03-10T10:00:00Z')).toContain('2024')
    expect(formatBytes(10)).toBe('1 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
    expect(naturesFor('Auto')).toEqual(['Accident', 'Theft'])
    expect(naturesFor('Unknown')).toEqual([])
    expect(naturesFor()).toEqual([])
  })
})

describe('server error mapping', () => {
  it('resolves keys case-insensitively and ignores prefixes', () => {
    expect(resolveFieldName('claimantphone')).toBe('ClaimantPhone')
    expect(resolveFieldName('form.IncidentDate')).toBe('IncidentDate')
    expect(resolveFieldName('OtherDocuments[0]')).toBe('OtherDocuments')
    expect(resolveFieldName('PolicyType')).toBe('PolicyNumber')
    expect(resolveFieldName('Nope')).toBeUndefined()
  })

  it('splits mapped fields from general messages', () => {
    const { fields, general } = mapServerErrors({ POLICYNUMBER: ['a'], PolicyType: ['b'], Weird: ['c'] })
    expect(fields.PolicyNumber).toBe('a b')
    expect(general).toEqual(['c'])
    expect(summarizeErrors({ ClaimantPhone: 'x', Mystery: 'y' })).toEqual([
      { name: 'ClaimantPhone', label: 'Claimant phone', message: 'x' },
      { name: 'Mystery', label: 'Mystery', message: 'y' },
    ])
  })
})

describe('validateClaim', () => {
  it('accepts a valid auto claim', () => {
    expect(validateClaim(valid, context())).toEqual({})
  })

  it('applies the brief messages', () => {
    const errors = validateClaim(
      {
        ...valid,
        PolicyNumber: 'short',
        ClaimType: 'Medical',
        IncidentDate: '2025-06-15',
        IncidentTime: '25:99',
        IncidentLocation: 'Pune 123',
        IncidentDescription: 'ALL UPPERCASE TEXT HERE',
        RequestedAmount: '0',
        ClaimantEmail: 'nope',
        ClaimantPhone: '9999999999',
        OtpCode: '12',
        AccuracyConfirmed: 'false',
        DataSharingConsent: 'false',
      },
      context(),
    )
    expect(errors.PolicyNumber).toBe('Invalid or inactive policy number.')
    expect(errors.ClaimType).toBe('Selected claim type is not applicable for this policy.')
    expect(errors.IncidentDate).toBe('Incident date must be within the policy period and not in the future.')
    expect(errors.IncidentTime).toBe('Invalid time format. Use HH:mm.')
    expect(errors.IncidentLocation).toBe('Enter a valid location.')
    expect(errors.IncidentDescription).toBe('Please provide a valid, detailed description of the incident.')
    expect(errors.RequestedAmount).toBeDefined()
    expect(errors.ClaimantEmail).toBe('Enter a valid email address.')
    expect(errors.ClaimantPhone).toBe('Enter a valid mobile number.')
    expect(errors.OtpCode).toBeDefined()
    expect(errors.AccuracyConfirmed).toBe('You must accept the declaration to proceed.')
    expect(errors.DataSharingConsent).toBe('You must accept the declaration to proceed.')
  })

  it('rejects phones that do not start with 6-9', () => {
    expect(validateClaim({ ...valid, ClaimantPhone: '5876543210' }, context()).ClaimantPhone).toBeDefined()
  })

  it('checks incident date against the policy period', () => {
    const early = validateClaim({ ...valid, IncidentDate: '2019-01-01' }, context())
    expect(early.IncidentDate).toBeDefined()
    expect(validateClaim({ ...valid, IncidentDate: '' }, context()).IncidentDate).toBeDefined()
  })

  it('validates description length bounds', () => {
    expect(validateClaim({ ...valid, IncidentDescription: 'too short' }, context()).IncidentDescription).toBeDefined()
    expect(validateClaim({ ...valid, IncidentDescription: 'a'.repeat(501) }, context()).IncidentDescription).toBeDefined()
  })

  it('requires a meaningful description', () => {
    for (const text of ['aaaaaaaaaaaaaaaaaaaa', 'a a a a a a a a a a a a', 'test test test test test', 'incidentoccurredyesterdaynight']) {
      expect(validateClaim({ ...valid, IncidentDescription: text }, context()).IncidentDescription).toBe(
        'Please provide a valid, detailed description of the incident.',
      )
    }
    expect(isMeaningfulDescription('Car was hit from behind at a signal.')).toBe(true)
  })

  it('allows letters, spaces and . apostrophe hyphen in the location only', () => {
    for (const location of ["St. John's", 'Navi-Mumbai', 'Bengaluru Urban']) {
      expect(validateClaim({ ...valid, IncidentLocation: location }, context()).IncidentLocation).toBeUndefined()
    }
    for (const location of ['Pune1', 'A', '..', 'Pune, India']) {
      expect(validateClaim({ ...valid, IncidentLocation: location }, context()).IncidentLocation).toBe('Enter a valid location.')
    }
  })

  it('checks the email domain', () => {
    for (const email of ['asha@example.com', 'a@mail.example.co.in', 'a@b.co']) expect(isValidEmail(email)).toBe(true)
    for (const email of ['', 'asha', 'asha@localhost', 'asha@example.c', 'asha@exa..mple.com', 'asha@.example.com', 'as..ha@example.com', 'asha@mailinator.com', 'asha@inbox.Mailinator.com']) {
      expect(isValidEmail(email)).toBe(false)
    }
    expect(validateClaim({ ...valid, ClaimantEmail: 'asha@yopmail.com' }, context()).ClaimantEmail).toBe('Enter a valid email address.')
  })

  it('uses the mandatory message for blank police report details', () => {
    const errors = validateClaim({ ...valid, PoliceReportNumber: '', PoliceStationName: '' }, context({ policeReportFiled: true }))
    expect(errors.PoliceReportNumber).toBe("Police report details are mandatory if you selected 'Yes'.")
    expect(errors.PoliceStationName).toBe("Police report details are mandatory if you selected 'Yes'.")
  })

  it('validates GPS and age', () => {
    expect(validateClaim({ ...valid, GpsLatitude: '10' }, context()).GpsLatitude).toContain('both')
    expect(validateClaim({ ...valid, GpsLatitude: '95', GpsLongitude: '10' }, context()).GpsLatitude).toContain('range')
    expect(validateClaim({ ...valid, GpsLatitude: '18', GpsLongitude: '73' }, context()).GpsLatitude).toBeUndefined()
    expect(validateClaim({ ...valid, InjuredPersonAge: '150' }, context()).InjuredPersonAge).toBeDefined()
    expect(validateClaim({ ...valid, InjuredPersonAge: 'x' }, context()).InjuredPersonAge).toBeDefined()
  })

  it('requires third-party details and a police report when a third party is involved', () => {
    const errors = validateClaim(valid, context({ thirdPartyInvolved: true }))
    expect(errors.ThirdPartyName).toBe('Please enter third party details.')
    expect(errors.ThirdPartyContact).toBe('Please enter third party details.')
    expect(errors.PoliceReportFiled).toBeDefined()
  })

  it('validates police report details', () => {
    const errors = validateClaim({ ...valid, PoliceReportNumber: 'ab', PoliceStationName: 'Ab' }, context({ policeReportFiled: true }))
    expect(errors.PoliceReportNumber).toBe('Invalid police report number.')
    expect(errors.PoliceStationName).toBe('Invalid police station name.')
    expect(errors.PoliceReportDocument).toBeDefined()
    expect(validateClaim({ ...valid, PoliceReportNumber: 'AB123', PoliceStationName: 'Central' }, context({ policeReportFiled: true, files: { ...context().files, PoliceReportDocument: [new File(['x'], 'r.pdf')] } }))).toEqual({})
  })

  it('requires injury details and medical evidence', () => {
    const errors = validateClaim(valid, context({ injuryInvolved: true }))
    expect(errors.InjuredPersonName).toBe('Injury details are required.')
    expect(errors.InjuryType).toBe('Injury details are required.')
    expect(errors.MedicalEvidenceDocument).toBeDefined()
  })

  it('validates a claimant who is not the policyholder', () => {
    const errors = validateClaim({ ...valid, ClaimantName: 'R2D2', ClaimantRelationship: 'Self' }, context({ claimantIsPolicyholder: false }))
    expect(errors.ClaimantName).toBe('Enter a valid name without numbers or symbols.')
    expect(errors.ClaimantRelationship).toBe('Select a valid relationship.')
    expect(errors.AuthorizationDocument).toBeUndefined()
  })

  it('requires auto-only fields and documents for auto policies only', () => {
    const errors = validateClaim({ ...valid, DriverLicenseNumber: '', VehicleRegistration: '' }, context({ files: {} }))
    expect(errors.DriverLicenseNumber).toBeDefined()
    expect(errors.VehicleRegistration).toBeDefined()
    expect(errors.DriverLicenseDocument).toBeDefined()
    expect(errors.VehicleRegistrationDocument).toBeDefined()
    const health = validateClaim({ ...valid, ClaimType: 'Medical', DriverLicenseNumber: '', VehicleRegistration: '' }, context({ policy: healthPolicy, files: {} }))
    expect(health.DriverLicenseNumber).toBeUndefined()
    expect(health.DriverLicenseDocument).toBeUndefined()
  })

  it('checks file type and size', () => {
    const big = new File([new Uint8Array(11 * 1024 * 1024)], 'big.pdf')
    const errors = validateClaim(valid, context({ files: { DriverLicenseDocument: [new File(['x'], 'dl.exe')], VehicleRegistrationDocument: [big], OtherDocuments: [new File(['x'], 'a.txt')] } }))
    expect(errors.DriverLicenseDocument).toBe('Upload a PDF, PNG or JPEG file.')
    expect(errors.VehicleRegistrationDocument).toBe('Each file must be 10 MB or smaller.')
    expect(errors.OtherDocuments).toBeDefined()
  })

  it('flags a missing policy', () => {
    expect(validateClaim(valid, context({ policy: undefined })).PolicyNumber).toBeDefined()
  })
})

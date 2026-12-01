import { isMeaningfulDescription, isValidEmail } from '../lib/validation'
import { isRealDate } from './dates'
import type { DemoPolicy, DemoPolicyholder } from './state'

/** Error messages taken verbatim from the brief's validation table (ValidationMessages in ClaimFormValidator.cs). */
export const ValidationMessages = {
  PolicyNumber: 'Invalid or inactive policy number.',
  PolicyType: 'Policy type mismatch with selected policy.',
  ClaimType: 'Selected claim type is not applicable for this policy.',
  IncidentDate: 'Incident date must be within the policy period and not in the future.',
  IncidentTime: 'Invalid time format. Use HH:mm.',
  Location: 'Enter a valid location.',
  Description: 'Please provide a valid, detailed description of the incident.',
  ThirdParty: 'Please enter third party details.',
  PoliceReportDetails: "Police report details are mandatory if you selected 'Yes'.",
  PoliceReportNumber: 'Invalid police report number.',
  PoliceStation: 'Invalid police station name.',
  Injury: 'Injury details are required.',
  ClaimantName: 'Enter a valid name without numbers or symbols.',
  Relationship: 'Select a valid relationship.',
  Email: 'Enter a valid email address.',
  Phone: 'Enter a valid mobile number.',
  Declaration: 'You must accept the declaration to proceed.',
  OtpInvalid: 'Enter the current one-time code sent to the claimant email.',
  OtpTooManyAttempts: 'Too many incorrect attempts. Request a new code.',
} as const

export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_REQUEST_BYTES = 30 * 1024 * 1024
export const TOO_LARGE_MESSAGE =
  'The uploaded files are too large. Each file must be 10 MB or less and the total upload must stay under 30 MB.'
/** The decimal(18,2) column holds up to 9,999,999,999,999,999.99, which is 1e16 once rounded to a double. */
const AMOUNT_LIMIT = 1e16

/** The submitted fields, as strings, the way an ASP.NET form post delivers them. */
export type FormFields = Record<string, string | undefined>
/** A file chosen in the browser. Only its name, type and size are kept; the bytes are never stored. */
export type FileInfo = { name: string; size: number; type: string }
export type FormFiles = Record<string, FileInfo[]>

export type ValidatedClaim = {
  incidentDate: string
  incidentTime: string | null
  requestedAmount: number
  injuredPersonAge: number | null
  gpsLatitude: number | null
  gpsLongitude: number | null
}

const NATURES: Record<string, string[]> = {
  auto: ['accident', 'theft'],
  health: ['medical', 'accident'],
  home: ['property damage', 'theft', 'natural disaster'],
}
const RELATIONSHIPS = ['self', 'spouse', 'child', 'parent', 'other']
const SUPPORTED_TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }

export const flag = (value: string | undefined) => value?.trim().toLowerCase() === 'true'
const countLetters = (value: string) => (value.match(/\p{L}/gu) ?? []).length

function parseOptionalDecimal(value: string | undefined, field: string, add: (field: string, message: string) => void): number | null {
  if (!value?.trim()) return null
  const parsed = parseDecimal(value)
  if (parsed === null) {
    add(field, 'Enter a valid GPS coordinate.')
    return null
  }
  return parsed
}

/** decimal.TryParse with NumberStyles.Number and the invariant culture: sign, thousands separators and a decimal point. */
function parseDecimal(value: string | undefined): number | null {
  const text = (value ?? '').trim()
  if (!/^[+-]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/.test(text) || !/\d/.test(text)) return null
  return Number(text.replaceAll(',', ''))
}

export type PolicyView = DemoPolicy & { policyholder: DemoPolicyholder }

/** Port of ClaimFormValidator.Validate. `today` is the insurer-local date (yyyy-mm-dd). */
export function validateClaimForm(form: FormFields, policy: PolicyView, today: string) {
  const errors: Record<string, string[]> = {}
  const add = (field: string, message: string) => {
    ;(errors[field] ??= []).push(message)
  }
  const text = (name: string) => form[name]?.trim() ?? ''

  if (!/^[A-Za-z0-9]{10,15}$/.test(text('PolicyNumber')) || !policy.isActive || today < policy.startDate || today > policy.endDate) {
    add('PolicyNumber', ValidationMessages.PolicyNumber)
  }
  if (text('PolicyType').toLowerCase() !== policy.policyType.toLowerCase()) add('PolicyType', ValidationMessages.PolicyType)

  const claimType = text('ClaimType')
  if (!policy.allowedClaimTypes.some((type) => type.toLowerCase() === claimType.toLowerCase())) add('ClaimType', ValidationMessages.ClaimType)

  if (!NATURES[policy.policyType.toLowerCase()]?.includes(text('NatureOfClaim').toLowerCase())) {
    add('NatureOfClaim', 'Nature of claim is not allowed for the selected policy type.')
  }

  // Strictly before today; on or after the policy start date and on or before its end date.
  const incidentDate = text('IncidentDate')
  const dateOk = isRealDate(incidentDate)
  if (!dateOk || incidentDate >= today || incidentDate < policy.startDate || incidentDate > policy.endDate) {
    add('IncidentDate', ValidationMessages.IncidentDate)
  }

  let incidentTime: string | null = null
  if (text('IncidentTime')) {
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(text('IncidentTime'))) incidentTime = text('IncidentTime')
    else add('IncidentTime', ValidationMessages.IncidentTime)
  }

  const location = text('IncidentLocation')
  if (!/^[\p{L} .'-]{2,100}$/u.test(location) || countLetters(location) < 2) add('IncidentLocation', ValidationMessages.Location)
  if (!isMeaningfulDescription(text('IncidentDescription'))) add('IncidentDescription', ValidationMessages.Description)

  const thirdParty = flag(form.ThirdPartyInvolved)
  const policeReportFiled = flag(form.PoliceReportFiled)
  if (thirdParty) {
    if (!text('ThirdPartyName')) add('ThirdPartyName', ValidationMessages.ThirdParty)
    if (!text('ThirdPartyContact')) add('ThirdPartyContact', ValidationMessages.ThirdParty)
    if (!policeReportFiled) add('PoliceReportFiled', 'A police report is required when a third party is involved.')
  }

  if (policeReportFiled) {
    const reportNumber = text('PoliceReportNumber')
    if (!reportNumber) add('PoliceReportNumber', ValidationMessages.PoliceReportDetails)
    else if (!/^[A-Za-z0-9]{5,20}$/.test(reportNumber)) add('PoliceReportNumber', ValidationMessages.PoliceReportNumber)
    const station = text('PoliceStationName')
    if (!station) add('PoliceStationName', ValidationMessages.PoliceReportDetails)
    else if (!/^[\p{L} ]+$/u.test(station) || countLetters(station) < 3) add('PoliceStationName', ValidationMessages.PoliceStation)
  }

  if (flag(form.InjuryOrDeathInvolved)) {
    if (!text('InjuredPersonName')) add('InjuredPersonName', ValidationMessages.Injury)
    if (!text('InjuryType')) add('InjuryType', ValidationMessages.Injury)
  }

  let injuredPersonAge: number | null = null
  if (text('InjuredPersonAge')) {
    const age = /^\d+$/.test(text('InjuredPersonAge')) ? Number(text('InjuredPersonAge')) : Number.NaN
    if (!(age >= 0 && age <= 120)) add('InjuredPersonAge', 'Enter a valid age from 0 to 120.')
    else injuredPersonAge = age
  }

  if (policy.policyType.toLowerCase() === 'auto') {
    if (!text('DriverLicenseNumber')) add('DriverLicenseNumber', 'Driver license details are required for an auto claim.')
    if (!text('VehicleRegistration')) add('VehicleRegistration', 'Vehicle registration is required for an auto claim.')
  }

  const isPolicyholder = flag(form.ClaimantIsPolicyholder)
  const claimantName = isPolicyholder ? policy.policyholder.fullName : text('ClaimantName')
  if (claimantName.length < 2 || claimantName.length > 100 || !/^[\p{L} ]+$/u.test(claimantName)) add('ClaimantName', ValidationMessages.ClaimantName)
  const relationship = isPolicyholder ? 'Self' : text('ClaimantRelationship')
  if (!RELATIONSHIPS.includes(relationship.toLowerCase())) add('ClaimantRelationship', ValidationMessages.Relationship)
  if (!isValidEmail(text('ClaimantEmail'))) add('ClaimantEmail', ValidationMessages.Email)
  const phone = text('ClaimantPhone')
  if (!/^[6-9]\d{9}$/.test(phone) || new Set(phone).size === 1) add('ClaimantPhone', ValidationMessages.Phone)

  const requestedAmount = parseDecimal(form.RequestedAmount)
  if (requestedAmount === null || requestedAmount <= 0) add('RequestedAmount', 'Requested amount must be a positive number.')
  else if (requestedAmount >= AMOUNT_LIMIT) add('RequestedAmount', 'Requested amount is too large.')

  if (!flag(form.AccuracyConfirmed)) add('AccuracyConfirmed', ValidationMessages.Declaration)
  if (!flag(form.DataSharingConsent)) add('DataSharingConsent', ValidationMessages.Declaration)

  const latitude = parseOptionalDecimal(form.GpsLatitude, 'GpsLatitude', add)
  const longitude = parseOptionalDecimal(form.GpsLongitude, 'GpsLongitude', add)
  if ((latitude !== null) !== (longitude !== null)) add('GpsLatitude', 'Provide both GPS coordinates or leave both blank.')
  else if (Math.abs(latitude ?? 0) > 90 || Math.abs(longitude ?? 0) > 180) add('GpsLatitude', 'GPS coordinates are outside the valid range.')

  const validated: ValidatedClaim | null =
    Object.keys(errors).length === 0 && dateOk && requestedAmount !== null
      ? { incidentDate, incidentTime, requestedAmount, injuredPersonAge, gpsLatitude: latitude, gpsLongitude: longitude }
      : null
  return { errors, validated }
}

/** DocumentStorageService.Validate for one file; an absent or empty file is only an error when required. */
export function validateDocument(file: FileInfo | undefined, required: boolean): string[] {
  if (!file || file.size === 0) return required ? ['Upload the required document.'] : []
  if (file.size > MAX_FILE_BYTES) return ['Each document must be 10 MB or smaller.']
  const dot = file.name.lastIndexOf('.')
  const expected = SUPPORTED_TYPES[dot >= 0 ? file.name.slice(dot).toLowerCase() : '']
  // Browsers fill in the type from the extension; an empty type is accepted rather than guessed at.
  if (!expected || (file.type && file.type.toLowerCase() !== expected)) return ['Upload a PDF, PNG, or JPEG document.']
  return []
}

/** ClaimSubmissionService.ValidateDocuments: the required documents depend on policy type, injury and police report. */
export function validateDocuments(form: FormFields, files: FormFiles, policy: PolicyView): Record<string, string[]> {
  const errors: Record<string, string[]> = {}
  const check = (field: string, file: FileInfo | undefined, required: boolean) => {
    const messages = validateDocument(file, required)
    if (messages.length > 0) errors[field] = messages
  }
  const first = (name: string) => files[name]?.[0]
  const isAuto = policy.policyType === 'Auto'
  check('PoliceReportDocument', first('PoliceReportDocument'), flag(form.PoliceReportFiled))
  check('DriverLicenseDocument', first('DriverLicenseDocument'), isAuto)
  check('VehicleRegistrationDocument', first('VehicleRegistrationDocument'), isAuto)
  check('MedicalEvidenceDocument', first('MedicalEvidenceDocument'), flag(form.InjuryOrDeathInvolved))
  check('AuthorizationDocument', first('AuthorizationDocument'), false)
  ;(files.OtherDocuments ?? []).forEach((file, index) => check(`OtherDocuments[${index}]`, file, false))
  return errors
}

export function mergeErrors(first: Record<string, string[]>, second: Record<string, string[]>): Record<string, string[]> {
  const merged: Record<string, string[]> = {}
  for (const source of [first, second]) {
    for (const [key, messages] of Object.entries(source)) {
      const existing = Object.keys(merged).find((name) => name.toLowerCase() === key.toLowerCase()) ?? key
      merged[existing] = [...(merged[existing] ?? []), ...messages]
    }
  }
  return merged
}

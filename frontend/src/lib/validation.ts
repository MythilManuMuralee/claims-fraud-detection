import type { Policy } from '../types'

export type FormValues = Record<string, string>
export type FieldErrors = Record<string, string>

export const FIELD_LABELS: Record<string, string> = {
  PolicyNumber: 'Policy number',
  PolicyType: 'Policy type',
  ClaimType: 'Claim category',
  NatureOfClaim: 'Nature of claim',
  IncidentDate: 'Incident date',
  IncidentTime: 'Local time',
  IncidentLocation: 'City or town',
  IncidentDescription: 'What happened?',
  RequestedAmount: 'Claim amount',
  GpsLatitude: 'GPS latitude',
  GpsLongitude: 'GPS longitude',
  ThirdPartyInvolved: 'Third party involved',
  ThirdPartyName: 'Third-party name',
  ThirdPartyContact: 'Third-party contact',
  InjuryOrDeathInvolved: 'Injury or death',
  InjuredPersonName: "Injured person's name",
  InjuryType: 'Injury details',
  InjuredPersonAge: 'Age',
  DriverLicenseNumber: 'Driver licence number',
  VehicleRegistration: 'Vehicle registration',
  PoliceReportFiled: 'Police report filed',
  PoliceReportNumber: 'Report number',
  PoliceStationName: 'Police station',
  LateFilingReason: 'Late filing reason',
  ClaimantIsPolicyholder: 'Claimant is policyholder',
  ClaimantName: 'Claimant full name',
  ClaimantRelationship: 'Relationship to policyholder',
  ClaimantEmail: 'Claimant email',
  ClaimantPhone: 'Claimant phone',
  AuthorizationDocument: 'Authorization document',
  PoliceReportDocument: 'Police report document',
  DriverLicenseDocument: 'Driver licence document',
  VehicleRegistrationDocument: 'Vehicle registration document',
  MedicalEvidenceDocument: 'Medical evidence',
  OtherDocuments: 'Other supporting evidence',
  OtpCode: 'Email verification code',
  AccuracyConfirmed: 'Accuracy declaration',
  DataSharingConsent: 'Data sharing consent',
}

/** Server fields without their own input are shown on the closest visible input. */
const FIELD_ALIASES: Record<string, string> = {
  policytype: 'PolicyNumber',
  email: 'ClaimantEmail',
}

export function resolveFieldName(key: string): string | undefined {
  const bare = key.split('.').pop()?.replace(/\[\d+\]$/, '') ?? key
  const lower = bare.toLowerCase()
  if (FIELD_ALIASES[lower]) return FIELD_ALIASES[lower]
  return Object.keys(FIELD_LABELS).find((name) => name.toLowerCase() === lower)
}

/** Split a ValidationProblem `errors` bag into per-field messages and unmapped messages. */
export function mapServerErrors(errors: Record<string, string[]>) {
  const fields: FieldErrors = {}
  const general: string[] = []
  for (const [key, messages] of Object.entries(errors)) {
    const field = resolveFieldName(key)
    if (field) {
      fields[field] = [fields[field], ...messages].filter(Boolean).join(' ')
    } else {
      general.push(...messages)
    }
  }
  return { fields, general }
}

export function summarizeErrors(fields: FieldErrors) {
  return Object.entries(fields).map(([name, message]) => ({ name, label: FIELD_LABELS[name] ?? name, message }))
}

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', '10minutemail.com', 'tempmail.com',
  'temp-mail.org', 'yopmail.com', 'trashmail.com', 'throwawaymail.com', 'sharklasers.com',
  'getnada.com', 'dispostable.com', 'maildrop.cc', 'fakeinbox.com', 'mailnesia.com',
])

/** Mirrors the server: valid format, dotted labels (no empty label), letters-only TLD of 2+, not disposable. */
export function isValidEmail(email: string): boolean {
  const value = email.trim()
  const at = value.lastIndexOf('@')
  if (!value || value.length > 254 || at < 1 || /\s/.test(value)) return false
  const local = value.slice(0, at)
  const labels = value.slice(at + 1).split('.')
  if (local.length > 64 || local.includes('..') || labels.length < 2) return false
  if (!labels.every((label) => /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))) return false
  if (!/^([A-Za-z]{2,}|xn--[A-Za-z0-9-]{2,})$/.test(labels[labels.length - 1])) return false
  return !labels.some(
    (_, start) => start < labels.length - 1 && DISPOSABLE_DOMAINS.has(labels.slice(start).join('.').toLowerCase()),
  )
}

/** 15-500 characters, not all uppercase, 3+ words with letters, 2+ different words, 3+ different letters. */
export function isMeaningfulDescription(description: string): boolean {
  if (description.length < 15 || description.length > 500) return false
  const letterText = description.replace(/[^\p{L}]/gu, '')
  const allUpper = letterText.length > 0 && letterText === letterText.toUpperCase() && letterText !== letterText.toLowerCase()
  if (allUpper) return false
  const words = description.split(/\s+/).filter((word) => /\p{L}/u.test(word))
  return (
    words.length >= 3 &&
    new Set(words.map((word) => word.toLowerCase())).size >= 2 &&
    new Set(Array.from(letterText.toLowerCase())).size >= 3
  )
}

const MAX_FILE_BYTES = 10 * 1024 * 1024
const FILE_EXTENSION = /\.(pdf|png|jpe?g)$/i
const REQUIRED_MESSAGE = 'This field is required.'
const POLICE_DETAILS_MESSAGE = "Police report details are mandatory if you selected 'Yes'."

export type ValidationContext = {
  policy?: Policy
  /** yyyy-mm-dd in local time */
  today: string
  claimantIsPolicyholder: boolean
  thirdPartyInvolved: boolean
  policeReportFiled: boolean
  injuryInvolved: boolean
  files: Record<string, File[]>
}

export function validateClaim(values: FormValues, context: ValidationContext): FieldErrors {
  const errors: FieldErrors = {}
  const value = (name: string) => (values[name] ?? '').trim()
  const requireValue = (name: string, message = REQUIRED_MESSAGE) => {
    if (!value(name)) errors[name] = message
  }
  const { policy } = context

  if (!policy || !/^[A-Za-z0-9]{10,15}$/.test(value('PolicyNumber'))) {
    errors.PolicyNumber = 'Invalid or inactive policy number.'
  }
  if (!value('ClaimType') || (policy && !policy.allowedClaimTypes.includes(value('ClaimType')))) {
    errors.ClaimType = 'Selected claim type is not applicable for this policy.'
  }
  requireValue('NatureOfClaim', 'Select the nature of the claim.')

  const date = value('IncidentDate')
  const outsidePolicy = policy && (date < policy.startDate.slice(0, 10) || date > policy.endDate.slice(0, 10))
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= context.today || outsidePolicy) {
    errors.IncidentDate = 'Incident date must be within the policy period and not in the future.'
  }
  if (value('IncidentTime') && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value('IncidentTime'))) {
    errors.IncidentTime = 'Invalid time format. Use HH:mm.'
  }
  const location = value('IncidentLocation')
  if (!/^[\p{L} .'-]{2,100}$/u.test(location) || (location.match(/\p{L}/gu) ?? []).length < 2) {
    errors.IncidentLocation = 'Enter a valid location.'
  }
  if (!isMeaningfulDescription(value('IncidentDescription'))) {
    errors.IncidentDescription = 'Please provide a valid, detailed description of the incident.'
  }
  const amount = Number(value('RequestedAmount'))
  if (!value('RequestedAmount') || !Number.isFinite(amount) || amount <= 0) {
    errors.RequestedAmount = 'Enter a claim amount greater than zero.'
  }
  const lat = value('GpsLatitude')
  const lon = value('GpsLongitude')
  if (lat || lon) {
    if (!lat || !lon) {
      errors.GpsLatitude = 'Provide both GPS coordinates or leave both blank.'
    } else if (!(Math.abs(Number(lat)) <= 90) || !(Math.abs(Number(lon)) <= 180)) {
      errors.GpsLatitude = 'GPS coordinates are outside the valid range.'
    }
  }

  if (context.thirdPartyInvolved) {
    requireValue('ThirdPartyName', 'Please enter third party details.')
    requireValue('ThirdPartyContact', 'Please enter third party details.')
    if (!context.policeReportFiled) {
      errors.PoliceReportFiled = 'A police report is required when a third party is involved.'
    }
  }
  if (context.policeReportFiled) {
    const reportNumber = value('PoliceReportNumber')
    if (!reportNumber) errors.PoliceReportNumber = POLICE_DETAILS_MESSAGE
    else if (!/^[A-Za-z0-9]{5,20}$/.test(reportNumber)) errors.PoliceReportNumber = 'Invalid police report number.'
    const station = value('PoliceStationName')
    if (!station) errors.PoliceStationName = POLICE_DETAILS_MESSAGE
    else if (!/^[\p{L} ]+$/u.test(station) || station.replace(/ /g, '').length < 3) {
      errors.PoliceStationName = 'Invalid police station name.'
    }
  }
  if (context.injuryInvolved) {
    requireValue('InjuredPersonName', 'Injury details are required.')
    requireValue('InjuryType', 'Injury details are required.')
  }
  const age = value('InjuredPersonAge')
  if (age && (!/^\d{1,3}$/.test(age) || Number(age) > 120)) {
    errors.InjuredPersonAge = 'Enter a valid age from 0 to 120.'
  }
  if (policy?.policyType === 'Auto') {
    requireValue('DriverLicenseNumber', 'Driver licence details are required for an auto claim.')
    requireValue('VehicleRegistration', 'Vehicle registration is required for an auto claim.')
  }

  if (!context.claimantIsPolicyholder) {
    if (!/^[\p{L} ]{2,100}$/u.test(value('ClaimantName'))) errors.ClaimantName = 'Enter a valid name without numbers or symbols.'
    if (!['Spouse', 'Child', 'Parent', 'Other'].includes(value('ClaimantRelationship'))) {
      errors.ClaimantRelationship = 'Select a valid relationship.'
    }
  }
  if (!isValidEmail(value('ClaimantEmail'))) errors.ClaimantEmail = 'Enter a valid email address.'
  const phone = value('ClaimantPhone')
  if (!/^[6-9]\d{9}$/.test(phone) || new Set(phone).size === 1) errors.ClaimantPhone = 'Enter a valid mobile number.'

  const checkFile = (name: string, needed: boolean) => {
    const files = context.files[name] ?? []
    if (needed && files.length === 0) errors[name] = 'This document is required.'
    else if (files.some((file) => !FILE_EXTENSION.test(file.name))) errors[name] = 'Upload a PDF, PNG or JPEG file.'
    else if (files.some((file) => file.size > MAX_FILE_BYTES)) errors[name] = 'Each file must be 10 MB or smaller.'
  }
  // Optional: the server flags the claim (FD008) when a different claimant supplies no authorisation document.
  checkFile('AuthorizationDocument', false)
  checkFile('PoliceReportDocument', context.policeReportFiled)
  checkFile('DriverLicenseDocument', policy?.policyType === 'Auto')
  checkFile('VehicleRegistrationDocument', policy?.policyType === 'Auto')
  checkFile('MedicalEvidenceDocument', context.injuryInvolved)
  checkFile('OtherDocuments', false)

  if (!/^\d{6}$/.test(value('OtpCode'))) errors.OtpCode = 'Enter the 6-digit verification code.'
  if (values.AccuracyConfirmed !== 'true') errors.AccuracyConfirmed = 'You must accept the declaration to proceed.'
  if (values.DataSharingConsent !== 'true') errors.DataSharingConsent = 'You must accept the declaration to proceed.'
  return errors
}

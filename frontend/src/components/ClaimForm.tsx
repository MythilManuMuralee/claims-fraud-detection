import { useRef, useState, type FormEvent } from 'react'
import { ApiRequestError, DEMO, errorMessage, request } from '../api/client'
import { formatDate, localDateString, money, naturesFor } from '../lib/format'
import {
  isValidEmail,
  mapServerErrors,
  summarizeErrors,
  validateClaim,
  type FieldErrors,
  type FormValues,
} from '../lib/validation'
import type { Policy } from '../types'
import { Banner, CheckRow, Field, FormSection, UploadField } from './ui'

type BannerState = {
  id: number
  kind: 'error' | 'success'
  message: string
  items?: { name: string; label: string; message: string }[]
}

type FileMap = Record<string, File[]>

const booleanFields = [
  'ThirdPartyInvolved',
  'PoliceReportFiled',
  'InjuryOrDeathInvolved',
  'ClaimantIsPolicyholder',
  'AccuracyConfirmed',
  'DataSharingConsent',
]

type Props = {
  policies: Policy[]
  onBack: () => void
  /** Called with the confirmation text after the server accepted the claim. */
  onSubmitted: (message: string) => void
}

/** Remounts the inner form (and so resets every piece of state) after a successful submission. */
export default function ClaimForm({ onSubmitted, ...props }: Props) {
  const [formKey, setFormKey] = useState(0)
  return (
    <ClaimFormInner
      key={formKey}
      {...props}
      onSubmitted={(message) => {
        setFormKey((key) => key + 1)
        onSubmitted(message)
      }}
    />
  )
}

function ClaimFormInner({ policies, onBack, onSubmitted }: Props) {
  const formRef = useRef<HTMLFormElement>(null)
  const bannerId = useRef(0)
  const [selectedPolicyNumber, setSelectedPolicyNumber] = useState(policies[0]?.policyNumber ?? '')
  const [thirdPartyInvolved, setThirdPartyInvolved] = useState(false)
  const [policeReportFiled, setPoliceReportFiled] = useState(false)
  const [injuryInvolved, setInjuryInvolved] = useState(false)
  const [claimantIsPolicyholder, setClaimantIsPolicyholder] = useState(true)
  const [files, setFiles] = useState<FileMap>({})
  const [errors, setErrors] = useState<FieldErrors>({})
  const [banner, setBanner] = useState<BannerState | null>(null)
  const [busy, setBusy] = useState(false)
  const [otpSent, setOtpSent] = useState(false)

  const selectedPolicy = policies.find((policy) => policy.policyNumber === selectedPolicyNumber)
  const isAuto = selectedPolicy?.policyType === 'Auto'
  const maxIncidentDate = localDateString(undefined, -1)

  const showBanner = (next: Omit<BannerState, 'id'>) => setBanner({ ...next, id: ++bannerId.current })
  const setFieldFiles = (name: string) => (selected: File[]) => setFiles((current) => ({ ...current, [name]: selected }))
  const clearFiles = (...names: string[]) =>
    setFiles((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !names.includes(key))))
  const clearError = (...names: string[]) =>
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !names.includes(key))))

  const changePolicy = (value: string) => {
    setSelectedPolicyNumber(value)
    clearFiles('DriverLicenseDocument', 'VehicleRegistrationDocument')
    clearError('PolicyNumber', 'ClaimType', 'NatureOfClaim', 'DriverLicenseNumber', 'VehicleRegistration')
  }

  const collectValues = (form: HTMLFormElement): FormValues => {
    const values: FormValues = {}
    for (const [key, value] of new FormData(form).entries()) {
      if (typeof value === 'string') values[key] = value
    }
    for (const field of booleanFields) {
      const input = form.elements.namedItem(field) as HTMLInputElement | null
      values[field] = input?.checked ? 'true' : 'false'
    }
    return values
  }

  const focusField = (name: string) => document.getElementById(name)?.focus()

  const failWith = (fields: FieldErrors, general: string[] = []) => {
    setErrors(fields)
    const items = summarizeErrors(fields)
    const prefix = general.length ? `${general.join(' ')} ` : ''
    showBanner({
      kind: 'error',
      message: items.length
        ? `${prefix}Please fix ${items.length} ${items.length === 1 ? 'field' : 'fields'} before submitting.`
        : prefix.trim() || 'Claim submission failed.',
      items: items.length ? items : undefined,
    })
  }

  const sendOtp = async () => {
    const form = formRef.current
    if (!form) return
    const email = String(new FormData(form).get('ClaimantEmail') ?? '').trim()
    if (!isValidEmail(email)) {
      setErrors((current) => ({ ...current, ClaimantEmail: 'Enter a valid email address.' }))
      showBanner({ kind: 'error', message: 'Enter a valid claimant email address before requesting a code.' })
      return
    }
    clearError('ClaimantEmail')
    setBusy(true)
    try {
      await request('/api/otp/send', { method: 'POST', body: JSON.stringify({ email }) })
      setOtpSent(true)
      showBanner({ kind: 'success', message: DEMO ? 'Verification code sent. Open the Demo inbox in the sidebar to read it.' : 'Verification code sent. Check the local Mailpit inbox to retrieve it.' })
    } catch (caught) {
      if (caught instanceof ApiRequestError && Object.keys(caught.fieldErrors).length) {
        const { fields, general } = mapServerErrors(caught.fieldErrors)
        failWith({ ...errors, ...fields }, general)
      } else {
        showBanner({ kind: 'error', message: errorMessage(caught, 'Could not send the verification code.') })
      }
    } finally {
      setBusy(false)
    }
  }

  const submitClaim = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedPolicy) return
    const formElement = event.currentTarget
    const values = collectValues(formElement)
    const clientErrors = validateClaim(values, {
      policy: selectedPolicy,
      today: localDateString(),
      claimantIsPolicyholder,
      thirdPartyInvolved,
      policeReportFiled,
      injuryInvolved,
      files,
    })
    if (Object.keys(clientErrors).length) {
      failWith(clientErrors)
      return
    }

    setErrors({})
    setBanner(null)
    setBusy(true)
    const formData = new FormData(formElement)
    formData.set('PolicyType', selectedPolicy.policyType)
    for (const field of booleanFields) formData.set(field, values[field])
    try {
      const { requestToken } = await request<{ requestToken: string }>('/api/antiforgery/token')
      const result = await request<{ reference: string; receiptEmailSent: boolean }>('/api/claims', {
        method: 'POST',
        body: formData,
        headers: { 'X-CSRF-TOKEN': requestToken },
      })
      onSubmitted(
        `Claim ${result.reference} has been received. ${
          result.receiptEmailSent ? 'A confirmation email was sent.' : 'The confirmation email could not be sent; please contact the insurer.'
        }`,
      )
    } catch (caught) {
      if (caught instanceof ApiRequestError && Object.keys(caught.fieldErrors).length) {
        const { fields, general } = mapServerErrors(caught.fieldErrors)
        failWith(fields, general)
      } else {
        showBanner({ kind: 'error', message: errorMessage(caught, 'Claim submission failed.') })
      }
      setBusy(false)
    }
  }

  const err = (name: string) => errors[name]

  return (
    <>
      <div className="page-heading form-heading">
        <div><div className="eyebrow">CLAIM INTAKE <span> / </span> NEW SUBMISSION</div><h1>File a claim</h1><p>Provide incident details and the required evidence. Fraud checks run automatically.</p></div>
        <button type="button" className="button button-quiet" onClick={onBack}>← Back to queue</button>
      </div>
      {banner && (
        <Banner key={banner.id} kind={banner.kind} onDismiss={() => setBanner(null)}>
          <strong>{banner.message}</strong>
          {banner.items && (
            <ul className="error-summary">
              {banner.items.map((item) => (
                <li key={item.name}>
                  <button type="button" className="text-button" onClick={() => focusField(item.name)}>{item.label}</button>: {item.message}
                </li>
              ))}
            </ul>
          )}
        </Banner>
      )}
      <div className="form-layout">
        <form className="claim-form" ref={formRef} onSubmit={(event) => void submitClaim(event)} noValidate aria-label="Claim submission form">
          <FormSection number="01" title="Policy details" description="Choose the active policy this claim relates to.">
            <Field label="Policy number" name="PolicyNumber" required error={err('PolicyNumber')}>
              <select name="PolicyNumber" value={selectedPolicyNumber} onChange={(event) => changePolicy(event.target.value)}>
                <option value="">Select a policy</option>
                {policies.map((policy) => <option key={policy.policyNumber} value={policy.policyNumber}>{policy.policyNumber} · {policy.policyholderName} ({policy.policyType})</option>)}
              </select>
            </Field>
            {selectedPolicy && <div className="policy-summary"><span><small>POLICYHOLDER</small><strong>{selectedPolicy.policyholderName}</strong></span><span><small>INSURED PERSON</small><strong>{selectedPolicy.insuredPersonName}</strong></span><span><small>COVER</small><strong>{money.format(selectedPolicy.sumInsured)}</strong></span><span><small>VALID THROUGH</small><strong>{formatDate(selectedPolicy.endDate)}</strong></span></div>}
            <div className="field-grid two">
              <Field label="Claim category" name="ClaimType" required error={err('ClaimType')}>
                <select name="ClaimType" key={`type-${selectedPolicyNumber}`} defaultValue=""><option value="">Choose category</option>{selectedPolicy?.allowedClaimTypes.map((type) => <option key={type}>{type}</option>)}</select>
              </Field>
              <Field label="Nature of claim" name="NatureOfClaim" required error={err('NatureOfClaim')}>
                <select name="NatureOfClaim" key={`nature-${selectedPolicyNumber}`} defaultValue=""><option value="">Choose nature</option>{naturesFor(selectedPolicy?.policyType).map((nature) => <option key={nature}>{nature}</option>)}</select>
              </Field>
            </div>
          </FormSection>

          <FormSection number="02" title="Incident details" description="Use the local date and time where the incident happened.">
            <div className="field-grid three">
              <Field label="Incident date" name="IncidentDate" required error={err('IncidentDate')}><input type="date" name="IncidentDate" max={maxIncidentDate} /></Field>
              <Field label="Local time" name="IncidentTime" hint="Optional · HH:mm" error={err('IncidentTime')}><input type="time" name="IncidentTime" step={60} /></Field>
              <Field label="City or town" name="IncidentLocation" required error={err('IncidentLocation')}><input name="IncidentLocation" placeholder="e.g. Pune" maxLength={100} /></Field>
            </div>
            <Field label="What happened?" name="IncidentDescription" required error={err('IncidentDescription')}><textarea name="IncidentDescription" maxLength={500} placeholder="Describe the event clearly (15 to 500 characters)." /></Field>
            <div className="field-grid three">
              <Field label="Claim amount (INR)" name="RequestedAmount" required error={err('RequestedAmount')}><input name="RequestedAmount" type="number" min="1" step="0.01" placeholder="0.00" /></Field>
              <Field label="GPS latitude" name="GpsLatitude" hint="Optional" error={err('GpsLatitude')}><input name="GpsLatitude" type="number" min="-90" max="90" step="any" placeholder="e.g. 18.5204" /></Field>
              <Field label="GPS longitude" name="GpsLongitude" hint="Optional" error={err('GpsLongitude')}><input name="GpsLongitude" type="number" min="-180" max="180" step="any" placeholder="e.g. 73.8567" /></Field>
            </div>
            <CheckRow
              name="ThirdPartyInvolved"
              title="Another person or party was involved"
              detail="A police report is required for third-party incidents."
              checked={thirdPartyInvolved}
              onChange={(checked) => {
                setThirdPartyInvolved(checked)
                if (!checked) clearError('ThirdPartyName', 'ThirdPartyContact', 'PoliceReportFiled')
              }}
              error={err('ThirdPartyInvolved')}
            />
            {thirdPartyInvolved && (
              <div className="field-grid two">
                <Field label="Third-party name" name="ThirdPartyName" required error={err('ThirdPartyName')}><input name="ThirdPartyName" placeholder="Full name" /></Field>
                <Field label="Third-party contact" name="ThirdPartyContact" required error={err('ThirdPartyContact')}><input name="ThirdPartyContact" placeholder="Phone or other contact" /></Field>
              </div>
            )}
            <CheckRow
              name="InjuryOrDeathInvolved"
              title="Injury or death was involved"
              detail="Medical evidence is required."
              checked={injuryInvolved}
              onChange={(checked) => {
                setInjuryInvolved(checked)
                if (!checked) {
                  clearFiles('MedicalEvidenceDocument')
                  clearError('InjuredPersonName', 'InjuryType', 'InjuredPersonAge', 'MedicalEvidenceDocument')
                }
              }}
              error={err('InjuryOrDeathInvolved')}
            />
            {injuryInvolved && (
              <div className="field-grid three">
                <Field label="Injured person's name" name="InjuredPersonName" required error={err('InjuredPersonName')}><input name="InjuredPersonName" /></Field>
                <Field label="Injury details" name="InjuryType" required error={err('InjuryType')}><input name="InjuryType" /></Field>
                <Field label="Age" name="InjuredPersonAge" error={err('InjuredPersonAge')}><input name="InjuredPersonAge" type="number" min="0" max="120" /></Field>
              </div>
            )}
            {isAuto && selectedPolicy && (
              <div className="field-grid two" key={`auto-${selectedPolicyNumber}`}>
                <Field label="Driver licence number" name="DriverLicenseNumber" required error={err('DriverLicenseNumber')}><input name="DriverLicenseNumber" /></Field>
                <Field label="Vehicle registration" name="VehicleRegistration" required error={err('VehicleRegistration')}><input name="VehicleRegistration" defaultValue={selectedPolicy.coveredAssetIdentifier.startsWith('VIN-') ? '' : selectedPolicy.coveredAssetIdentifier} /></Field>
              </div>
            )}
            <CheckRow
              name="PoliceReportFiled"
              title="A police report was filed"
              checked={policeReportFiled}
              onChange={(checked) => {
                setPoliceReportFiled(checked)
                if (!checked) {
                  clearFiles('PoliceReportDocument')
                  clearError('PoliceReportNumber', 'PoliceStationName', 'PoliceReportDocument')
                }
                clearError('PoliceReportFiled')
              }}
              error={err('PoliceReportFiled')}
            />
            {policeReportFiled && (
              <div className="field-grid two">
                <Field label="Report number" name="PoliceReportNumber" required error={err('PoliceReportNumber')}><input name="PoliceReportNumber" maxLength={20} /></Field>
                <Field label="Police station" name="PoliceStationName" required error={err('PoliceStationName')}><input name="PoliceStationName" /></Field>
              </div>
            )}
            <Field label="Why was the claim filed late?" name="LateFilingReason" hint="Reason for late filing (if more than 60 days after the incident). An investigator reviews it before the late-filing flag is cleared." error={err('LateFilingReason')}><textarea name="LateFilingReason" placeholder="Explain any delay in reporting the incident." /></Field>
          </FormSection>

          <FormSection number="03" title="Claimant details" description="The person submitting may differ from the policyholder or insured person.">
            <CheckRow
              name="ClaimantIsPolicyholder"
              title="I am the policyholder"
              detail="Uncheck if someone is filing on the policyholder's behalf."
              checked={claimantIsPolicyholder}
              onChange={(checked) => {
                setClaimantIsPolicyholder(checked)
                if (checked) {
                  clearFiles('AuthorizationDocument')
                  clearError('ClaimantName', 'ClaimantRelationship', 'AuthorizationDocument')
                }
              }}
              error={err('ClaimantIsPolicyholder')}
            />
            <div className="field-grid two">
              {!claimantIsPolicyholder && <Field label="Claimant full name" name="ClaimantName" required error={err('ClaimantName')}><input name="ClaimantName" maxLength={100} /></Field>}
              {!claimantIsPolicyholder && <Field label="Relationship to policyholder" name="ClaimantRelationship" required error={err('ClaimantRelationship')}><select name="ClaimantRelationship" defaultValue=""><option value="">Select relationship</option><option>Spouse</option><option>Child</option><option>Parent</option><option>Other</option></select></Field>}
              <Field label="Claimant email" name="ClaimantEmail" required error={err('ClaimantEmail')}><input name="ClaimantEmail" type="email" placeholder="name@example.com" /></Field>
              <Field label="Claimant phone" name="ClaimantPhone" required error={err('ClaimantPhone')}><input name="ClaimantPhone" type="tel" inputMode="numeric" maxLength={10} placeholder="10-digit number" /></Field>
            </div>
            {!claimantIsPolicyholder && <UploadField label="Authorization document" name="AuthorizationDocument" hint="Optional. Without an authorisation document the claim is flagged for identity verification." files={files.AuthorizationDocument ?? []} onFiles={setFieldFiles('AuthorizationDocument')} error={err('AuthorizationDocument')} />}
            <div className="field-grid two">
              <UploadField label="Police report" name="PoliceReportDocument" required={policeReportFiled} hint={policeReportFiled ? 'Required for a filed report.' : 'Optional unless a report is filed.'} files={files.PoliceReportDocument ?? []} onFiles={setFieldFiles('PoliceReportDocument')} error={err('PoliceReportDocument')} />
              {isAuto && <UploadField key={`dl-${selectedPolicyNumber}`} label="Driver licence" name="DriverLicenseDocument" required hint="Required for auto claims." files={files.DriverLicenseDocument ?? []} onFiles={setFieldFiles('DriverLicenseDocument')} error={err('DriverLicenseDocument')} />}
              {isAuto && <UploadField key={`vr-${selectedPolicyNumber}`} label="Vehicle registration document" name="VehicleRegistrationDocument" required hint="Required for auto claims." files={files.VehicleRegistrationDocument ?? []} onFiles={setFieldFiles('VehicleRegistrationDocument')} error={err('VehicleRegistrationDocument')} />}
              {injuryInvolved && <UploadField label="Medical evidence" name="MedicalEvidenceDocument" required hint="Required when injury is involved." files={files.MedicalEvidenceDocument ?? []} onFiles={setFieldFiles('MedicalEvidenceDocument')} error={err('MedicalEvidenceDocument')} />}
              <UploadField label="Other supporting evidence" name="OtherDocuments" multiple hint="Optional · PDF, PNG or JPEG · 10 MB max each." files={files.OtherDocuments ?? []} onFiles={setFieldFiles('OtherDocuments')} error={err('OtherDocuments')} />
            </div>
          </FormSection>

          <FormSection number="04" title="Verify and submit" description="A one-time code verifies the claimant's email address.">
            <div className="otp-row">
              <Field label="Email verification code" name="OtpCode" required error={err('OtpCode')}><input name="OtpCode" inputMode="numeric" maxLength={6} placeholder="6-digit code" /></Field>
              <button type="button" className="button button-secondary otp-button" onClick={() => void sendOtp()} disabled={busy}>{otpSent ? 'Send a new code' : 'Send verification code'}</button>
            </div>
            {otpSent && <p className="field-hint">Code expires in 10 minutes. {DEMO ? 'Demo emails appear in the Demo inbox.' : 'Local demo emails appear in Mailpit.'}</p>}
            <CheckRow name="AccuracyConfirmed" title="I confirm the information is accurate and complete." error={err('AccuracyConfirmed')} />
            <CheckRow name="DataSharingConsent" title="I consent to the data checks needed to assess this claim." error={err('DataSharingConsent')} />
          </FormSection>
          <div className="form-actions"><button type="button" className="button button-quiet" onClick={onBack}>Cancel</button><button type="submit" className="button button-primary" disabled={busy || !selectedPolicy}>{busy ? 'Submitting…' : 'Submit claim →'}</button></div>
        </form>

        <aside className="form-aside">
          <div className="aside-card score-explainer"><span className="aside-icon">◉</span><h3>How risk scoring works</h3><p>Each fired rule adds its weight to the total. The score is a review priority, not a probability of fraud.</p><div className="threshold"><span>Investigator alert threshold</span><strong>&gt; 75</strong></div><small>Claims above 75 points trigger an email alert within five minutes.</small></div>
          <div className="aside-card"><span className="aside-icon violet">▤</span><h3>Evidence checklist</h3><ul><li>Incident and claimant details</li><li>Policy-specific evidence uploads</li><li>One-time email verification</li><li>Accuracy and data consent</li></ul></div>
          <div className="aside-card privacy-note"><span className="aside-icon">⌑</span><div><strong>Secure demo storage</strong><p>{DEMO ? 'Only file names and sizes are kept, in this browser; emails go to the Demo inbox. No real notifications are sent.' : 'Files are stored locally; emails are captured by Mailpit. No real notifications are sent.'}</p></div></div>
        </aside>
      </div>
    </>
  )
}

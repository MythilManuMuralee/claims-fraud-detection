import { humanizeStatus } from '../lib/format'
import { Children, cloneElement, isValidElement, useEffect, useRef, type ReactElement, type ReactNode } from 'react'
import { Icon } from './icons'

export function Metric({ label, value, detail, emphasis = false }: { label: string; value: string | number; detail: string; emphasis?: boolean }) {
  return (
    <article className={`metric-card ${emphasis ? 'emphasis' : ''}`}>
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <small className="metric-detail">{detail}</small>
    </article>
  )
}

/** Score as a figure plus a thin meter with a tick at the 75-point alert threshold. */
export function ScoreBadge({ score, large = false }: { score: number; large?: boolean }) {
  const risk = score > 75 ? 'high' : score >= 60 ? 'watch' : 'low'
  const fill = Math.min(100, Math.max(0, score))
  return (
    <span className={`score-badge ${risk} ${large ? 'large' : ''}`}>
      <b>{score}</b>
      <span className="score-meter" aria-hidden="true"><i style={{ width: `${fill}%` }} /></span>
      <small>{risk === 'high' ? 'High' : risk === 'watch' ? 'Review' : 'Low'}</small>
    </span>
  )
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`status-badge ${status.toLowerCase()}`}>{humanizeStatus(status)}</span>
}

export function Fact({ label, value }: { label: string; value: string }) {
  return <div className="fact"><span>{label}</span><strong>{value}</strong></div>
}

export function Required() {
  return <em className="required-mark" aria-label="required">*</em>
}

export function FormSection({ number, title, description, children }: { number: string; title: string; description: string; children: ReactNode }) {
  return (
    <section className="form-section">
      <div className="form-section-heading"><span className="form-section-number">{number}</span><div><h2>{title}</h2><p>{description}</p></div></div>
      <div className="form-section-content">{children}</div>
    </section>
  )
}

export function FieldError({ name, error }: { name: string; error?: string }) {
  if (!error) return null
  return <p className="field-error" id={`${name}-error`}>{error}</p>
}

/** Labelled input wrapper. Injects id / aria attributes into its single child control. */
export function Field({ label, name, hint, required, error, children }: { label: string; name: string; hint?: string; required?: boolean; error?: string; children: ReactNode }) {
  const child = Children.only(children)
  const control = isValidElement(child)
    ? cloneElement(child as ReactElement<Record<string, unknown>>, {
        id: name,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': error ? `${name}-error` : undefined,
      })
    : child
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <label className="field-label" htmlFor={name}>{label} {required && <Required />}{hint && <small>{hint}</small>}</label>
      {control}
      <FieldError name={name} error={error} />
    </div>
  )
}

export function CheckRow({ name, title, detail, checked, onChange, error, required, defaultChecked }: {
  name: string
  title: string
  detail?: string
  checked?: boolean
  defaultChecked?: boolean
  onChange?: (checked: boolean) => void
  error?: string
  required?: boolean
}) {
  return (
    <div className={`check-wrap ${error ? 'has-error' : ''}`}>
      <label className={detail ? 'check-row' : 'consent-row'}>
        <input
          type="checkbox"
          id={name}
          name={name}
          value="true"
          checked={checked}
          defaultChecked={defaultChecked}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${name}-error` : undefined}
          onChange={onChange ? (event) => onChange(event.target.checked) : undefined}
        />
        <span>{detail ? <><strong>{title}</strong><small>{detail}</small></> : title}</span>
      </label>
      <FieldError name={name} error={error} />
    </div>
  )
}

export function UploadField({ label, name, hint, required = false, multiple = false, files, onFiles, error }: {
  label: string
  name: string
  hint: string
  required?: boolean
  multiple?: boolean
  files: File[]
  onFiles: (files: File[]) => void
  error?: string
}) {
  return (
    <div className={`upload-field ${error ? 'has-error' : ''}`}>
      <label className="upload-label" htmlFor={name}>{label} {required && <Required />}</label>
      <span className="upload-control">
        <span className="upload-icon"><Icon name="upload" /></span>
        <span>{files.length ? 'Change selection' : multiple ? 'Choose files' : 'Choose file'}<small>{hint}</small></span>
        <input
          id={name}
          type="file"
          name={name}
          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          multiple={multiple}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${name}-error` : undefined}
          onChange={(event) => onFiles(Array.from(event.target.files ?? []))}
        />
      </span>
      {files.length > 0 && (
        <ul className="selected-files" aria-label={`Selected files for ${label}`}>
          {files.map((file) => <li key={`${file.name}-${file.size}`}><Icon name="check" />{file.name}</li>)}
        </ul>
      )}
      <FieldError name={name} error={error} />
    </div>
  )
}

/** Sticky status banner that takes focus when it appears so screen readers announce it. */
export function Banner({ kind, onDismiss, children }: { kind: 'error' | 'success'; onDismiss: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    node.focus({ preventScroll: true })
    node.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [])
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`toast ${kind === 'error' ? 'error-toast' : 'success-toast'}`}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      <span className="toast-icon"><Icon name={kind === 'error' ? 'alert' : 'check'} /></span>
      <div className="toast-body">{children}</div>
      <button type="button" onClick={onDismiss} aria-label={kind === 'error' ? 'Dismiss error' : 'Dismiss message'}><Icon name="close" /></button>
    </div>
  )
}

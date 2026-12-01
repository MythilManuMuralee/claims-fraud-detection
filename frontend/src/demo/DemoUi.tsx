import { useState } from 'react'
import demoStyles from './demo.css?inline'
import { formatDateTime } from '../lib/format'
import type { DemoBackend } from './backend'
import { QUICK_START_URL, REPOSITORY_URL, useDemoBackend } from './hooks'

export function DemoBanner() {
  return (
    <aside className="demo-banner" aria-label="Browser demo notice">
      <style>{demoStyles}</style>
      <strong>Browser demo:</strong> this version runs entirely in your browser with the same fraud rules and validation. The full
      application (.NET API, SQL Server, Dapr, email worker) is in the{' '}
      <a href={REPOSITORY_URL} target="_blank" rel="noreferrer">GitHub repository</a>
      {' '}(see the <a href={QUICK_START_URL} target="_blank" rel="noreferrer">README Quick start</a>). Data stays in this browser, and
      Reset restores the sample data.
    </aside>
  )
}

/** Unread count for the Demo inbox link in the top bar. */
export function DemoInboxCount({ backend }: { backend?: DemoBackend }) {
  const unread = useDemoBackend(backend).unreadCount()
  return unread > 0 ? <span className="nav-count" aria-label={`${unread} unread`}>{unread}</span> : null
}

export function DemoInbox({ backend }: { backend?: DemoBackend }) {
  const demo = useDemoBackend(backend)
  const emails = demo.inbox()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const selected = emails.find((email) => email.id === selectedId) ?? null
  const unread = demo.unreadCount()

  const open = (id: number) => {
    setSelectedId(id)
    demo.markRead(id)
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">Demo <span> / </span> Inbox</div>
          <h1>Demo inbox</h1>
          <p>Emails the application would send appear here instead of in Mailpit: verification codes, claim receipts and high-risk alerts.</p>
        </div>
        <button type="button" className="button button-quiet" disabled={unread === 0} onClick={() => demo.markAllRead()}>Mark all as read</button>
      </div>
      <section className="queue-card demo-inbox">
        <div className="section-heading">
          <div><h2>Messages</h2><p>{emails.length === 0 ? 'Nothing sent yet' : `${emails.length} message${emails.length === 1 ? '' : 's'}, ${unread} unread`}</p></div>
        </div>
        {emails.length === 0 ? (
          <p className="empty-row">No messages yet. Request a verification code on the File a claim page, or submit a claim that scores above 75.</p>
        ) : (
          <div className="demo-inbox-grid">
            <ul className="demo-mail-list" aria-label="Messages">
              {emails.map((email) => (
                <li key={email.id}>
                  <button
                    type="button"
                    className={`demo-mail-item ${email.id === selectedId ? 'selected' : ''} ${email.read ? '' : 'unread'}`}
                    onClick={() => open(email.id)}
                  >
                    <strong>{email.subject}</strong>
                    <span>To: {email.to}</span>
                    <small>{formatDateTime(email.sentAt)}</small>
                  </button>
                </li>
              ))}
            </ul>
            <article className="demo-mail-view" aria-label="Message">
              {selected ? (
                <>
                  <h2>{selected.subject}</h2>
                  <dl>
                    <dt>From</dt><dd>ClaimAssist &lt;claims@local.demo&gt;</dd>
                    <dt>To</dt><dd>{selected.toName ? `${selected.toName} <${selected.to}>` : selected.to}</dd>
                    <dt>Sent</dt><dd>{formatDateTime(selected.sentAt)}</dd>
                  </dl>
                  <pre>{selected.body}</pre>
                </>
              ) : (
                <p className="muted">Select a message to read it.</p>
              )}
            </article>
          </div>
        )}
      </section>
    </>
  )
}

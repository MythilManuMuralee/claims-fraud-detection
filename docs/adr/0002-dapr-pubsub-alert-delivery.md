# ADR-0002: Deliver high-risk alerts through Dapr Pub/Sub

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The brief requires investigator email alerts for scores above 75 within five minutes of claim analysis and requires Dapr. Sending email directly in the claim submission request would couple claim intake to notification delivery and make retries harder to manage.

## Decision

The claims API will persist and score a claim, then publish a high-risk event through Dapr Pub/Sub when the score is strictly above 75. A small notification worker will consume the event and send an email to the assigned investigator through a local email-capture service. Delivery retries and idempotent handling will prevent a transient failure or repeated event delivery from silently losing an alert or producing duplicate messages.

The five-minute SLA is measured from completion of claim analysis until the alert appears in the capture inbox. Investigator staffing hours do not delay alert delivery.

## Consequences

- Claim submission does not synchronously depend on email delivery.
- The application needs a Dapr Pub/Sub component, a notification worker, and a local email-capture service.
- The notification path is asynchronous, so failures and retry outcomes must be visible to the team during the demo.
- The local capture service prevents real email delivery while making the alert demonstrable.

# Glossary

## People and policies

- **Policyholder**: The person or entity that owns the policy. FD004 counts claims by this identity, across policies held by the same policyholder.
- **Insured person**: A person covered by a policy. The insured person may differ from the policyholder.
- **Claimant**: The person submitting the claim. The claimant may be the policyholder or an authorized representative.
- **Claimant mismatch**: A difference between claimant details and the policyholder's details. FD008 applies when there is no valid supporting documentation; a difference alone is not proof of fraud.
- **Policy**: The insurance contract selected for a claim. Its stored data provides the policy type, coverage dates, policyholder, insured people/assets, and sum insured.
- **Sum insured**: The maximum amount insured by a policy. The claimant supplies the requested claim amount; the application compares it with the sum insured stored on the policy.

## Claim and incident

- **Incident**: The loss event for which a claim is submitted, described by the policy, covered asset, incident type, and occurrence date/time. Location and report references may provide additional context.
- **Claim reference**: The unique identifier shown to the claimant and investigator after submission.
- **Active claim**: A claim that has not reached `Resolved`. `Submitted`, `QueuedForInvestigation`, `UnderInvestigation`, and `AwaitingInformation` are active states.
- **Claim lifecycle**: `Submitted` → `QueuedForInvestigation` → `UnderInvestigation` → `AwaitingInformation` when more information is needed → `Resolved`. A resolved claim records an outcome such as approved, rejected, or withdrawn.
- **Duplicate claim attempt**: A submission matching an existing active claim for the same policy and incident. It does not create a second active claim; the attempt is logged, the existing claim reference is returned, and FD001 is added to the existing claim when the claim type matches.
- **FD001 duplicate match**: Another claim exists on the same policy with the same claim type and an incident date no more than 15 days before or after the new claim's incident date (a difference of exactly 15 days matches). Any status counts, including resolved claims, and the claim itself is excluded. It is evaluated on the new claim at submission, so the new claim receives the flag. A blocked duplicate attempt (same incident as an active claim) additionally adds FD001 to the earlier active claim. This is separate from the one-active-claim-per-incident business rule, which rejects the second submission with a 409 conflict.

## Scoring and investigation

- **Fraud rule**: A named, explainable check (FD001–FD008) that either matches or does not match a claim.
- **Rule configuration**: `backend/ClaimsFraud.Api/Config/fraud-rules.json`, the brief's rule JSON, is the source of rule names, severities, actions, weights, and the numeric thresholds each rule uses (15 days, 30 days, the 00:00-04:00 window, more than 3 claims in 12 months, more than 60 days, a ratio above 0.9, a policy younger than 90 days). It is validated at startup (FD001-FD008 all present, weights from 0 to 1) and the application does not start if it is unusable. Matched rules store their severity and action on the flag.
- **Rule weight**: The points contributed to the fraud score by a matching rule, read from the rule configuration. Weights are not calibrated probabilities.
- **Fraud score**: `min(100, 100 × sum of the configured weights for matched rules)`. The score is capped at 100. All scored claims and their matched-rule explanations remain visible to investigators.
- **High-risk alert threshold**: An email is sent only when the score is strictly greater than 75. Scores of 75 or below remain visible but do not trigger this email.
- **FD001 (Duplicate Claims, 0.9)**: Same policy and claim type with an incident date within 15 days of another claim's; flags for manual review.
- **FD002 (Stolen Vehicle Recently Insured, 0.7)**: A vehicle-theft claim when the policy is at most 30 days old at claim submission.
- **FD003 (Unusual Claim Time, 0.4)**: Incident time from 00:00 inclusive to 04:00 exclusive, using the incident location's local time.
- **FD004 (Frequent Claims, 0.6)**: More than three claims in the preceding 12 months for the same policyholder across their policies. The current submission counts; representative filings are not counted for the representative.
- **FD005 (Delayed Filing, 0.65)**: More than 60 days between incident and submission without a justification accepted by an investigator. A submitted explanation does not automatically establish validity.
- **FD006 (Invalid Police Report, 0.95)**: A supplied report number/station pair is missing from or cannot be verified against the demo verifier.
- **FD007 (High Amount, 0.88)**: Requested amount divided by sum insured is strictly greater than 0.9, and policy age is strictly less than 90 days. A request above the sum insured (ratio over 1) matches too. It is the threshold-exceedance signal of the brief; such a request is flagged and scored, not rejected as invalid input.
- **FD008 (Claimant Mismatch, 0.7)**: Claimant name, phone, or email differs from the policyholder without valid supporting authorization/documentation. It applies only when the claimant states they are not the policyholder; a policyholder filing for themselves is not flagged for contact differences.
- **Valid justification**: A reason and supporting evidence for late filing that an investigator has explicitly accepted. Until accepted, FD005 remains active when its time condition matches.
- **Supporting documentation**: Evidence attached to a claim for a stated purpose. Upload presence alone does not establish authenticity; police-report verification uses a deterministic local demo fixture.

## Notifications and operating hours

- **Fraud alert**: An email to the assigned investigator containing the claim reference, the claim details (policy, claim type, incident date, time and location, claim amount, claimant name), the score, each matched rule with its reason, severity and action, and a link to the queue. It omits the claimant's phone number, email address and attachments.
- **Alert SLA**: The alert must appear in the local email-capture inbox within five minutes after claim analysis completes, regardless of investigator staffing hours.
- **Investigator hours**: Monday–Friday, 09:00–17:00 Asia/Kolkata. These hours govern human review, not claim submission or alert delivery.
- **Claimant receipt**: An immediate on-screen and email-capture acknowledgement with a claim reference and next-step message. The claimant receives an outcome message only after resolution; fraud scores and rule reasons are not disclosed.
- **Local email capture**: A development/demo mail server that accepts outgoing messages and displays them in a test inbox without delivering real email.
- **Dapr Pub/Sub**: The asynchronous event channel used to deliver high-risk claim events from the claims API to the notification worker.

## Deliberate interpretation notes

- The brief's FD001 JSON names `dateOfIncident: within_15_days` with the same policy number and claim type. This design follows the structured conditions: the 15 days are measured between the two claims' incident dates, in either direction.
- FD001's narrative mentions a policyholder, while its structured conditions specify the same policy number. This design uses the same policy for FD001; FD004 handles cross-policy patterns for one policyholder.
- The brief's rule "only one claim can be active at a time for the same incident on a policy" is kept as its own rule. An incident is the same when the policy, covered asset, nature of claim, incident date, location, and (when both are given) time match. Such a second submission is rejected, not created.
- The brief says the incident date must be before the current date and after the policy start date, and the validation table says within the policy coverage period. This design accepts a date that is on or after the policy start date (start inclusive), on or before the policy end date, and strictly before today.
- An unknown policy number is a validation error on the policy number field, the same as an inactive or lapsed policy ("Invalid or inactive policy number."), not a not-found response. Other field messages are the brief's sample messages, word for word. Fields the brief gives no message for (documents, amount, nature of claim) keep their own wording.
- Phone: a 10-digit Indian mobile number whose first digit is 6-9, rejecting a number made of one repeated digit (for example 9999999999). Email: valid format, a dotted domain with no empty label (no consecutive dots), a letters-only top-level domain of two or more characters, and not a disposable-mail provider. A live DNS check exists but is off unless `Validation:EmailDnsCheck` is true.
- Location: letters, spaces, and the characters `.`, `'`, `-`, 2 to 100 characters with at least two letters. Description: 15 to 500 characters, not written only in uppercase, with at least three words containing letters, at least two different words, and at least three different letters; this stands in for the brief's optional meaningfulness check.
- Police report details: when a report is marked filed, a blank report number or station name gets the mandatory-details message; a filled but malformed one gets the specific invalid message.

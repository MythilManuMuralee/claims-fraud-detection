# GitHub Copilot prompts used to build ClaimAssist

This document lists the prompts used with GitHub Copilot to build ClaimAssist, the sample application for the Claims Fraud Detection brief (see [brief.md](brief.md)). The brief's deliverable is worded "GitHub Copilot prompts used to build sample application".

## Tool and method

- Tool: GitHub Copilot in agent mode inside VS Code (the session file records the client as `vscode-agent-host`; Copilot version 1.0.114 as recorded in the log), with model selection set to "auto".
- Agent skills: Matt Pocock's agent skills, installed with `npx skills@latest add mattpocock/skills` (prompt 1 below). Copilot reported 40 skills installed.
- Dates: one session on 2026-12-01, from 16:19 UTC to 20:21 UTC (session id `c93871b8-1b1e-4c54-b78c-97376ea218a1`). The session was shut down and resumed twice (at the workspace switch and before the file-path question).
- How this log was produced: the prompts, skill invocations, sub-agent launches and clarifying questions were exported from Copilot's local session log (`events.jsonl`) with a script. Prompts are reproduced word for word, including typos. Times are UTC.
- Quoted answers in the design-decision section are verbatim from Copilot's question forms, so they can contain em dashes taken from the form options.

The log contains ten `user.message` events. Five are prompts entered by the person building the application (prompts 1 to 5). Prompts 1 to 4 were typed by the person; prompt 5 is a QA brief drafted with Claude Code (Anthropic's coding assistant) and pasted into Copilot by the person. Four are task prompts that Copilot sent to its own sub-agents and one is an automated message from the Copilot app. The last two groups are listed after the typed prompts.

## Prompts typed by the user

### Prompt 1: install the skills (2026-12-01 16:19:58 UTC)

Skill invoked: none.

````text
install npx skills@latest add mattpocock/skills
````

Result: Copilot ran `npx skills@latest add mattpocock/skills` in PowerShell and reported "Installed successfully: 40 skills from `mattpocock/skills` via `skills@1.9.1`". The skills were written to `C:\Users\HP\.copilot\chats\c2526876-1e5c-45d6-a096-5a89b8020a26\.agents\skills\`.

### Prompt 2: design interview, glossary and ADRs (2026-12-01 16:32:01 UTC)

Skill invoked: `grilling` (logged at 16:32:30 UTC). The prompt starts with `/grill-with-docs`, whose SKILL.md tells the agent to call the `grilling` and `domain-modeling` skills. Only `grilling` appears as a `skill.invoked` event in the log.

````text
/grill-with-docs : I'm building a claims fraud detection app for a hackathon, and the full brief is in docs/brief.md. My background is applied economics and business strategy rather than software engineering, so I've approached this from the business problem first and I'd like your help turning that thinking into a solid build plan. The brief has to be followed word by word, so everything in it needs to end up somewhere in the design, but within that I have some ideas I want to test with you before any code is written.

How I'm thinking about the problem

At its core, insurance fraud is an information problem. The insurer knows far less about the incident than the person claiming, and that gap is where both exaggeration and outright fabrication live. The industry usually splits this into hard fraud, like staging a theft or inventing a police report, and soft fraud, like inflating a genuine loss. Reading the rules in the brief, they cover both: a car reported stolen shortly after it was insured (FD002) and an unverifiable police report (FD006) are hard fraud signals, while a claim close to the full sum insured in the first few months (FD007) looks more like opportunism.

What interests me is that this is really a cost-benefit decision. Every claim we flag costs investigator time and slows down an honest customer, and every fraudulent claim we miss is money paid out. So the threshold of 75 in the brief isn't just a number, it's where the business has decided those two costs balance. I'd like the design to make that trade-off visible rather than hide it.

That's also why I care about explainability. An investigator should see exactly which rules fired and why, not just a score. It builds trust in the system, and it gives the business the data to tune the rules over time.

Some ideas I'm exploring

- How the score is built. Each rule has a weight, but the brief doesn't say how they combine. My thinking is that several weak warning signs together should add up to a strong case, while one very strong sign should be enough on its own. Something like: a fake police report alone pushes a claim over 75, an odd-hours incident alone doesn't, but odd hours plus a history of frequent claims does. Is there a clean way to do that?
- Filling the gaps. Some rules need information the claim form never asks for. You can't check whether a claim is close to the sum insured without a claim amount, or judge a late filing without asking why it was late. I'd add those, plus the document uploads the business rules already require.
- Who is claiming. I want to keep the policyholder and the person filing separate, since a parent or spouse can file on someone's behalf, and an unexplained mismatch is itself a warning sign.
- The investigator's view. The brief only mentions storing investigators, but I think they need a simple screen to see flagged claims, scores and reasons, otherwise the alerts have nowhere to land.
- Making it believable in a demo. Realistic sample policies and some past claim history, so the duplicate and frequent-claim rules actually have something to catch.

The technical side, as the brief sets it

React for the claim form, a .NET or Java backend, SQL Server Express, Dapr, Entity Framework, email alerts within five minutes for scores above 75, and unit tests with 80% coverage. Entity Framework is a .NET tool, so I think that points us to .NET, but tell me if I'm missing something. I'd also like your view on how Dapr fits naturally here rather than being bolted on, and how we demo email alerts without depending on a real inbox.

Questions I haven't resolved

- The brief says only one active claim per incident, and separately flags duplicate claims within 15 days. Are these the same thing, or does one block and the other flag? And what makes two claims the "same incident"?
- Should frequent claims be counted per policy or per person across all their policies?
- What does "active" mean for a claim, and what stages does a claim move through?
- "Odd hours" according to whose clock?
- Where am I overcomplicating this for a hackathon, and what would a judge expect to see that I haven't thought of?

Please work through this with me in rounds, number your questions and give me your recommended answer for each with the reasoning in plain terms. Test the ideas against realistic cases, like a car stolen ten days after it was insured, a claim filed 70 days late with no explanation, a parent filing for their adult child, or two claims for the same accident a week apart. As we agree on terms, capture them in GLOSSARY.md, and only write an ADR in docs/adr/ for decisions that would be genuinely hard to undo. No code until I confirm we're aligned.
````

Result: Copilot ran a structured interview of 17 question forms (37 numbered questions, summarised in the next section), asked the user to confirm the workspace folder, and delegated reading of the brief to two sub-agents. The user confirmed the design at 17:17 UTC. At 17:18 UTC Copilot created `GLOSSARY.md` and two ADRs (`docs/adr/0001-dotnet-efcore-platform.md` and `docs/adr/0002-dapr-pubsub-alert-delivery.md`) and wrote no application code, as requested. It recorded the FD001 "within_15_days" wording as an ambiguity in the glossary.

### Prompt 3: build the application (2026-12-01 17:21:33 UTC)

Skill invoked: `typescript-setup` (17:23:21 UTC).

````text
go ahead and make the aplication
````

Result: Copilot installed .NET SDK 10.0.404 under the user profile, scaffolded a Vite React TypeScript frontend and a .NET solution (API, contracts, tests, notification worker), then implemented the models, EF Core context, FD001 to FD008 scoring, form validation, OTP, document storage, email sending, Dapr outbox publishing, seed data, investigator endpoints, the React UI, Docker Compose and Dapr component files, and a README. Context was compacted twice during this turn (17:35 and 18:01 UTC). The final message (18:05 UTC) reported a successful solution build, 42 passing tests, 85.1% backend API line coverage, a passing frontend build and lint, and a validated Compose file. It stated that a live SQL Server, Dapr and Mailpit smoke test had not been done in that environment.

### Prompt 4: application location (2026-12-01 18:14:51 UTC)

Skill invoked: none.

````text
give me the file path of the application
````

Result: Copilot answered with the folder `C:\Users\HP\Value Momentum Assignment 1` and the three entry points (API, frontend, notification worker).

### Prompt 5: QA run-through (2026-12-01 18:59:56 UTC)

Source: QA brief drafted with Claude Code and pasted into Copilot by the person.

Skill invoked: none logged. Copilot used its tool search to find Playwright browser tools for the UI checks.

````text
You are a QA engineer. Test angle: FRESH-MACHINE README RUN-THROUGH + END-TO-END RUNTIME WITH SYNTHETIC DATA. Report findings; do not fix the project's source code.

Work in the scratch copy of the project (...\scratchpad\qa-runtime\repo) and never modify the original at C:\Users\HP\Value Momentum Assignment 1. The brief is at ...\scratchpad\brief.txt.

Machine state: Windows 11, Docker running, Node 24, .NET 10 SDK at C:\Users\HP\.dotnet\dotnet.exe. SQL Server Express, sqlcmd and the Dapr CLI are not installed.

Steps:
1. Read README.md and follow it literally as a new judge would. Log every step that fails or is ambiguous.
2. Run SQL Server in Docker (mssql/server:2022-latest, host port 14333, container qa-mssql). Override the connection string with ConnectionStrings__Claims.
3. Check for the Dapr CLI. If it is missing, find the winget package with winget search dapr, install it and run dapr init. Note any Redis 6379 conflict with docker-compose and whether the README handles it.
4. Start docker compose (redis and mailpit), the API, the notification worker and the frontend. Record ports and startup errors.
5. Exercise the API with synthetic data, with scripts in a separate scratch folder. Cover:
   - a clean claim;
   - fraud rules FD001 to FD008, individually and in combinations crossing 75;
   - every validation rule, checking the messages against the brief;
   - the business rules;
   - the OTP flow;
   - the high-risk alert email in Mailpit within 5 minutes, and no alert for a low-risk claim;
   - the investigator queue, review actions and demo reset;
   - database persistence.
6. Use the Playwright browser tools to submit one claim through the UI, check validation messages, open the investigator view and save screenshots.
7. Stop everything you started. Leave the Dapr CLI installed.

Return: a README step log, a results table of every synthetic test, screenshot paths, and a prioritized issue list (Critical, Important, Nice-to-have) with evidence.
````

Result: Copilot worked in a scratch copy of the project, started SQL Server 2022 in Docker, set up the Dapr CLI, ran a 58-case API test script and a browser check, and reported findings by priority (final message at 20:21 UTC). Its main finding was that high-risk alert emails were not delivered. The findings and the fixes made afterwards are recorded in the last section of this document.

## Messages that are not typed user prompts

### System message from the Copilot app (2026-12-01 16:34:15 UTC)

This is an automated message from the Copilot app, sent after the workspace switch. It is not a user prompt.

````text
The current session is now attached to c:\Users\HP\Value Momentum Assignment 1. Continue the user's original task in this workspace. Do not request another session or workspace conversion.
````

### Task prompts Copilot sent to its sub-agents

The log records these as `user.message` events, but Copilot wrote them as instructions for its sub-agents. They are included for completeness.

**S1. 2026-12-01 16:34:38 UTC, sub-agent `brief-inspection`.** Copilot's report: no `docs/brief.md`, no project files, no glossary or ADRs.

````text
In the current workspace, locate docs/brief.md and read it. Also list the existing top-level project files and any GLOSSARY.md or docs/adr decisions relevant to this claims fraud app. Report exact requirements verbatim or concise precise paraphrases, existing project state, and any ambiguities that affect design. Read-only only; do not edit files. Stop after reporting those findings.
````

**S2. 2026-12-01 16:38:02 UTC, sub-agent `read-hackathon-brief`.** Sent after the user supplied the path to the DOCX. Copilot's report summarised the workflow, validations and rules FD001 to FD008.

````text
Read the user's provided document at C:\Users\HP\Downloads\GenAI Usecase Hackathon.docx using available local tools. Extract exact requirements, rule IDs/weights/thresholds, technology constraints, and any claims-workflow definitions or ambiguities relevant to designing the requested claims-fraud app. Also verify whether the empty current workspace has relevant project files if needed. Read-only; no edits. Provide concise, faithful findings and cite any page/section labels if available. Stop after reporting.
````

**S3. 2026-12-01 17:06:10 UTC, follow-up message to a running sub-agent.** Copilot's report listed the exact field list and validation wording.

````text
Same-task follow-up: please extract the exact rule wording and exact full UI field/validation lists from the document, especially boundary language (>, within, more than, days), claim stages/active duplicate requirements, and document verification requirements. Read-only; respond with precise details from the DOCX and then stop.
````

**S4. 2026-12-01 17:12:52 UTC, follow-up message to a running sub-agent.** Copilot then reported the host state: Node 24.12.0, npm 11.7.0 and Git present; .NET SDK, Dapr CLI and SQL Server absent; Docker CLI present but engine not confirmed.

````text
Same-task read-only environment check: report whether the local host has .NET SDK, Node/npm, Dapr CLI, Docker, SQL Server/Express, and Git available (versions/status where quick). Do not install anything or modify files; stop after reporting.
````

## Design decisions from the grilling session

Copilot asked 17 question forms through its `ask_user` tool. The first two (W1, W2) settled the workspace folder. The other 15 forms carried questions Q1 to Q37 (Q3, Q4, Q10 and Q12 were asked twice after a clarification, and Q33 was re-asked as Q36 because its answer came back blank). Each answer below is the user's reply as recorded in the form response.

### Workspace and setup

- **W1.** Copilot asked whether to switch the chat to the repository workspace `C:\Users\HP` and use it directly. Answer: `{"workspace_and_isolation": "Make a new folder called Value Momentum Assignment 1"}`
- **W2.** Copilot asked which exact workspace and task to use. Answer: `{"workspace_and_task": "C:\\Users\\HP\\Value Momentum Assignment 1 — create/use this folder directly (no isolation); switch to the Value Momentum assignment"}`
- **Brief location.** After sub-agent S1 found no `docs/brief.md`, Copilot asked for the path or contents of the brief. Answer: `{"brief_source": "\"C:\\Users\\HP\\Downloads\\GenAI Usecase Hackathon.docx\""}`
- **Q35.** What the build plan should assume about local setup (.NET SDK, Dapr CLI, SQL Server Express, Docker). Answer: `{"build_environment": "Yes — plan for .NET SDK + Dapr CLI + local SQL Server Express + Docker engine for Pub/Sub and email capture"}`

### Stack choice

- **Backend technology.** In the Round 3 introduction (no separate question) Copilot explained that Entity Framework is the .NET ORM, so .NET is the consistent backend choice. This became ADR 0001.
- **Q13.** How Dapr fits the alert flow: the API saves and scores the claim and publishes a high-risk event through Dapr Pub/Sub, and a small notification worker consumes it and sends the email. Answer: `{"dapr_flow": "Yes — Pub/Sub high-risk event to a small notification worker"}` (ADR 0002).
- **Q4.** How the demo email works. The first answer was `{"demo_email": "what is a smtp?"}`. After Copilot explained SMTP and local email capture, the answer was `{"demo_email": "Yes — local capture inbox; do not send real email"}`
- **Q23.** OTP or digital signature step. Answer: `{"otp_flow": "Yes — test OTP through local email capture plus required declarations"}`
- **Q27.** Where uploaded evidence lives. Answer: `{"document_storage": "Yes — private local file storage; metadata/reference in SQL; synthetic files for demo"}`
- **Q24.** How the 80% coverage target is measured. Answer: `{"coverage_scope": "Yes — at least 80% backend testable application/domain line coverage; exclude generated code"}`

### Scoring and thresholds

- **Q1.** What a score above 75 does. Answer: `{"high_score_action": "Yes — investigation and alert only; no automatic denial"}`
- **Q5.** How rule weights combine (weights as points out of 100, summed, capped at 100). Answer: `{"score_aggregation": "Yes — add fired rule weights as points, capped at 100"}`
- **Q19.** Whether to apply the numeric boundaries literally (FD002 at most 30 days, FD004 more than 3, FD005 more than 60 days, FD007 ratio above 0.9 and policy age under 90 days, alert only above 75). Answer: `{"rule_boundaries": "Yes — apply the literal strict operators and stated inclusive 30-day window"}`
- **Q34.** What investigators see when no alert is sent. Answer: `{"below_threshold_visibility": "Yes — show all scored claims/reasons; prioritize and email only scores above 75"}`
- **Q32.** How to prove the five-minute alert target. Answer: `{"alert_sla_measurement": "Yes — analysis completion to captured inbox, at most 5 minutes"}`

### Roles and claimant identity

- **Q3.** Whether to model the insured person separately from the person submitting the claim. The first answer was `{"claimant_identity": "explain what a local smtp is"}`. After the clarification the answer was `{"claimant_identity": "Yes — record insured, filer, relationship and authorization separately"}`
- **Q25.** Whether policyholder, insured person(s) and claimant are three distinct roles. Answer: `{"identity_roles": "Yes — keep policyholder, insured person(s), and claimant distinct; FD004 by policyholder and FD008 claimant vs policyholder"}`
- **Q11.** When FD008 fires. Answer: `{"mismatch_rule": "Yes — fire only for mismatch without supporting authorization/documentation"}`

### Rule semantics (FD001 to FD008)

- **Q8.** Where FD004 counts frequent claims (per insured person across policies). Answer: `{"frequent_claim_scope": "Yes — count insured person's claims across their policies, excluding representative filings"}`
- **Q29.** FD004 scope after the roles were separated. Answer: `{"frequent_policyholder_scope": "Yes — count all claims for same policyholder across all owned policies, including current claim"}`
- **Q20.** Whether FD004 counts the claim being submitted. Answer: `{"count_current_claim": "Yes — current submission counts; the fourth claim triggers"}`
- **Q9.** What makes two submissions the same incident. Answer: `{"incident_identity": "Yes — policy + covered asset + incident type/date-time; same claim type for FD001"}`
- **Q18.** What the FD001 15-day window compares (the brief's JSON names `dateOfIncident`; Copilot proposed submission timestamps). Answer: `{"duplicate_window": "Yes — compare claim submission timestamps for matching claims; document the JSON ambiguity"}`
- **Q14.** What happens when a second claim matches an active incident. Answer: `{"active_duplicate_behavior": "Yes — block second active claim across types, show existing reference, log attempt and fire FD001; closed prior claims can trigger FD001 if same type within 15 days"}`
- **Q21.** What makes a late-filing justification valid. Answer: `{"late_justification": "Yes — reason/evidence required; investigator accepts validity; rule stays until accepted"}`
- **Q7.** How a late-filing explanation works on the form. Answer: `{"late_explanation": "Yes — request explanation/evidence after 60 days; fire FD005 if unjustified"}`
- **Q22.** How police-report verification works in the demo. Answer: `{"police_verification": "Yes — local deterministic valid/invalid report fixture; uploads do not prove authenticity"}`
- **Q6.** What claim amount the form collects. Answer: `{"claim_amount": "Yes — require requested amount; read sum insured from policy"}`
- **Q2.** Whose clock defines odd hours. Answer: `{"odd_hours_timezone": "Yes — incident location local time"}`
- **Q12.** FD003 boundaries. The first answer changed the question: `{"odd_hours_boundary": "no the claim can be submitted anytime, however it should be specified that the agent will only review the case during these specific work hours. it should be communicated in a way saying thank you for submitting your claim we will look into it right away and the resuts of the cliam will be submitted only from 00:00, 04:00"}`. Copilot pointed out that FD003 concerns the incident time and re-asked. Second answer: `{"operational_hours": "Yes — FD003 only uses incident local time 00:00–04:00; alerts are anytime; staff hours are separate, 09:00–17:00 insurer time"}`
- **Q31.** Which time zone the investigator schedule uses. Answer: `{"insurer_timezone": "Yes — Asia/Kolkata (IST)"}`
- **Q17.** Which days investigators are staffed. Answer: `{"staff_days": "Yes — Monday–Friday 09:00–17:00 insurer time; no holiday calendar; alerts always within five minutes"}`

### Claim workflow and scope

- **Q10.** The lifecycle. Copilot first proposed `Submitted -> UnderReview -> AwaitingInformation -> Resolved`. Answer: `{"claim_lifecycle": "No — use a different lifecycle/active definition"}`. Copilot re-asked with a revised lifecycle. Second answer: `{"claim_lifecycle": "Yes — use Submitted, QueuedForInvestigation, UnderInvestigation, AwaitingInformation (if needed), Resolved; active until Resolved"}`
- **Q26.** Which policy types the demo supports. Answer: `{"policy_types": "Yes — support Auto, Health, Home with bounded claim types and conditional fields"}`
- **Q30.** The claim-type matrix (Auto theft/accident, Health medical/injury, Home property damage/theft/natural disaster). Answer: `{"claim_type_matrix": "Yes — Auto theft/accident; Health medical/injury; Home property damage/theft/natural disaster"}`

### Investigator experience and demo data

- **Q15.** How much investigator UI is enough. Answer: `{"investigator_ui": "Yes — queue and detail with reasons, evidence, status, resolve/request info; no advanced case management"}`
- **Q16.** Whether the demo includes synthetic seed data. Answer: `{"seed_data": "Yes — resettable synthetic policies, people and claim histories for rule scenarios"}`

### Communication

- **Q28.** What the investigator email contains. Answer: `{"email_content": "Yes — assigned investigator, reference, score, reasons and queue link; no PII/attachments"}`
- **Q33.** What the claimant sees after submitting and after review. The form response was recorded with only `{"alternative_details": ""}` (blank). Copilot re-asked it as Q36.
- **Q36.** Claimant communication. Answer: `{"claimant_notifications": "Yes — immediate receipt with reference; outcome after resolution; no fraud details"}`

### Alignment

- **Q37.** Whether the full proposed design (Round 13 summary) was agreed before writing the glossary and ADRs. Answer: `{"alignment": "Yes — aligned; create the glossary and warranted ADRs only, no application code", "corrections": ""}`

## Post-build QA and fixes

The Copilot session ended at 20:21 UTC with the QA report from prompt 5. The work after that point was not done with Copilot. QA and fixes were done with Claude Code (Anthropic's coding assistant), using several sub-agents: one for build, tests and coverage, one for a line-by-line audit against the brief, one for an end-to-end run with synthetic claims and a browser, and one for code review. The findings were then fixed in rounds and re-tested.

State at the end of the Copilot session: 42 backend tests, 85.1% backend API line coverage, no frontend tests. QA found that high-risk alert emails were never delivered, that the demo reset could stop the API, that the fraud rules were hard-coded rather than read from the brief's JSON file, and several smaller gaps against the brief.

Changes made in the post-build phase:

- Alert delivery: the notification worker now unwraps Dapr CloudEvents, ignores duplicate events, and the alert email lists the claim details and each fired rule with its reason, severity and action.
- Reliability: the outbox publisher survives database outages (demo reset no longer stops the API); the OTP is checked first and consumed only after the claim is saved; OTP requests are rate limited; concurrent wrong OTP guesses are all counted.
- Fraud rules: loaded from `backend/ClaimsFraud.Api/Config/fraud-rules.json` (the brief's JSON, unchanged), with weights and thresholds derived from it and validated at startup. FD001 follows the brief's conditions (same policy, same claim type, incident dates within 15 days). A genuine policyholder is no longer flagged FD008 for contact differences.
- Validation: the brief's error messages are used word for word; phone, email, location and description checks follow the brief more closely; an unknown or inactive policy returns "Invalid or inactive policy number."
- Data: EF Core migrations replace `EnsureCreated`; a claim status history table records every change; investigators have usernames (three are seeded); fraud flags store severity and action; seeded claims are scored by the same engine as live claims.
- Frontend: split into components, errors shown next to each field, messages visible after submit, readable status names, the claimant-mismatch scenario can be demonstrated, and Vitest tests added.
- Running it: Redis removed from Docker Compose (Dapr provides it), Mailpit pinned, optional SQL Server container, `global.json`, `.gitignore`, `scripts/start-demo.ps1` and `scripts/stop-demo.ps1`, and a rewritten README.
- Documents: `docs/brief.md`, this file and `docs/copilot-capabilities.md`.

Final measured results (2026-12-02): 217 backend tests and 135 frontend tests pass (the frontend count includes the browser demo published on GitHub Pages, also added in this phase). Backend line coverage is 94.7% for the API, 84.8% for the notification worker and 100% for the contracts project; frontend line coverage is 98.51%. A final end-to-end run confirmed that a high-risk claim produces an alert email within seconds.

# GitHub Copilot capabilities considered for ClaimAssist

This document summarises the GitHub Copilot capabilities that were considered and used to build ClaimAssist, the sample application for the Claims Fraud Detection brief (see [brief.md](brief.md)). The brief's deliverable is worded "Summarization of GitHub Copilot capabilities considered for sample application". The evidence comes from Copilot's local session log for the build session on 2026-12-01 (see [copilot-prompts.md](copilot-prompts.md) for the prompts). Counts below are taken from that log.

## Session facts

- Tool: GitHub Copilot in agent mode. The log records the producer as `copilot-agent`, Copilot version 1.0.114, with model selection set to "auto". The session file records the client as `vscode-agent-host`, so the session ran in VS Code.

Scope: this document covers what Copilot did in that session (2026-12-01, 16:19 to 20:21 UTC). The QA findings at the end of the session were fixed afterwards with Claude Code, not Copilot; see "Post-build QA and fixes" in [copilot-prompts.md](copilot-prompts.md#post-build-qa-and-fixes). Figures below are from the Copilot stage unless stated otherwise.
- Models recorded on assistant messages: `gpt-6-luna` (691 messages), `mai-code-2-flash` (13), `gpt-5.6-luna` (3). A smaller model, `gpt-5.4-nano`, appears on two internal model calls. The model names are quoted as logged.
- Session size: 714 assistant messages, 454 tool executions (181 PowerShell commands, 96 file views, 45 `apply_patch` edits, 38 `rg` searches, 17 `ask_user` forms, 12 glob searches, 11 Playwright script runs), 505 permission requests, 3 context compactions, 3 checkpoints.
- Context window: compaction events record a token limit of 272,000.

## Capabilities used

### Agent mode: multi-file edits and terminal commands

What it is: Copilot plans a task, reads and edits files across the workspace, and runs terminal commands, asking for permission before actions that need it.

How it was used here: after the prompt "go ahead and make the aplication", Copilot created the .NET solution (`ClaimsFraud.sln`, with `ClaimsFraud.Api`, `ClaimsFraud.Contracts`, `ClaimsFraud.NotificationWorker` and `ClaimsFraud.Tests`), the Vite React TypeScript frontend, Docker Compose and Dapr component files, and the README. Edits were made mostly with `apply_patch` (45 calls) and commands with PowerShell (181 calls). The log holds 505 permission requests and 505 completions, so tool actions went through the permission mechanism.

Limits observed:
- The first implementation pass was not compile-ready. Copilot's own checkpoint listed five known compile problems (a missing form property, a response record with the wrong number of fields, a `required` member initialised in the wrong order, a missing `MailKit` import and a broad `catch`) that it then fixed.
- The build summary at 18:05 UTC said a live SQL Server, Dapr and Mailpit smoke test had not been run. The later QA run found defects that unit tests had not shown (see "Debugging from logs and QA" below).

### Agent skills

What it is: skills are folders with a `SKILL.md` that Copilot loads on request to follow a defined workflow. Matt Pocock's set was installed with `npx skills@latest add mattpocock/skills`. Copilot reported 40 skills installed, into `C:\Users\HP\.copilot\chats\c2526876-1e5c-45d6-a096-5a89b8020a26\.agents\skills\`.

Installed skills (directory names): ask-matt, chief-of-staff, claude-handoff, code-review, codebase-design, diagnosing-bugs, domain-modeling, git-guardrails-claude-code, grill-me, grill-with-docs, grilling, handoff, implement, implement-spec, improve-codebase-architecture, loop-me, migrate-to-shoehorn, perfect-docs, pr, prototype, research, retro, scaffold-exercises, setup-matt-pocock-skills, setup-pre-commit, setup-ts-deep-modules, software-factory, tdd, teach, to-questionnaire, to-spec, to-tickets, triage, wait-what, wayfinder, wizard, writing-beats, writing-for-agents, writing-fragments, writing-shape.

How they were used here, from the `skill.invoked` events:
- `grilling` (16:32 UTC): invoked through the `/grill-with-docs` command. The `grill-with-docs` SKILL.md says to call `grilling` and `domain-modeling`. The interview produced 17 question forms and the agreed design, then `GLOSSARY.md` and two ADRs (`docs/adr/0001-dotnet-efcore-platform.md`, `docs/adr/0002-dapr-pubsub-alert-delivery.md`). The glossary and ADR work is the domain-modeling output; the log shows no separate `skill.invoked` event for `domain-modeling`.
- `typescript-setup` (17:23 UTC): invoked at the start of the build. This skill is not part of the 40 installed skills. Its path is under the VS Code synced agent-plugin folder, so it came from the user's own Copilot customisation.
- The other installed skills (for example `tdd`, `diagnosing-bugs`, `code-review`, `implement`) were available but not invoked in this session.

Limits observed: the skills are instructions, not enforcement. The `grill-with-docs` skill asks for two skill calls and only one is logged. The `/grill-with-docs` prompt also told Copilot that `docs/brief.md` existed, and it did not, so Copilot had to ask for the source document.

### Sub-agents

What it is: Copilot can start a sub-agent with its own task and context and read back a report.

How it was used here: two `general-purpose` sub-agents were started with the `task` tool, `brief-inspection` (16:34 UTC) and `read-hackathon-brief` (16:38 UTC). Both inherited the session model (`gpt-6-luna`). Two later `write_agent` messages sent follow-up tasks (exact field and validation wording at 17:06 UTC, and a host environment check at 17:12 UTC). The reports fed the design interview: rule weights, thresholds, validation wording and the host state (Node and Git present, .NET SDK, Dapr CLI and SQL Server absent).

Limits observed: `brief-inspection` ran before the brief was available and could only report that nothing existed. Sub-agents were read-only by instruction and did not edit the workspace.

### Structured clarifying questions (`ask_user`)

What it is: Copilot presents a form with questions, a recommended answer and answer fields, and waits for the user's reply.

How it was used here: 17 forms, covering 37 numbered design questions (policy, scoring, roles, claim lifecycle, duplicate handling, alerts, time zones, demo data, coverage measurement). Each question carried a recommendation and a worked example. The answers are listed in [copilot-prompts.md](copilot-prompts.md) and were turned into `GLOSSARY.md` and the ADRs.

Limits observed:
- Two answers did not answer the question asked (Q3/Q4 were answered with "explain what a local smtp is" and "what is a smtp?") and Copilot re-asked after explaining.
- One answer came back blank (Q33) and was re-asked as Q36.
- On Q10 the user chose "No" without a replacement, and on Q12 proposed a different meaning for the 00:00 to 04:00 window. Copilot pointed out that the brief's FD003 refers to incident time and re-asked both.

### Scaffolding .NET and React projects

What it is: Copilot generates project structure and configuration from CLI templates and edits.

How it was used here: Copilot searched the web for the current .NET LTS and install method, installed .NET SDK 10.0.404 under `C:\Users\HP\.dotnet`, scaffolded a Vite React TypeScript app and four .NET projects, and wired the solution file.

Limits observed: EF Core 11 was incompatible with .NET 10, so Copilot pinned the SQL Server provider to 10.0.11. NuGet reported vulnerability warnings for a transitive `System.Security.Cryptography.Pkcs` package. Copilot searched for the advisory and resolved the warnings; its final summary reported no vulnerable packages in the API and worker dependency scans. At the start of the build the host had no Dapr CLI or SQL Server; the Dapr CLI was set up later during QA, and the build summary states that no live Dapr run was done in the build turn.

### EF Core and Dapr integration

What it is: generating data-access code with Entity Framework Core and wiring Dapr building blocks.

How it was used here: Copilot produced the EF Core `ClaimsDbContext` and entities for claims, policyholders, insured people, investigators, documents, fraud flags, duplicate attempts and an outbox table. Alerts go through a Dapr Pub/Sub component (Redis) from the API's outbox publisher to a notification worker that sends mail over SMTP to Mailpit. Package versions recorded in the checkpoint: Dapr packages 1.19.1 and MailKit 5.0.0.

Limits observed: the QA run found that the worker threw `ArgumentNullException: Value cannot be null. (Parameter 'address')` at `ClaimsFraud.NotificationWorker/Program.cs` line 25 when handling Dapr deliveries, so no investigator alert email reached Mailpit although the outbox rows were marked published. It also found that the demo reset could stop the API through an unhandled background-service exception, and that Redis in Docker Compose conflicts with Dapr's own Redis on port 6379. The tests did not catch these because they do not run the Dapr path. In this session the schema was created with `EnsureCreated`; the EF Core migrations, the fraud-rules JSON configuration binding and the fixes for these defects were added in the post-build phase with Claude Code.

### Test generation and coverage

What it is: generating unit tests and measuring coverage.

How it was used here: the test project contains scoring, validator, OTP, document storage, police-report verifier and API endpoint tests. Copilot's 18:05 UTC summary reported 42 passing tests and 85.1% backend API line coverage (QA later measured 1613 of 1896 lines, also 85.1%), against the brief's 80% target. The coverage scope was agreed in the design interview (Q24): backend application and domain code, excluding generated code. Scoring boundaries (exactly 60 days, 0.9, 90 days, 75) were agreed in Q19 so they could be tested.

Limits observed: the 85.1% figure is for the backend API project, not for the notification worker or the frontend. The frontend has a build and lint check but no unit tests were reported. The final test suite (about 200 backend tests and 65 frontend tests) and the final coverage figures in the README were produced in the post-build phase with Claude Code, not in this session.

### Debugging from logs and QA

What it is: reading command output, application logs and database state to find defects.

How it was used here: in the QA turn (prompt 5), Copilot ran SQL Server 2022 in Docker, started the API, worker and frontend, ran a 58-case API test script, inspected outbox rows in SQL and worker logs, and used Playwright to drive the UI. It traced the missing alerts to the worker exception above, and the API stop to SQL error 4060 raised in the outbox publisher while the database was dropped during reset. It also separated test-harness mistakes (wrong database for an SQL update, a valid Auto claim nature, a reused policyholder) from product defects.

Limits observed: the first test run showed 46 of 58 passing, and part of the failures were Copilot's own harness errors. The brief file named in the QA prompt was missing, so wording was not compared against the brief in that run.

### Documentation generation

What it is: producing readable project documents from the work in progress.

How it was used here: `GLOSSARY.md` (agreed roles, rules, scoring and workflow terms, including the FD001 "within_15_days" ambiguity), two ADRs, and `README.md` with run steps, seeded scenarios and test commands.

Limits observed: the QA run found README gaps for a fresh machine: bare `dotnet` not on PATH, Dapr initialisation not documented, the deprecated `--components-path` flag, and the Redis port conflict.

### Checkpoints and context compaction for long sessions

What it is: when the conversation approaches the model's token limit, Copilot summarises earlier turns into a checkpoint so the work can continue.

How it was used here: three compactions ran in the background (17:35, 18:01 and 20:02 UTC) at about 218,000 to 226,000 tokens against a 272,000 limit. They removed 316, 306 and 291 messages. Three checkpoint files record the state: `001-building-claims-fraud-app.md`, `002-building-claims-fraud-app.md` and `003-qa-runtime-investigation.md`. Each contains an overview, history, files, technical details and next steps, and the build continued from them.

Limits observed: after compaction Copilot depended on the summary. The QA summary, for example, recorded that the scratch brief file was absent, and some details (the exact failing line numbers) had to be re-found in the code.

## Considered but not used

- Inline code completions as the main method: the log is an agent-mode session and holds no inline completion events. The build was done by prompting the agent, so completions were not part of the evidence for this project.
- Copilot code review on pull requests: no pull request was created. The workspace was a new folder with no commits, so there was nothing to review through GitHub.
- Copilot coding agent on GitHub issues: no issues or remote repository were used for ClaimAssist. The work was done interactively in the local workspace.
- The installed `tdd`, `code-review` and `diagnosing-bugs` skills: available but not invoked. Tests were written alongside the implementation and QA was run through a direct prompt.

## Mapping brief requirements to Copilot capabilities

| Brief requirement | Copilot capability that addressed it | Completed in post-build phase (Claude Code) |
|---|---|---|
| React based interactive UI to submit a claim | Agent mode (multi-file edits), scaffolding of the Vite React app | Component split, per-field errors, UI fixes |
| Backend in .NET to process claim data and apply fraud rules | Agent mode, scaffolding, structured questions (`ask_user`) for rule semantics, sub-agent reading of the brief | Brief's exact validation messages, stricter field checks |
| SQL storage for claims, history, flagged transactions, investigators, policies | EF Core code generation, seed data via agent mode | EF Core migrations, status history table, investigator usernames |
| Rule-based fraud detection FD001 to FD008 and score threshold above 75 | Grilling skill and `ask_user` to settle weights and boundaries, unit test generation for boundaries | Rules loaded from the brief's JSON file, FD001 aligned to the brief |
| Automated email alerts within 5 minutes | Dapr Pub/Sub integration, Mailpit setup, QA debugging from logs (found the worker defect) | Worker defect fixed, alert email with claim details |
| Unit testing with 80% coverage | Test generation and coverage measurement (42 tests, 85.1% reported) | Backend and frontend test suites raised above 80% (see README) |
| DAPR framework and Entity Framework | EF Core and Dapr integration, documented in ADR 0001 and ADR 0002 | Migrations, outbox resilience |
| GitHub Copilot prompts deliverable | Session log export, see [copilot-prompts.md](copilot-prompts.md) | Log exported and documented |
| Business rules (one active claim per incident, auto-policy documents, injury documents) | Structured questions for lifecycle and duplicate handling, agent-mode implementation, QA test script | Retested end to end |
| Documentation of decisions | Documentation generation (`GLOSSARY.md`, ADRs, README), checkpoints | README rewrite, GLOSSARY updates |

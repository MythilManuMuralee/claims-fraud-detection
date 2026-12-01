# ClaimAssist

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/MythilManuMuralee/claims-fraud-detection?quickstart=1)

Live browser demo: https://mythilmanumuralee.github.io/claims-fraud-detection/

The live demo runs the same fraud rules (`fraud-rules.json`) and validation entirely in your browser, with sample data and a built-in Demo inbox in place of Mailpit. It is not the full application: the .NET API, SQL Server, Dapr and the email worker run only from this repository (see [Quick start](#quick-start)).

ClaimAssist is a claims intake and fraud-detection demo built for the Claims Fraud Detection hackathon brief. A policyholder submits a claim through a four-section form, the .NET API scores it against eight configurable fraud rules, and claims scoring above 75 are emailed to an investigator through Dapr pub/sub. Investigators work from a queue that lists every claim with the rules that fired and the reason for each.

The problem it addresses: insurers receive claims that look valid on the surface but match known fraud patterns (duplicates, odd-hour incidents, claims shortly after a policy starts, unverifiable police reports). Checking these by hand is slow and inconsistent. ClaimAssist applies the same rules to every claim, shows the reasons, and alerts an investigator within the five-minute target in the brief.

All data is synthetic. There is no authentication; do not enter real personal data.

## Run in the browser (Codespaces)

The repository has a dev container (`.devcontainer/devcontainer.json`), so the whole app can run in a GitHub Codespace without installing anything locally. Open it with the badge at the top of this file, or go to https://codespaces.new/MythilManuMuralee/claims-fraud-detection?quickstart=1 and choose "Create new codespace". You must be signed in to GitHub.

What happens:

1. The codespace is created on a machine with at least 4 cores and 8 GB of memory (SQL Server needs the memory). The dev container installs the .NET 10 SDK, Node 24, Docker (docker-in-docker) and the Dapr CLI, then restores the .NET tool, builds the solution and runs `npm ci` in `frontend/`.
2. When the codespace starts, `scripts/start-demo.sh` runs in the background. It runs `dapr init` on the first start, starts Mailpit and SQL Server 2022 in Docker, starts the API and notification worker under Dapr, and starts the Vite client. The API applies migrations and seeds the demo data. Progress is in `logs/start-demo.log`.
3. Port 5173 opens in the browser when it is forwarded. If it does not, open the Ports tab and open the "ClaimAssist app" port. Open the "Mailpit inbox" port (8025) in a second tab to read OTP codes and alert emails. The "API" port (5071) is only needed for debugging.

Timing, measured locally with the Dev Containers CLI and Docker Desktop on 2026-12-02: about 7 minutes to build the container and run the build steps, then about 2 more minutes for `dapr init`, the SQL Server image pull and the first API start, so about 9 minutes before the app answers. Re-running `scripts/start-demo.sh` with the containers already running took 20 to 30 seconds. Codespaces network speeds differ from this machine, so treat these as an estimate.

To restart the app, or to start it if it is not running, run this in the codespace terminal:

```bash
bash scripts/start-demo.sh      # safe to run again; restarts the API, worker and client
bash scripts/stop-demo.sh       # stops them, Mailpit and SQL Server
```

In a codespace the script sets `Frontend__BaseUrl` and `Frontend__Origins__0` to the forwarded `https://<codespace-name>-5173.app.github.dev` address, so the links in alert emails and the CORS setting match the browser address. The demo walkthrough below applies unchanged; use the forwarded URLs in place of `http://localhost:5173` and `http://localhost:8025`.

Codespaces usage counts against the monthly included quota of the GitHub account that owns the codespace, and a running codespace uses that quota until it stops. See [GitHub Codespaces billing](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces). Stop or delete the codespace when finished.

## Browser demo (GitHub Pages)

The Pages site is the normal React client built in demo mode, with an in-browser implementation of the API in `frontend/src/demo/` in place of the .NET API.

- Build: `cd frontend; npm run build:demo` (that is `vite build --mode demo`). It uses the base path `/claims-fraud-detection/` and writes `frontend/dist-demo/`. `npm run build` and `npm run dev` are unchanged and contain none of the demo code. Preview the demo build with `npx vite preview --mode demo`.
- Backend: `src/api/client.ts` sends every request to `src/demo/backend.ts` when the mode is `demo`. The backend imports `backend/ClaimsFraud.Api/Config/fraud-rules.json` directly and derives its thresholds the same way as `FraudRulesOptions`. It ports scoring (FD001 to FD008, alert strictly above 75), the server validation messages, required documents, OTP (6 digits, 10 minutes, 5 attempts, 5 codes per minute), the one-active-claim-per-incident 409, investigator actions and the dashboard. The seed data is the data of `DemoDataSeeder.cs`, and its scores come from the demo scoring code. "Today" is the Asia/Kolkata date, as on the server.
- Differences from the full application: state is kept in the browser's `localStorage` (key `claimassist-demo-state-v1`), so it is private to each browser and Reset restores the sample data and empties the Demo inbox. Emails (OTP, receipt, high-risk alert) appear in the Demo inbox page instead of Mailpit. Uploaded documents are recorded by file name and size only. The inactive policy `AU1234567896` is listed in the claim form so the inactive-policy message can be reached from the form.
- Deployment: `.github/workflows/pages.yml` runs the frontend tests and `npm run build:demo` on every push to `main`, then publishes `frontend/dist-demo` with GitHub Pages. In the repository settings, set Pages source to "GitHub Actions".

## Deliverables

| Deliverable | Where |
|---|---|
| Working application (React client, .NET API, notification worker) | This repository; start it with `scripts/start-demo.ps1` (see [Quick start](#quick-start)) |
| Copilot prompts used to build it | [docs/copilot-prompts.md](docs/copilot-prompts.md) |
| Copilot capabilities considered and used | [docs/copilot-capabilities.md](docs/copilot-capabilities.md) |
| The brief, as provided | [docs/brief.md](docs/brief.md) |
| Domain terms and interpretations | [GLOSSARY.md](GLOSSARY.md) |
| Architecture decisions | [docs/adr](docs/adr) |

## Architecture

```mermaid
flowchart LR
    Claimant([Claimant]) --> UI[React client<br/>Vite, port 5173]
    Investigator([Investigators]) --> UI
    UI -->|REST /api| API[ClaimsFraud.Api<br/>.NET 10, EF Core<br/>port 5071]
    API --> DB[(SQL Server<br/>Express or Docker)]
    API -->|same transaction| Outbox[(Notification outbox<br/>table)]
    Outbox -->|publisher| Dapr{{Dapr pub/sub<br/>Redis, topic high-risk-alerts}}
    Dapr --> Worker[ClaimsFraud.NotificationWorker<br/>port 5072]
    Worker -->|SMTP 1025| Mailpit[[Mailpit<br/>UI 8025]]
    Mailpit -.->|alert email| Investigator
    API -->|OTP email| Mailpit
```

Components:

- `frontend/`: React and Vite client. Claim form, claim detail panel, investigator queue, demo reset button. Tests with Vitest.
- `backend/ClaimsFraud.Api`: minimal API. Validation, OTP, fraud scoring, EF Core migrations, demo data seeder, outbox publisher.
- `backend/ClaimsFraud.NotificationWorker`: Dapr subscriber that renders and sends the alert email, with duplicate-event protection.
- `backend/ClaimsFraud.Contracts`: the alert event shared by both services.
- `backend/ClaimsFraud.Tests`: xUnit tests for the API and the worker.
- `dapr/components/pubsub.yaml`: Redis pub/sub component (the `dapr_redis` container from `dapr init`).
- `docker-compose.yml`: Mailpit, plus an optional SQL Server 2022 container (profile `sql`).

## Brief compliance

| Brief item | Implemented in | How to see it in the demo |
|---|---|---|
| Story 1: claim form with the listed fields in four numbered sections on one page (policy, claim type, incident, third party, police report, injuries, claimant, declarations, OTP). Policy type is not a separate input: it is taken from the selected policy, and the server still rejects a mismatch | `frontend/src/components/ClaimForm.tsx`, `frontend/src/lib/validation.ts` | Open http://localhost:5173 and use the claim form |
| Story 1: validation table (policy format and active, type match, incident date, time, location, description, police fields, claimant, email, phone, declarations) | `backend/ClaimsFraud.Api/Services/ClaimFormValidator.cs` (server), `frontend/src/lib/validation.ts` (same rules in the browser) | Submit with a bad value, or use policy `AU1234567896` for "Invalid or inactive policy number." |
| Story 1: business rules (past incident date inside policy period, auto needs licence and registration, injury needs medical document, third party needs police report, one active claim per incident) | `ClaimFormValidator.cs`, duplicate handling in `Services/ClaimSubmissionService.cs` | Tick "third party" without a police report; submit the same incident twice |
| Story 1: digital signature or OTP | `Services/OtpService.cs`, `Services/SmtpEmailSender.cs`, `POST /api/otp/send` | Click the OTP button, read the code in Mailpit |
| Story 1: claim reference number | `ClaimSubmissionService.cs` (format `CLM-<year>-<6 digits>`) | Shown after submit and in the confirmation email |
| Story 2: real-time fraud detection and score per claim | `Services/FraudScoringService.cs`, `Config/fraud-rules.json` | Submit a claim; the score and fired rules appear in the queue and claim panel |
| Story 2: thresholds and repeat claims flagged | Rules FD001 to FD008 in `fraud-rules.json`, evaluated in `FraudScoringService.cs` | Seeded claims below |
| Story 3: SQL storage with history, persistent flags, investigators table, policies table | `Data/ClaimsDbContext.cs`, `Models/Entities.cs`, `Data/Migrations/`, `Services/ClaimHistory.cs` | Open the database in SSMS ([Viewing data](#viewing-data-in-ssms)); the claim panel shows status history |
| Story 4: email when score is above 75, with details and reasoning | `Services/NotificationOutboxPublisher.cs`, `NotificationWorker/AlertWorker.cs` (email lists claim details, each rule, its reason, severity and action) | Submit a claim that scores above 75, open Mailpit |
| Story 4: alert within 5 minutes | Outbox publisher retries with backoff; worker sends on receipt (see [ADR-0002](docs/adr/0002-dapr-pubsub-alert-delivery.md)) | Alert normally arrives within seconds |
| Rules configuration JSON | `backend/ClaimsFraud.Api/Config/fraud-rules.json`, validated at startup by `Services/FraudRulesOptions.cs` | Edit a weight, restart the API, scores change |
| Prerequisite data: policies, investigators, rules | `Services/DemoDataSeeder.cs` (11 policies, 3 investigators, 12 claims), `fraud-rules.json` | Queue after first start |

## Prerequisites

Install with winget (all ids below were checked with `winget show --id <id> --exact` on this machine):

| Tool | Command |
|---|---|
| .NET 10 SDK | `winget install --id Microsoft.DotNet.SDK.10` |
| Node.js 22.22.2 or later 22.x, or 24.15 or later (includes npm) | `winget install --id OpenJS.NodeJS.LTS` |
| Docker Desktop | `winget install --id Docker.DockerDesktop` |
| Dapr CLI | `winget install --id Dapr.CLI` |
| SQL Server 2022 Express (only for `-SqlMode Express`) | `winget install --id Microsoft.SQLServer.2022.Express` |
| SQL Server Management Studio (optional, to view data) | `winget install --id Microsoft.SQLServerManagementStudio.22` |

After installing, once only:

```powershell
dapr init
```

Older Node versions run the app but `npm install` prints `EBADENGINE` warnings, because jsdom (used by the frontend tests) requires Node `^22.22.2 || ^24.15.0 || >=26.0.0`.

`dapr init` needs Docker running. It creates the `dapr_redis` container on port 6379, which the pub/sub component uses. SQL Server Express is not needed if you use `-SqlMode Docker`. `global.json` pins SDK 10.0.100 and allows later feature bands.

## Quick start

From the repository root, in Windows PowerShell:

```powershell
# Option A: SQL Server in Docker (no SQL Express needed)
powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -SqlMode Docker

# Option B: SQL Server Express installed locally as .\SQLEXPRESS
powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -SqlMode Express
```

The script finds `dotnet` and `dapr` even when they are not on PATH, checks that Docker and `dapr_redis` are running, starts Mailpit (and SQL Server in Docker mode), restores tools, builds the solution once, starts the API and worker under `dapr run` (logs in `logs/`), runs `npm install` if needed, starts Vite, and waits for `http://localhost:5071/api/health`. It prints the URLs when ready:

- App: http://localhost:5173
- API health: http://localhost:5071/api/health
- Mailpit: http://localhost:8025

The first Docker run downloads the SQL Server image, which can take several minutes. Stop everything with:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\stop-demo.ps1
```

This stops the two Dapr apps, the Vite server, Mailpit and the SQL Server container. The Dapr containers (`dapr_redis` and others) are not touched.

The Docker SQL Server uses the SA password `Claims_Demo_Passw0rd!`. It is a public demo value stored in `docker-compose.yml`, valid only for a throwaway local container. Do not reuse it.

### Manual steps (fallback)

```powershell
docker compose up -d mailpit
docker compose --profile sql up -d sqlserver     # Docker SQL mode only
$env:ConnectionStrings__Claims = "Server=localhost,1433;Database=ClaimsFraudDemo;User Id=sa;Password=Claims_Demo_Passw0rd!;TrustServerCertificate=True;MultipleActiveResultSets=true"   # Docker SQL mode only
$env:ASPNETCORE_ENVIRONMENT = "Development"      # enables the demo reset endpoint

dotnet build ClaimsFraud.sln
dapr run --app-id claims-api --app-port 5071 --resources-path dapr/components -- dotnet run --no-build --project backend/ClaimsFraud.Api --urls http://localhost:5071
# second terminal, same environment variables:
dapr run --app-id claims-notification-worker --app-port 5072 --resources-path dapr/components -- dotnet run --no-build --project backend/ClaimsFraud.NotificationWorker --urls http://localhost:5072
# third terminal:
cd frontend; npm install; npm run dev
```

The API applies EF migrations and seeds demo data on first start. The default connection string targets `localhost\SQLEXPRESS` with Windows authentication and the database `ClaimsFraudDemo`.

## Viewing data in SSMS

| | SQL Server Express | Docker |
|---|---|---|
| Server name | `localhost\SQLEXPRESS` | `localhost,1433` |
| Authentication | Windows Authentication | SQL Server Authentication, login `sa`, password `Claims_Demo_Passw0rd!` |
| Connection option | Trust server certificate | Trust server certificate |
| Database | `ClaimsFraudDemo` | `ClaimsFraudDemo` |

The tables correspond to the entities in `backend/ClaimsFraud.Api/Models/Entities.cs` (policies, investigators, claims, fraud flags, status history, documents, duplicate attempts, notification outbox).

## Demo walkthrough (5 minutes)

1. Run the start script and open http://localhost:5173 and http://localhost:8025 in two tabs.
2. Read the queue. The seeded claims (scores come from the weights in `fraud-rules.json`):

   | Policy | Rule shown | Score | Alert (above 75) |
   |---|---|---|---|
   | `AU1234567890` | FD002 vehicle theft on a 10-day-old policy | 70 | No |
   | `HM1234567891` | FD005 filed 70 days after the incident | 65 | No |
   | `AU1234567892` | FD006 unverifiable police report | 95 | Yes |
   | `AU1234567891` | FD007 accident claim for 95% of sum insured on a young policy | 88 | Yes |
   | `AU1234567895` | FD003 incident at 02:15 | 40 | No |
   | `HM1234567890` | FD003 plus FD004 (4 claims in 12 months) | 100 | Yes |
   | `HL1234567890` | FD008 claimant differs from policyholder, no authorization | 70 | No |
   | `AU1234567893` | FD001 duplicate of an earlier claim | 90 | Yes |
   | `HM1234567892` | none: parent claimant with an authorization PDF | 0 | No |

   Three older resolved claims (policies `AU1234567894`, `HM1234567890`) provide history for FD004. Seeded claims use the same reference format as live ones (`CLM-<year>-<6 digits>`), and every seeded score is produced by the same scoring engine as a live claim. Seeded claims do not send alert emails. Open any claim to see each rule, its reason, severity and action, and its status history.
3. Submit a new claim. Pick a seeded policy, for example `AU1234567895` (an Auto policy). Every submission needs a fresh OTP: enter the claimant email, click the OTP button, read the 6-digit code in Mailpit and enter it. At most 5 codes can be requested per minute. Auto policies also need a driver licence number, a vehicle registration, and uploads of the driver licence and vehicle registration documents (PDF, PNG or JPEG, 10 MB or less each, 30 MB in total). Tick both declarations and submit. The reference `CLM-<year>-<number>` is shown and a receipt email appears in Mailpit.
4. Trigger an alert. On `AU1234567895`, choose Accident, an incident date about 30 days ago, time `02:30`, tick "A police report was filed" with number `BAD12345` and station `Unknown Station`, and upload a police report document (required whenever a report is filed), plus the Auto fields and documents from step 3. FD003 (0.40) and FD006 (0.95) fire, so the score is 100. Within seconds Mailpit shows "High-risk claim ... (score 100)" sent to `investigator.demo@example.test`, listing each rule with reason, severity and action. A claim that fires only FD003 scores 40 and sends nothing. The queue updates the alert status by itself while it shows "Queued for email".
5. Verified police reports. The demo verifier accepts only these pairs (report number, station), case-insensitive: `MH20260001` / `Central Police Station`, `DL20260002` / `North Police Station`, `KA20260003` / `City Police Station`. Using one of them does not fire FD006. Any other pair does.
6. Inactive policy. Enter `AU1234567896` to see "Invalid or inactive policy number."
7. Claimant mismatch. Untick "I am the policyholder", enter another person's details and leave the authorisation document empty (it is optional). FD008 fires (70). With the document attached, it does not.
8. Reset. Use "Reset synthetic demo data" in the strip under the "Investigator workspace" heading (two-step confirmation) to drop and reseed the database. It only works when the API runs in the Development environment, which the start script sets. Mailpit is not cleared, so old emails can show claim references that are reused after the reset.

## Fraud scoring

Rules and weights come from `backend/ClaimsFraud.Api/Config/fraud-rules.json`:

| Rule | Name | Weight |
|---|---|---|
| FD001 | Duplicate Claims | 0.90 |
| FD002 | Stolen Vehicle Recently Insured | 0.70 |
| FD003 | Unusual Claim Time | 0.40 |
| FD004 | Frequent Claims | 0.60 |
| FD005 | Delayed Claim Filing | 0.65 |
| FD006 | Invalid Police Report | 0.95 |
| FD007 | High Claim Amount vs Policy Sum Insured | 0.88 |
| FD008 | Inconsistent Claimant Information | 0.70 |

`score = min(100, sum of fired weights x 100)`. An alert is sent only when the score is strictly above 75. The score is a review priority, not a probability of fraud.

Worked examples:

- FD003 only: 0.40 x 100 = 40. No alert.
- FD002 + FD003: (0.70 + 0.40) x 100 = 110, capped to 100. Alert.
- FD005 only: 65. No alert. FD007 only: 88. Alert.

With the shipped weights a live claim cannot score exactly 75 or 76 (single-rule scores jump from 70 to 88), so the boundary is shown by unit tests in `backend/ClaimsFraud.Tests/FraudScoringServiceTests.cs` (75 is not high risk, 76 is).

[GLOSSARY.md](GLOSSARY.md) records how each rule condition was interpreted (for example, FD007 uses a ratio strictly above 0.9 and a policy younger than 90 days).

## Tests and coverage

```powershell
# Backend (from the repository root)
dotnet test ClaimsFraud.sln --collect:"XPlat Code Coverage" --settings backend/ClaimsFraud.Tests/coverlet.runsettings

# Frontend
cd frontend
npm run coverage
```

Measured on this machine on 2026-12-02:

| Suite | Tests | Coverage |
|---|---|---|
| Backend (xUnit, coverlet) | 217 passed, 0 failed | Lines: ClaimsFraud.Api 94.7%, NotificationWorker 84.8%, Contracts 100%. Branches: Api 83.0%, NotificationWorker 71.0% |
| Frontend (Vitest, v8, includes the browser-demo backend) | 135 passed | Statements 97.82%, branches 91.49%, functions 95.82%, lines 98.51% |

`backend/ClaimsFraud.Tests/coverlet.runsettings` excludes EF migrations, the design-time DbContext factory and the two `Program.cs` entry points, because they are generated or host wiring rather than testable logic. The optional DNS email-domain resolver (off by default) is marked `[ExcludeFromCodeCoverage]` because it needs live DNS. The coverage report is written to `backend/ClaimsFraud.Tests/TestResults/<guid>/coverage.cobertura.xml`.

## How this was built

The application was built in a GitHub Copilot agent session in VS Code, using Matt Pocock's agent skills for the design interview. Every prompt and design answer from that session is in [docs/copilot-prompts.md](docs/copilot-prompts.md), and the capabilities used are summarised in [docs/copilot-capabilities.md](docs/copilot-capabilities.md). Copilot's own QA run at the end of the session found defects (alert emails not delivered, demo reset stopping the API, README gaps). Those defects, and the remaining gaps against the brief, were fixed afterwards with Claude Code; the changes are listed in [Post-build QA and fixes](docs/copilot-prompts.md#post-build-qa-and-fixes).

## Design decisions

- [ADR-0001: .NET with Entity Framework Core](docs/adr/0001-dotnet-efcore-platform.md)
- [ADR-0002: Dapr pub/sub for alert delivery](docs/adr/0002-dapr-pubsub-alert-delivery.md)
- [GLOSSARY.md](GLOSSARY.md): terms, rule interpretations, alert threshold and SLA.

## Known limits

- No authentication or authorization. Anyone who can reach the app can see every claim.
- OTP and police report verification are simulated. The OTP is emailed to Mailpit; the police verifier uses a fixed list of three reports.
- All data is synthetic. Do not enter real personal information.
- The worker's idempotency store (which alert events were already emailed) is in memory. After a worker restart, a redelivered event can produce one duplicate email.
- Databases created before EF migrations were introduced must be dropped once (for example `DROP DATABASE ClaimsFraudDemo`) so that migrations can create the schema.
- Uploaded documents are stored on local disk under `App_Data/uploads`.
- Requests are limited to 30 MB in total and 10 MB per file. Larger uploads get the message "The uploaded files are too large. Each file must be 10 MB or less and the total upload must stay under 30 MB."

## Troubleshooting

- Port 6379 already in use: `dapr_redis` from `dapr init` is expected to hold it. Do not start another Redis. If something else holds the port, stop it and run `dapr uninstall` then `dapr init`.
- `dotnet` or `dapr` not found: the scripts also look in `%USERPROFILE%\.dotnet`, `C:\Program Files\dotnet`, `C:\dapr` and `%USERPROFILE%\.dapr\bin`. Otherwise install them (see Prerequisites) and open a new terminal so PATH refreshes.
- Docker not running: start Docker Desktop, wait for "Engine running", and run the script again. The script stops with a message if `docker info` fails.
- "Dapr is not initialised": run `dapr init` once.
- Port 5071, 5072 or 5173 in use: run `scripts\stop-demo.ps1`, or close the program holding the port.
- Port 1433 in use in Docker mode: another SQL Server is running locally. Use `-SqlMode Express` or stop it.
- API does not become healthy: read `logs\api.err.log` and `logs\api.log`. A wrong SQL mode is the usual cause (Express not installed, or Docker SQL not ready).
- No alert email: check `logs\worker.log` and that Mailpit is up on port 1025. The alert is sent only when the score is above 75.

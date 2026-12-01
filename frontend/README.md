# ClaimAssist frontend

React 19 + Vite + TypeScript UI for the claims fraud detection demo: a policyholder claim form and an investigator queue with explainable fraud scores.

## Run

The API must be running (default `http://localhost:5071`). The Vite dev server proxies `/api` to it.

```
npm install
npm run dev
```

Set `VITE_API_BASE` to call an API on another origin instead of the proxy.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Type-check and production build to `dist/` |
| `npm run lint` | oxlint |
| `npm test` | Vitest unit and component tests (jsdom, fetch mocked) |
| `npm run coverage` | Tests with v8 coverage report (`coverage/`) |

## Layout

- `src/api/client.ts`: fetch wrapper; `ApiRequestError` carries ValidationProblem field errors.
- `src/lib/validation.ts`: client-side rules mirroring the brief, and server-error-to-field mapping. The server remains the source of truth.
- `src/lib/format.ts`: date, time, currency helpers.
- `src/components/`: `ClaimForm`, `InvestigatorQueue` (queue and demo reset), `ClaimPanel` (claim detail), shared UI in `ui.tsx`.
- `src/test/`: fixtures and the fetch mock used by tests.

# Alex Job Career Command Center

A privacy-safe public v1.2 of a local-first job-search application. It combines live vacancy discovery, evidence-based job evaluation, application tracking, bilingual ATS-friendly document generation, and an isolated multi-user resume workspace in one responsive dashboard.

This repository is designed for technical review. All candidate details, employers, dates, metrics, mailbox evidence, applications, and commute origins are fictional or generic. The operational repository and runtime data remain private.

## What it demonstrates

- Parallel search across structured APIs, employer career pages, job boards, recruiters, and regional sources
- Canonical URL and company/title/location deduplication
- Job freshness, hard-blocker, requirement/evidence, interview-fit, opportunity-quality, and application-priority analysis
- Responsive list and board views with instant local filtering
- SQLite as the source of truth, with serialized spreadsheet mirroring and dated backups
- Application lifecycle history with preserved event timestamps
- German and English CV and cover-letter generation from one evidence map
- Versioned application packages, editable previews, DOCX/PDF exports, and restoration of earlier versions
- Optional Fast Apply email preview with reviewed PDF attachments and explicit Gmail send confirmation
- A4 page-size and page-count checks on generated PDFs before email or browser handoff; archive downloads and manually selected PDFs are unaffected
- Strict separation of verified experience, transferable evidence, learning, gaps, and blockers
- Local-only default binding and ignored runtime/private data
- Separate user accounts with salted scrypt password hashes, server-side sessions, isolated resume uploads, and source-only ATS/job-description refinement
- Per-user Chrome helper exports with isolated credentials and command channels, allowing multiple account-specific helpers in one browser profile
- Protected global administration for the migrated Alex account, including user access, roles, and session revocation

## Architecture

```text
Live sources and saved career state
              |
              v
       search + normalization
              |
              v
 SQLite job/application database ----> responsive dashboard
              |
              +----> spreadsheet mirror and dated backups
              |
              +----> evidence-gated CV and cover-letter packages
```

The browser performs instant filters against SQLite-backed results already loaded from the local server. A live refresh contacts sources, records diagnostics, deduplicates results, rechecks availability, saves SQLite first, and queues the spreadsheet mirror.

## Run locally

Requirements:

- Node.js 22.5 or newer for `node:sqlite`
- Microsoft Edge or Google Chrome for text-based PDF export

Install the public dependencies and start the app:

```powershell
npm install
npm start
```

Open `http://localhost:8787` for the account landing page. After sign-in, **Open career dashboard** loads the existing app at `/dashboard`. The server binds to `127.0.0.1` unless `HOST` is explicitly set. Runtime state is created under `runtime/`, which is ignored by Git. To store runtime files elsewhere, set `ALEX_JOB_DATA_DIR` to an absolute local directory.

The additive account and resume workspace also remains directly available at `/user-space`. Security and evidence boundaries are documented in `USER_SPACE.md`; existing dashboard procedures remain unchanged.

Spreadsheet import/export uses `@oai/artifact-tool` when running inside its supported workspace runtime. The dashboard, SQLite workflow, search, scoring, and document engine remain inspectable independently.

## Validate

```powershell
npm test
npm run audit:public
```

The public audit rejects secrets, non-example email addresses, likely phone numbers, private keys, runtime databases, generated documents, mailbox evidence, private state directories, and private Git history indicators.

## Manual mailbox reconciliation

The dashboard creates a checkpoint-aware, metadata-first reconciliation request for a connected local assistant. Each run follows a bounded set of metadata pages, exact-reads only the oldest complete slice of new plausible lifecycle candidates, and advances the checkpoint only through mail that was fully reviewed. It reconciles only new evidence and checks the web only for useful domains absent from the active registry. This avoids the former 100-message deadlock without repeatedly loading known or irrelevant messages. The public repository contains no mailbox identities, messages, credentials, or reconciliation evidence.

## Privacy model

- `canonical-resume-profile.mjs` contains a clearly fictional profile.
- `gmail-discovered-sources.json` is intentionally empty.
- Email reconciliation accepts only a local ignored evidence file at runtime.
- SQLite, spreadsheets, generated packages, backups, logs, source health, and local configuration are ignored.
- This repository has fresh history; private commits and the private v1.0 tag were not copied.
- Every future mirror must pass the public audit before it can be pushed.

See [PRIVACY.md](PRIVACY.md), [SECURITY.md](SECURITY.md), and [PRODUCTION_BASELINE.md](PRODUCTION_BASELINE.md).

See [PUBLIC_MIRROR_GUARDRAILS.md](PUBLIC_MIRROR_GUARDRAILS.md) for the canonical-repository boundary, safe mirror allowlist, and installed audit-hook workflow.

## Scope and safety

The application prepares and tracks application work and does not submit external forms. Fast Apply can send only after the user reviews an editable recipient, subject, body, and two generated PDF attachments, connects the matching Gmail account with the `gmail.send` scope, confirms in the browser, and presses the final send button. It cannot read Gmail. Generated documents require human review before use. Salary estimates, employer risk, and market signals must remain labelled by evidence type and should not be presented as confirmed facts without a source.

Local Gmail setup is optional. Copy `gmail-oauth.config.example.json` to the ignored `gmail-oauth.config.json`, create a Google OAuth Web Application, and configure the exact local callback URL ending in `/api/gmail/oauth/callback`. Client secrets and refresh tokens are runtime-only and must never be committed.

## License

Copyright 2026 Alex Hasani. All rights reserved. The source is public for portfolio review; no reuse licence is granted at this time.
### V6.1 drafting conventions

The portfolio mirrors the concise operational email and evidence-backed cover-letter conventions: no invented employer needs, unnamed recruitment clients, salary, or dates. The private applicant's preference values, coaching records, and employer case materials are not published in the demonstration.

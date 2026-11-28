# Pixel Syntax Delivery Software — Demo

A standalone delivery operations management software demo by **Pixel Syntax**. This repository is public so prospective clients and developers can review the application structure and features.

> **Demo status:** Source code is available. A working hosted demo, login access, and production readiness have **not** been verified. Please request a walkthrough before relying on a live demonstration.

## Features represented in the codebase

- Rider and employee management
- Fleet and vehicle records
- Attendance and operations dashboards
- Documents and expiry tracking
- Finance and payroll views
- Reports, user access, and administrative tools

Feature availability and behavior depend on deployment configuration. This is a demonstration project, not a promise that every module is production-ready.

## Local development

Requires Node.js and npm.

```bash
npm install
npm run dev
```

To check TypeScript and build the project:

```bash
npm run lint
npm run build
```

Configure required environment variables before using services backed by Supabase, Cloudflare, or object storage. Never commit real credentials, client records, or production data.

## Demo isolation and deployment

The intended demo environment uses a **separate** Supabase project, Cloudflare Worker, and R2 bucket. Do not connect this repository to the Allied production database, Worker, or document bucket.

Planned deployment configuration:

- Worker: `pixel-syntax-delivery-software`
- Domain: `deliverysoftwarepixel.site` (deployment not verified)
- R2 bucket: `pixel-syntax-delivery-demo-documents`
- Build: `npm install && npm run build`
- Frontend environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- Server-side secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SESSION_SECRET`

Keep `SUPABASE_SERVICE_ROLE_KEY` and `WORKER_SESSION_SECRET` server-side only. Use a unique session secret and separate demo resources. Review database migrations in `supabase/migrations` before applying them to a new demo project.

## Contributing

Please open an issue describing the problem or improvement, then submit a focused pull request from a feature branch. Each PR should explain the change and how it was tested. Avoid committing secrets or personal information.

## Project notes

The demo is intended to start without real Allied operational records, personal accounts, government IDs, SIM and vehicle inventories, payroll workbooks, backups, or saved sessions. This is a project intention, **not** a completed security audit of every file or Git history.

**Maintained by Pixel Syntax.**

### Smart Employee Documents (Phase 1)

The Pixel Worker sends original PDF, JPG or PNG bytes to the Gemini Developer API when enabled. The default is Gemini 3.5 Flash-Lite. Upload separate files for distinct documents. A PDF can contain several scanned pages of the same document.

Signed extraction binds the account, action scope, file checksum and extracted fields. For names, Emirates IDs, passport numbers and birth dates, the server uses the signed, sufficiently legible values for matching, duplicate checks and persistence. Resolve apparent discrepancies with a clearer original and a new extraction. Low-confidence identity fields stay out of the save, and conflicting originals block the batch. Operators can still correct other fields such as expiry dates. A new passport number for an existing employee requires matching Emirates ID evidence and separate confirmation.

#### Activation and rollback

1. Use a separately authorized Pixel staging database and private R2 bucket with synthetic rows and documents. The hosted PR preview is asset-only and blocks data APIs. No Supabase development branch exists on the reviewed Pixel project.
2. Review [the migration](supabase/migrations/20261128203140_pixel_smart_employee_documents.sql). Read-only Pixel catalog inspection confirmed the employee joining-date constraint, nullable document numbers, the version/file tables and foreign keys, and the existing service-role storage RPC. Apply the migration to staging first and retain a schema-only backup for rollback review. Production application requires separate approval.
3. Add exactly `pixel_smart_employee_documents` to the staging gateway's permitted RPC names. The reviewed Pixel Edge Function has RPC allowlisting and does not include this RPC. Preserve its private Worker credential, tenant boundary, and service-role-only execution. Confirm the existing gateway supports scoped reads of `profiles`, `user_sessions`, `employees`, `branches`, `visa_contractor_types`, `entity_documents` and `document_versions`. Do not add a general RPC passthrough.
4. In staging configure an approved `PIXEL_SMART_UPLOAD_GEMINI_KEY` and independently generated `PIXEL_SMART_UPLOAD_SIGNING_KEY` of at least 32 characters. Set `PIXEL_SMART_UPLOAD_ENABLED=true` in staging only after approval for the synthetic test account. Optionally select an approved model via `PIXEL_SMART_UPLOAD_GEMINI_MODEL`. Real employee documents require separate owner approval.
5. Validate upload, read-back, renewal, rollback and cross-tenant denial in staging. On rollback, disable Smart Upload and drain requests, remove the new gateway allowlist entry, then run [the compatibility rollback](supabase/pixel_smart_employee_documents.rollback.sql). Keep existing records, private objects, dates and receipts. Returning to the previous NOT NULL joining-date constraint would require evidence-backed dates for all affected rows and a separate migration.

Abandoned uploads can leave unreferenced private objects. A staging or production cleanup must compare an appropriately aged object against committed document-file paths before deleting it.

#### Provider privacy and costs

The Gemini Developer API receives the complete original document, which can include a photograph, birth date, address, nationality and government identifiers. Google's terms prohibit sending sensitive, confidential or personal information through Unpaid Services. Before real document processing, the owner must approve an eligible Paid Services account and the applicable data processing addendum, retention and abuse-monitoring terms, processing regions or transfers, staff access, and employee privacy notice. Confirm any jurisdictional requirements separately. Use only the generated synthetic files for provider tests. [Gemini API terms](https://ai.google.dev/gemini-api/terms)

Gemini 3.5 Flash-Lite standard rates checked November 29, 2026 were **USD $0.30 per million input tokens** for text/images and **$2.50 per million output tokens** including thinking. As a planning example, 2,000 input plus 500 billed output tokens costs about **$0.00185 per extraction** or **$1.85 per 1,000**. Four such files cost about **$0.0074 per employee**. PDF page count, images, actual thinking/output tokens and repeat extraction change the total. Confirm actual usage on synthetic staging batches and set an owner-approved budget before activation. This excludes R2, gateway and other infrastructure charges. [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite)

#### Verification

Run `node --import tsx --test tests/smartEmployeeDocuments.test.ts tests/smartEmployeeProvider.test.ts`. The provider tests are blocked unless an approved synthetic key, a fixture directory and the explicit opt-in are supplied. Generate the fixtures with `python tests/generate_synthetic_employee_documents.py /tmp/pixel-synthetic-documents` (Pillow with DejaVu Sans). Set `PIXEL_SYNTHETIC_FIXTURE_DIR`, provide `PIXEL_SYNTHETIC_GEMINI_TEST_KEY` via the approved secure environment, and opt in with `PIXEL_RUN_SYNTHETIC_GEMINI_TESTS=true`.

On disposable PostgreSQL, load the schema fixture, the existing employee-document RPC migration and the Phase 1 migration, then run `tests/smartEmployeeDocuments.transaction.sql`. The reviewer also ran that test on local PostgreSQL 17 against table and constraint definitions captured from the Pixel catalog and the actual storage RPC definition. This does not exercise the remote Edge Function or R2.

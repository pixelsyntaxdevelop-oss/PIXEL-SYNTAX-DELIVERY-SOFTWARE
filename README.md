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

The Cloudflare Worker sends the original bytes of each PDF, JPG or PNG to the Google Gemini Developer API and validates the structured response. A PDF can contain multiple pages of the same document, including scans. Upload separate files for distinct document types. The confidence labels describe model-reported legibility and require human review. Renewal requires a readable Emirates ID or passport number that matches the employee master. A new passport number requires matching Emirates ID evidence and a separate confirmation. The Emirates ID can be marked for verification only when its scan is already on file. Other identity conflicts send the operator back to the original documents and the existing manual identity-correction process.

**Owner approval required before activation.** Original identity documents can contain government identifiers, photographs and other personal information. Enabling this integration sends those files to Google and invokes the retention, processing locations and data-use terms of the account and tier used. Review the [Gemini Developer API terms](https://ai.google.dev/gemini-api/terms) and approve the data-processing arrangement before sending employee documents. Use synthetic documents in staging. No Google subscription, secret, or production switch was provisioned.

1. Review and apply the Smart Employee Documents migration on the Pixel Syntax database only. It allows an unknown joining date, adds document version dates, and creates an idempotent service-role transaction and receipt table. Validate the migration against a schema-only copy of Pixel Syntax before any live application. Existing rows are preserved.
2. If the private ERP database gateway uses an RPC allowlist, allow `pixel_smart_employee_documents` for the Pixel Worker only. Validate its access to the existing tenant-scoped branch, contractor, employee and document records.
3. Provision `PIXEL_SMART_UPLOAD_GEMINI_KEY` and an independent, random `PIXEL_SMART_UPLOAD_SIGNING_KEY` of at least 32 characters as Worker secrets. Optionally set `PIXEL_SMART_UPLOAD_GEMINI_MODEL` to a supported structured-output Gemini model. The default is `gemini-2.5-flash`. Confirm model availability and approved API terms for the selected account.
4. Keep the existing private R2 binding. After owner approval and staging verification, set `PIXEL_SMART_UPLOAD_ENABLED=true` to allow processing. Leave it unset to keep external processing disabled.

The vault keeps the originals and records versions, dates and the acting user. Passport metadata is synchronized in the employee master and shown in Passport Management for employees without a custody record. Physical passport custody continues through its own receipt and return workflow. A retry in the same upload reuses the object keys and the database receipt. An interrupted or abandoned upload can leave unreferenced private objects, so an operational purge must compare against committed document-file paths before removing anything from the Smart Upload prefix.

Run local validation with `node --import tsx --test tests/smartEmployeeDocuments.test.ts`. On an empty disposable PostgreSQL instance, execute the schema fixture, the existing employee-document upload migration, the Smart Employee Documents migration and the transaction test, in that order. The fixtures contain synthetic data and do not exercise the external provider.

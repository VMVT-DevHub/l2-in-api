# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

VMVT (Lithuanian State Food and Veterinary Service) backend for collecting applicant requests: export certificates, veterinary control subject registrations (`animal`), and food business registrations (`food`). Moleculer microservices in TypeScript, PostgreSQL via Knex/Objection, Redis as the Moleculer cacher and session store. Domain names, form field keys and DB columns are in Lithuanian.

## Commands

```bash
yarn install
cp .env.example .env          # then fill in values
yarn dc:up                    # Postgres (port 5144) + Redis (port 5191) via docker compose
yarn dev                      # runs migrations, then moleculer-runner with hot reload + REPL on :3000
yarn build                    # tsc -> dist/
yarn lint                     # eslint
yarn tsc --noEmit             # typecheck (what CI runs)
yarn test                     # runs every test/**/*.spec.ts via test/run.ts
node -r ts-node/register test/reports.certificate.search.spec.ts   # run a single spec
yarn db:migrate               # knex migrate:latest
```

Tests are plain `node:assert/strict` scripts, not Jest (despite `jest.config.js` existing). A spec file just executes assertions at top level; `test/run.ts` requires each one. Test pure functions exported from services (e.g. `filterCertificateRows`) rather than booting a broker.

CI (`.github/workflows/ci.yml`, on PRs to `main`/`develop`) runs typecheck, `yarn test`, and a Docker build. A husky pre-commit hook runs lint-staged (prettier + eslint). `main` auto-deploys to test; production deploys from a GitHub release.

## Local data setup

- `NODE_ENV=local` additionally runs `database/migrations-local/`, which creates the classifier tables and the `vks` / `export` schemas that in real environments are owned by other systems. Production only runs `database/migrations/`.
- Classifier CSVs are tracked in the root `seed/` folder, but services read them from `database/seed/` (gitignored). Copy `seed/*.csv` into `database/seed/` before first `yarn dev`. Seeding (`seedCsv` in `mixins/database.mixin.ts`, and custom seeders in `decisions*.service.ts`) only runs when `NODE_ENV=local`.
- `http/requests.http` + `http/http-client.env.json.example` are REST-client scratch requests.

## Architecture

### Gateway and auth (`services/api.service.ts`)

- All HTTP goes through moleculer-web with `autoAliases`: routes come from each action's `rest:` definition. **An action is only reachable over HTTP if it is listed in `API_WHITELIST`** at the top of this file. Adding a REST action means adding it there too.
- Two routes with identical behaviour: `''` (default app) and `/vks/api` (VKS app). `authenticate` sets `ctx.meta.appVariant` to `'vks'` or `'default'` based on route path or host; `formTypes` uses this to pick the forms dir (`VKS_FORMS_DIR`, falling back to `forms/`).
- Auth is a `vmvt-auth-token` JWT cookie (`ACCESS_JWT_SECRET`) pointing at a Redis session `sess:<sid>`; the gateway rebuilds `ctx.meta.session` (`user`, `activeOrgCode`, `companyCode`, `roles`, `ak`) on each request. Login is via VIISP / e.vartai in `auth.service.ts`.
- Every action requires a session unless the action or its service settings declare `auth: RestrictionType.PUBLIC`.
- `onError` hides error details from clients: everything becomes `Invalid request` / `Internal server error`. Check server logs for the real error.

### Data services

- DB-backed services use `mixins/database.mixin.ts`, which wraps `DatabaseMixin` from `@aplinkosministerija/moleculer-accounts` (built on `@moleculer/database`). Fields, `populate`, `set`, `validate` hooks, scopes and default scopes are declared in `settings.fields` / `settings.scopes`. `knexSnakeCaseMappers` means camelCase in code, snake_case in DB.
- `types/constants.ts` provides `COMMON_FIELDS` (createdBy/At, updatedBy/At, soft delete) and `COMMON_SCOPES`. `utils/scopes.ts` holds row-visibility scopes: users see rows for their active org (`companyCode`), or their own rows with `companyCode = null` when acting as a natural person. VKS/export decision services use their own variants keyed on `ak` / org code.
- `decisions`, `decisions.export` and `certificates` read from the separate `vks` / `export` schemas (`VKS_DB_SCHEMA`, `EXPORT_DB_SCHEMA`), not from `DB_SCHEMA`.

### Forms (`forms/`)

- Layout: `forms/<formType>/config.json` (title, report `columns`, optional `forms` ordering) and `forms/<formType>/<form>/{config,schema,uiSchema}.json`. Shared definitions live in `forms/global/defs.json` and `uiDefs.json`, referenced via `$ref`.
- `formTypes.form` dereferences `$ref`s and replaces any `fetchEnumFrom: "<action>"` property with `enum` values fetched from that action (usually an `options.*` service's `...Ids` action).
- Forms are JSON Schema for the frontend (l2-in-web) and also the server-side validator: `requests.validateData` compiles the schema with Ajv on submit.
- Report `columns` in `config.json` use JSONPath (`path`) into `requests.data` plus an optional named `mapper`; the mappers are implemented in `services/reports.<formType>.service.ts`, so a new mapper name needs code there.
- `requests.data` is also consumed outside this repo (frontend and a PowerApps back-office), so changing a form's shape is a cross-system change. The `form-structure-changes` skill covers this.

### Request lifecycle (`services/requests.service.ts`)

- One `requests` table for all form types; `formType` + `form` (+ optional `formSubtype`) identify the schema, `data` is the JSON payload.
- Statuses (`RequestStatus`): applicants may only move `DRAFT → CREATED/SUBMITTED` and resubmit from `RETURNED`/`REVIEW`; see `validateStatus`. `REVIEW`, `RETURNED`, `REJECTED`, `APPROVED`, `COMPLETED` are set outside the user flow (calls without a user session skip the check).
- Ajv validation is skipped for `DRAFT` and the back-office statuses; it runs for `CREATED`/`SUBMITTED`.
- `setDistrict` derives the responsible district for `animal` requests from activity codes, address IDs (`addresses.findDist`) or coordinates.
- `requests.histories` listens to `requests.created` / `requests.updated` events and writes a history row, taking the `comment` from the top-level HTTP request body.
- Files are stored in SharePoint via Microsoft Graph (`sharePoint.service.ts`, `SHARE_POINT_*` env vars).

### Build output quirk

`yarn start` runs from `dist/`; the Dockerfile copies `database/` into `dist/database/` and `forms/` to `./forms`, so forms are read relative to the working directory, not compiled.

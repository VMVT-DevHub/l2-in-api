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
yarn knex migrate:make <name> --migrations-directory database/migrations   # new migration
```

`knex migrate:make` writes to the last configured migrations dir, which is `database/migrations-local/` when `NODE_ENV=local`, so always pass `--migrations-directory`. Migrations are plain JS using `knex.schema.withSchema(schema)` with `schema` from `DB_SCHEMA`; copy an existing file in `database/migrations/`.

Tests are plain `node:assert/strict` scripts. Jest is not installed; ignore `jest.config.js` and the `jest` block in package.json. A spec file just executes assertions at top level; `test/run.ts` requires each one, and a passing run prints nothing. Test pure functions exported from services (e.g. `filterCertificateRows`) rather than booting a broker. Specs must not import at runtime anything that loads `knexfile.ts` (any service using `mixins/database.mixin.ts`): it throws `No DB_CONNECTION` on import and CI has no env file. Use type-only imports from DB services.

CI (`.github/workflows/ci.yml`, on PRs to `main`/`develop`) runs typecheck, `yarn test`, and a Docker build. A husky pre-commit hook runs lint-staged (prettier + eslint). Pushes to `develop` deploy to test (`deploy-test.yml`, also runnable manually on any branch); production deploys when an `X.Y.Z` tag is pushed, usually via a GitHub release (`deploy-production.yml`).

## Local data setup

- `NODE_ENV=local` additionally runs `database/migrations-local/`, which creates the classifier tables and the `vks` / `export` schemas that in real environments are owned by other systems. Production only runs `database/migrations/`.
- Classifier CSVs are tracked in the root `seed/` folder, but services read them from `database/seed/` (gitignored). Copy `seed/*.csv` into `database/seed/` before first `yarn dev`. Seeding (`seedCsv` in `mixins/database.mixin.ts`, and custom seeders in `decisions*.service.ts`) only runs when `NODE_ENV=local`.

## Architecture

### Gateway and auth (`services/api.service.ts`)

- All HTTP goes through moleculer-web with `autoAliases`: routes come from each action's `rest:` definition. **An action is only reachable over HTTP if it is listed in `API_WHITELIST`** at the top of this file. Adding a REST action means adding it there too.
- Two routes with identical behaviour: `''` (default app) and `/vks/api` (VKS app). `authenticate` sets `ctx.meta.appVariant` to `'vks'` or `'default'` based on route path or host; `formTypes` uses this to pick the forms dir (`VKS_FORMS_DIR`, else `forms/vks`, which isn't in the repo, else `forms/`; so in practice VKS uses the same forms).
- Auth is a `vmvt-auth-token` JWT cookie (`ACCESS_JWT_SECRET`) pointing at a Redis session `sess:<sid>`; the gateway rebuilds `ctx.meta.session` (`user`, `activeOrgCode`, `companyCode`, `roles`, `ak`) on each request. Login is via VIISP / e.vartai in `auth.service.ts`.
- Every action requires a session unless the action or its service settings declare `auth: RestrictionType.PUBLIC`.
- `onError` hides error details from clients: everything becomes `Invalid request` / `Internal server error`. Check server logs for the real error.

### Data services

- DB-backed services use `mixins/database.mixin.ts`, which wraps `DatabaseMixin` from `@aplinkosministerija/moleculer-accounts` (built on `@moleculer/database`). Fields, `populate`, `set`, `validate` hooks, scopes and default scopes are declared in `settings.fields` / `settings.scopes`. `knexSnakeCaseMappers` means camelCase in code, snake_case in DB.
- `types/constants.ts` provides `COMMON_FIELDS` (createdBy/At, updatedBy/At, soft delete) and `COMMON_SCOPES`. `utils/scopes.ts` holds row-visibility scopes: users see rows for their active org (`companyCode`), or their own rows with `companyCode = null` when acting as a natural person. VKS/export decision services use their own variants keyed on `ak` / org code.
- Some services read schemas owned by other systems instead of `DB_SCHEMA`: `decisions` and `options.sgp` use `VKS_DB_SCHEMA` (default `vks`), `decisions.export` uses `EXPORT_DB_SCHEMA` (default `export`), and `certificates` hard-codes `export`.

### Forms (`forms/`)

- Layout: `forms/<formType>/config.json` (title, report `columns`, optional `forms` ordering) and `forms/<formType>/<form>/{config,schema,uiSchema}.json`. Shared definitions live in `forms/global/defs.json` and `uiDefs.json`, referenced via `$ref`.
- `formTypes.form` dereferences `$ref`s and replaces any `fetchEnumFrom: "<action>"` property with `enum` values fetched from that action (usually an `options.*` service's `...Ids` action).
- Forms are JSON Schema for the frontend (l2-in-web) and also the server-side validator: `requests.validateData` compiles the schema with Ajv on submit.
- `formTypes` reads the JSON from disk on every call with no caching, so edits under `forms/` take effect on the next request without a restart, for both the frontend schema and server-side validation.
- Report `columns` in `config.json` use JSONPath (`path`) into `requests.data` plus an optional named `mapper`; the mappers are implemented in `services/reports.<formType>.service.ts`, so a new mapper name needs code there.
- `requests.data` is also consumed outside this repo (frontend and a PowerApps back-office), so changing a form's shape is a cross-system change. The `form-structure-changes` skill covers this.

### Request lifecycle (`services/requests.service.ts`)

- One `requests` table for all form types; `formType` + `form` (+ optional `formSubtype`) identify the schema, `data` is the JSON payload.
- Statuses (`RequestStatus`): `DRAFT`, `CREATED` (first submit), `SUBMITTED` (resubmit), `REVIEW`, `RETURNED`, `APPROVED`, `REJECTED`, `COMPLETED`. Applicant transitions are in `validateStatus`: a new request starts as `DRAFT` or `CREATED`; `DRAFT → DRAFT/CREATED`; `RETURNED`/`REVIEW → SUBMITTED`; `CREATED ↔ SUBMITTED`. `REVIEW`, `RETURNED`, `REJECTED`, `APPROVED`, `COMPLETED` are set by the back-office; calls without a user session skip these checks.
- Whether the applicant can edit at all comes from `hasPermissionToEdit`: `certificate` requests stay editable in `DRAFT`, `CREATED`, `SUBMITTED`, `REVIEW`, `RETURNED`; `animal` and `food` only in `DRAFT` and `RETURNED`. `APPROVED`, `REJECTED`, `COMPLETED` are never editable.
- Ajv validation is skipped for `DRAFT`, `RETURNED`, `REJECTED`, `APPROVED`, `COMPLETED` and runs for `CREATED`, `SUBMITTED`, `REVIEW`, loading the schema through `formTypes.form` so `$ref` and `fetchEnumFrom` are resolved.
- `setDistrict` derives the responsible district for `animal` requests from activity codes, address IDs (`addresses.findDist`) or coordinates.
- `requests.histories` listens to `requests.created` / `requests.updated` events and writes a history row, taking the `comment` from the top-level HTTP request body.

### External integrations

- VIISP auth proxy (`VIISP_HOST`/`VIISP_API_KEY`, overridden by `VKS_VIISP_*` for the VKS variant) for the login ticket and `/roles/<uuid>` for delegated orgs (`auth.service.ts`).
- Registrai API (`REGISTRAI_BASE_URL`, defaults to the test host) for addresses and animals, called through the `http` service.
- SharePoint via Microsoft Graph (`sharePoint.service.ts`). Credentials and drives are picked per `certType`: `ser` uses `SHARE_POINT_*`, `vet` uses the `*_VET` variants. The service calls `broker.fatal` at startup if SharePoint variables are missing and `NODE_ENV` isn't `local`.
- `.env.example` is incomplete: `VIISP_API_KEY`, `VKS_VIISP_*`, `REGISTRAI_BASE_URL`, `DB_SCHEMA`/`VKS_DB_SCHEMA`/`EXPORT_DB_SCHEMA`, `VKS_FORMS_DIR` and the `SHARE_POINT_*_VET`/`*_PRIEDAI*` variables are used but not listed. Add new variables there.

In Docker, `forms/` is read from the working directory (`./forms`), not from `dist/`, so it is not compiled.

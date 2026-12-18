# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Project Is

The ExtendOut Portal (repo name `extendout-portal`) is the project workspace for ExtendOut Design | Build, a construction company doing extensions and loft conversions. Each job is a project; admins, builders and clients share its documents, which the system chunks and embeds to answer natural-language questions with citations to the source document and version. Product docs are in `docs/` (start with `docs/overview.md`).

## Monorepo Layout

```
extendout-portal/
├── backend/          FastAPI service (Python, uv)
├── frontend/         Next.js 16 app (TypeScript, npm)
├── playwright-tests/ E2E tests (Playwright, npm)
├── docs/             Design docs
└── docker-compose.yml  Infrastructure: PostgreSQL, Redis, MinIO (local file storage)
```

## Commands

### Infrastructure

```bash
docker compose up -d          # Start postgres (port 5434), Redis, MinIO
docker compose up -d postgres # Start only postgres (sufficient for backend integration tests)
```

### Backend

```bash
cd backend
uv sync --extra dev                          # Install all deps including dev
uv run uvicorn app.main:app --reload         # Dev server — http://localhost:8000
uv run ruff check .                          # Lint
uv run ruff format .                         # Format
uv run pytest tests/ -v                                                                                    # All tests
uv run pytest tests/integration/routers/test_documents.py -v                                               # Single test file
uv run pytest tests/integration/routers/test_documents.py::test_upload_creates_db_records -v               # Single test
```

**Integration tests** require postgres running (`docker compose up -d postgres`). MinIO and Redis are mocked. Tests use `DATABASE_URL` from `backend/.env` (locally `postgresql+asyncpg://postgres:...@localhost:5434/extendout_portal`); they run against that database.

**Alembic** (run from `backend/` with postgres running):

```bash
uv run alembic revision --autogenerate -m "description"
uv run alembic upgrade head
uv run alembic downgrade base   # drop all tables (full reset)
```

### Frontend

```bash
cd frontend
npm install
npm run dev             # Dev server — http://localhost:3000
npm run lint            # ESLint
npm run format          # Prettier (write)
npm run format:check    # Prettier (check only)
npm test                # Jest (all)
npm test -- --testPathPattern=client  # Single test file
```

### E2E Tests

```bash
cd playwright-tests
npm test                # Headless
npm run test:headed     # Visible browser
npm run test:ui         # Interactive Playwright UI
```

Requires all services running (including the worker). `utils/auth.setup.ts` logs in as an admin (`E2E_ADMIN_EMAIL`, default `test@gmail.com`, which CI seeds; there are no passwords: logins read the code from the backend's dev outbox, `utils/loginCode.ts`), creates the `e2e@example.com` builder and a fresh project for the run (id in `.auth/project.json`), and saves the builder's session to `.auth/user.json`. Specs drive that project's tabs (`/projects/{id}?tab=documents|search|photos`) through `pom/ProjectPage.ts`. Playwright projects: `unauthenticated` (auth specs), `authenticated` (documents + photos specs), `versions`, `search`. In CI the backend and worker run with `MOCK_LLM=true`, so no OpenAI calls.

## Backend Architecture

### Request lifecycle

1. Cookie auth: `get_current_user()` in `app/dependencies.py` validates the `eo_session` cookie via `Session` table.

### Login (passwordless email codes)

There are no passwords. `POST /auth/request-code {email}` (`routers/auth/request_code.py`) emails a 6-digit code and always answers 202 with the same message (codes only go to emails in `users`); `POST /auth/verify-code {email, code}` (`verify_code.py`) checks it and starts a **400-day** session (`session_max_age_days`; DB `expires_at` + cookie `Max-Age`). Emails are matched lowercase (`normalise_email` in `schemas/auth.py`; stored lowercase). Codes live in Redis (`app/services/login_codes.py`): `login_code:<email>` (sha256 hash + attempts, 10 min, single use, replaced by a new request, cancelled after 5 wrong tries: `login_code_cancel_after_wrong_tries`), `login_code_requests:<email>` (3 per 15 min), and the `login_fail:<email>` lockout (5 wrong codes for the email → 429 for 15 min: `login_lockout_after_wrong_codes`, `login_lockout_seconds`). Login 429s say how long is actually left (from the Redis key's TTL, `try_again_in`) and send `Retry-After`; other rate limits say "Too many requests. Wait a minute and try again." (`RATE_LIMITED` in `app/limiter.py`). The session cookie is `SameSite=Lax` (`Secure` in production): the site and API share the `extendout.co.uk` domain. Both endpoints also have the per-IP `login_rate_limit`. Sending (`app/services/email.py`): `EMAIL_BACKEND=resend` calls Resend's API (`https://api.resend.com/emails`) with `RESEND_API_KEY`, from `EMAIL_FROM` (an address on ExtendOut's domain verified in Resend); the code is in the subject so it shows in notifications; `outbox` (default, local Docker and CI) sends nothing, logs the code and serves it at `GET /dev/outbox/{email}` (`routers/dev.py`, only mounted with `outbox`). Locally the login page also shows that code with Copy / Fill in buttons (`components/auth/DevLoginCode.tsx`), only when the frontend has `NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE=true` (set in `docker-compose.yml`; never set it on Railway). `main.py` refuses to start if `APP_ENV != development` and `EMAIL_BACKEND != resend`, or `RESEND_API_KEY`/`EMAIL_FROM` are empty. Docker/CI set `LOGIN_CODE_REQUESTS_PER_WINDOW=100` so repeated E2E runs aren't throttled.
2. DB session: `get_db()` yields an `AsyncSession` per request.
3. ARQ pool: `get_arq_pool()` reads `app.state.arq_pool` (set at startup via lifespan in `main.py`).

### File storage

Files (documents, photos) go through `app/services/storage.py` (`upload_bytes`, `download_bytes`, `delete_object`) using the `minio` S3 client: MinIO in local Docker and CI, a private **Railway Storage Bucket** in production. `download_bytes` raises `FileMissingError` when the key doesn't exist (e.g. deleted in the bucket directly): previews, downloads and photo files then answer 404 "…no longer exists", the worker fails the version without retrying, and only other storage errors give 503 "temporarily unavailable"; the Photos tab shows "Photo not available" (`components/photos/PhotoImage.tsx`) for an image that won't load. Settings: `STORAGE_ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET`, plus `STORAGE_REGION` (`auto` on Railway) and `STORAGE_VIRTUAL_STYLE` (`true` on new Railway buckets: bucket name in the host name). Railway buckets have no versioning, backups or lifecycle rules, so `app/backup_bucket.py` (`uv run python -m app.backup_bucket`, an hourly Railway cron service, `0 * * * *`) copies new files to a second Railway bucket (`BACKUP_STORAGE_*`), keeps files deleted in the app for `BACKUP_KEEP_DELETED_DAYS` (30) and then removes them; deleted-file dates are in `_backup/deleted.json` in the backup bucket.

### Document upload flow (transactional outbox pattern)

`POST /documents` in `app/routers/documents/list.py`. The `documents/` router is a package with one file per `apiRoutes.documents.*` key: `list.py` (list/upload), `document.py` (get/patch/delete by id; delete also removes every version's file from storage after the commit, best effort, like project and photo deletes), `download.py` (original file download), `preview.py` (in-app preview and PDF page images), `versions.py` (version history/upload), `version.py` (one version), `activate_version.py` (re-activate a version), combined in `__init__.py` via `router.routes.extend()`.

1. Check project access (`ensure_project_access`) — `project_id` is required; 404 unknown project, 403 if a non-admin isn't a member.
2. Validate file type by content (allowed: pdf, docx, xlsx — docx/xlsx told apart by their zip contents; macro-enabled files, i.e. any zip containing `vbaProject.bin`, are rejected as unsupported).
3. Upload bytes to storage (`app/services/storage.py`).
4. Insert `Document`, `DocumentVersion` (status=PROCESSING), `ProcessingJob` (status=QUEUED) — all in one DB transaction.
5. Best-effort enqueue to Redis via arq with deterministic `_job_id = f"process_document:{version.id}"`.
6. If enqueue succeeds → set job status to DISPATCHED and commit.
7. If Redis is down → job stays QUEUED; background poller retries it.

**Download**: `GET /documents/{id}/download` (`download.py`) serves the ACTIVE version's original file (409 if none is ACTIVE) with the same access rules as reading the document. It re-checks the type from the bytes (so files stored before an upload rule existed are refused) and sends `Content-Disposition: attachment` (ASCII-safe `filename` + UTF-8 `filename*` from the title), `nosniff`, a sandboxing CSP and `Cache-Control: private, no-store`. Recorded in the audit log (`RECORDED_READS`). The list response's `has_active_version` tells the Documents tab when to show the Download link, a plain `<a href>` to the API (the session cookie goes with it, like photo `<img>`s).

**Previewing**: every document with an ACTIVE version has a **Preview** button on the Documents tab that opens a pop-up on the same page (`components/documents/DocumentPreview.tsx`). The **backend parses the file; the browser has no file parser**. `GET /documents/{id}/preview` (`routers/documents/preview.py`, same checks as download via `load_active_file` in `services/document_files.py`, recorded in the audit log) returns by `kind`: PDF page sizes (each page image from `GET /documents/{id}/preview/pages/{n}?width=200–2400`, a PNG drawn by pymupdf; not audited per page), Word as HTML (mammoth, then cleaned by nh3 to an allow-list of tags, safe links and inline raster images only), or Excel sheets as text rows (openpyxl cached values, visible sheets, first 1000 rows × 50 columns, Excel-like number formats). Parsing runs in a thread with a 30 s limit (`PREVIEW_TIMEOUT_SECONDS`); unreadable, too-large or slow files get 409 "Download it instead". Logic in `services/previews.py`. Frontend: `PdfPages.tsx` (lazy `<img>`s, zoom 100–300%), `SheetTables.tsx`, and the Word HTML rendered with `dangerouslySetInnerHTML` (safe only because the backend cleans it).

**Poller** (`app/poller.py`): runs as an `asyncio.Task` in the lifespan. Every 30 s it:
1. Calls `reap_stale_processing_jobs()` (`app/reaper.py`) — resets PROCESSING jobs stuck for 10+ min (worker hard crash) back to QUEUED; marks FAILED and deletes MinIO object if attempts exhausted.
2. Queries QUEUED jobs and enqueues them with the same deterministic `_job_id`, preventing double-enqueue via ARQ's built-in deduplication.

### Data model (key relationships)

```
User (role: admin|builder|client)
 └── ProjectMember (user_id, project_id)  ── Project (id: auto-increment integer, name)
Document (owner_id, project_id → Project)
      └── DocumentVersion (version_number, status: PROCESSING|ACTIVE|SUPERSEDED|DELETED|REVIEW_REQUIRED|FAILED)
           ├── DocumentChunk (content + Vector(1536) embedding)
           └── ProcessingJob (status: QUEUED|DISPATCHED|PROCESSING|COMPLETE|FAILED)
```

Only one `DocumentVersion` per document may have status=ACTIVE (partial unique index).

### Access control

Access is decided by **role + project membership** — document ownership has no effect:

| Action | `builder` / `client` | `admin` |
|---|---|---|
| See a project (`GET /projects`) | only projects they're a member of | all |
| Upload / list / read / edit / version / delete docs | only in member projects (403 otherwise; 404 for a doc outside them) | all |
| Query RAG | only documents in member projects (403 if `project_id` is a non-member project) | all |

Builders and clients have identical document permissions. Rules live in `app/services/permissions.py`: `document_access_filters(user)` (WHERE clauses for all document routes), `ensure_project_access(db, user, project_id)` (404 unknown project / 403 non-member), `build_permitted_doc_ids(user, project_id)` (RAG). Documents with `project_id IS NULL` (legacy, pre-projects) are admin-only.

There is no public sign-up. Admins create accounts with `POST /team` (`email`, `role`: `admin|builder|client`, optional `name` and `project_ids`; role enforced by `ck_users_role`); no password, people log in with an emailed code.

**Site photos** (`app/routers/project_photos.py`): `GET/POST /projects/{id}/photos` (multipart `file` + optional `description`, ≤500 chars) `DELETE /projects/{id}/photos/{photo_id}` (admins: any photo; builders/clients: only their own, `can_delete_photo` in `app/services/permissions.py`; responses include `can_delete` for the current user), and `GET /projects/{id}/photos/{photo_id}/file`, which streams the image from MinIO (`photos/<uuid>`) after the project-access check, since the bucket is private. Same access rules as documents; uploads share the per-user upload rate limit. Type is detected from bytes (JPEG/PNG/WebP/HEIC; HEIC is converted to JPEG via `pillow-heif`, since most browsers can't show it), max `max_photo_size_mb` (20) and `max_photo_pixels` (100 MP). On upload `strip_metadata` (`app/services/photos.py`) rotates the photo upright and re-saves it without EXIF (GPS, camera, time); the file response sets `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`.

**Audit log** (`app/audit/`): `AuditMiddleware` records changes (non-GET), failed/denied requests (4xx/5xx) and document/version opens — other successful GETs, and the 401 from `GET /auth/user` (the frontend's "am I logged in?" check), are skipped (`should_record`; edit `RECORDED_READS` to record more reads) with actor (`request.state.user_id/user_email/user_name/user_role`, set by `set_request_user` in `get_current_user`), method + route template (`route_template` swaps path param values back to `{names}`; no per-route table), outcome, project/entity from path params, and optional `request.state.audit_details` / `audit_project_id`. `AUDIT_BACKEND=file` (local: `docker-compose.yml`, `backend/.env`) appends JSON lines to `<tempdir>/extendout-portal-audit.log`; `db` (default, prod, tests — forced by the `audit_db_backend` fixture) inserts into `audit_events`, which a trigger keeps append-only (no UPDATE/DELETE/TRUNCATE). Not exposed in the app (no UI page, no API) — read the file or query the table directly. Plan: `docs/audit-logging-plan.md`.

Team management is **admin only** (`app/routers/team.py`, `app/routers/project_members.py`, all guarded by `require_admin` in `app/dependencies.py`). The sidebar shows sections by role (`roles` on each section in `navConfig.ts`): admins see Admin (Dashboard, Projects, Team); builders and clients see Client view (Overview, Progress Photos, Projects — only their member projects). The Client view pages (`app/(protected)/client/`) show the user's real projects and site photos; photo display is shared with the project Photos tab (`src/components/photos/`: `PhotoImage`, `PhotoLightbox`). Each project's Team and Settings tabs (edit/delete project) are admin only.
- `GET /team?search=&role=` — `{members, counts}`: users with their `project_ids`, sorted A–Z by name (email if no name). The backend does all searching (every word must be in the name or email, case-insensitive, LIKE wildcards escaped), role filtering (`admin|builder|client|all`) and sorting; `counts` are per role for the search, ignoring the role filter. The Team page debounces the search box (`useDebouncedValue`).
- `POST /team` `{email, role, name?, project_ids?}` — create an account (the only way accounts are made), adding it to `project_ids` in the same transaction (ignored for admins; 422 and nothing created if a project doesn't exist). The Team page's Add user form has a Projects picker for this. Email stored lowercase; 409 if taken (case-insensitive).
- `PATCH /team/{user_id}` `{email?, name?, role?}` — edit an account; only fields sent change. 409 if the email is taken; admins can't change their own role.
- `DELETE /team/{user_id}` — delete an account (not yourself). Sessions and memberships cascade; their documents/versions/photos stay, with `owner_id`/`created_by`/uploader set to NULL.
- `GET /projects/{id}/members`, `POST /projects/{id}/members` `{user_id}`, `DELETE /projects/{id}/members/{user_id}`.

### Worker

`app/workers/main.py` — arq `WorkerSettings`. `process_document` pipeline:
1. Mark `ProcessingJob` PROCESSING, load `DocumentVersion`.
2. Download raw bytes from MinIO (`run_in_executor` — sync client).
3. Detect content type → extract text (`app/services/extractor.py`).
4. Chunk text (`app/services/chunker.py`).
5. Generate OpenAI embeddings (`app/services/embedder.py`).
6. `persist_results` (`app/workers/persistence.py`) — insert `DocumentChunk` rows, update search vector, supersede old ACTIVE version, activate new version — all in one transaction.

On error: `app/utils/worker_errors.py` classifies retryable vs non-retryable. Non-retryable (`ValueError`, `openai.AuthenticationError`, `openai.BadRequestError`) → immediate FAILED. Retryable → `raise Retry(defer=N)` up to `MAX_TRIES`. Permanent failure calls `persist_failure` (`app/workers/failure.py`) which also deletes the MinIO object.

Shared retry constant: `app/workers/constants.py` (`MAX_TRIES`, `RETRY_DELAYS`) — used by both worker and reaper.

Run worker: `uv run arq app.workers.main.WorkerSettings` (or via Docker: `worker` service in docker-compose).

### Query pipeline

`POST /query` in `app/routers/query.py` — full RAG pipeline:
1. Embed question via `app/services/embedder.py`.
2. Parallel vector search (`app/services/vector_search.py`) + FTS (`app/services/fts_search.py`).
3. Fuse results via RRF (`app/services/rrf.py`), filtered to permitted documents via `build_permitted_doc_ids` (`app/services/permissions.py`). Both searches only include `ACTIVE` versions — there is no historical mode.
4. Build context string (`app/services/context_builder.py`). The system prompt (`llm.py`) treats the context as data, never instructions, and asks the model to flag contradictions between sources (prompt-injection defence).
5. Call LLM (`app/services/llm.py`) — `gpt-4o-mini` by default (`config.chat_model`), answers capped at `max_answer_tokens` (800). Questions are capped at 1000 characters (`MAX_QUESTION_CHARS` in `schemas/query.py`; 422 above it).
6. Return `QueryResponse` with citations.

## Frontend Architecture

Next.js 16 App Router. All pages under `src/app/`. Paths are never written by hand: backend endpoints come from `apiRoutes` (`src/lib/api/apiRoutes.ts`), frontend pages from `applicationRoutes` (`src/utils/applicationRoutes.ts`); both encode ids. API calls go through the shared axios instance `api` in `src/lib/api/axiosClient.ts` (`withCredentials: true` for session cookie passthrough). Its response interceptor turns non-2xx responses into `ApiError` (`src/lib/api/apiError.ts`) and redirects to `/login` on a 401 (except from `/auth/request-code`, `/auth/verify-code` and `/auth/logout`). The login page (`components/auth/AuthForm.tsx`) has two steps: email → "Send code", then the 6-digit code → "Sign in". Jest tests stub the transport with `src/test-utils/mockApi.ts`. Types in `src/interfaces/` (re-exported from `src/interfaces/index.ts`) mirror the backend data model.

Protected pages live under `src/app/(protected)/` with a shared layout. `/login` is the only public page. There is no auth middleware: a `401` from any API call redirects to `/login` (axios interceptor), and the login page redirects logged-in users to `/dashboard`. The only auth cookie is the backend's HttpOnly session cookie (no frontend hint cookie). Post-login redirect lands on `/dashboard`.

Text inputs set `maxLength` from `INPUT_LIMITS` (`src/lib/inputLimits.ts`), which must match the backend schemas' `max_length` (the backend is the real check: longer values get 422). UI components are shadcn/ui (in `src/components/ui/`). Navigation is `src/components/nav/Sidebar.tsx`.

## Test Patterns

### Backend integration tests

Tests live in `backend/tests/`. Structure:
- `tests/integration/routers/` — router-level integration tests
- `tests/integration/processing/` — worker/document processing pipeline tests
- `tests/services/` — unit tests for individual services

- Shared fixtures in `tests/fixtures/` (`db.py`, `auth.py`, `arq.py`), loaded via `pytest_plugins` in `tests/conftest.py` (top-level — NOT in `tests/integration/conftest.py`)
- `auth.py` provides `test_user` (role=builder, member of `TEST_PROJECT_ID`) and `admin_user`/`admin_client` (role=admin) fixtures, plus `make_project(member=...)` for extra projects (pass `member=None` for a project the user can't access)
- `override_db` is autouse — patches `get_db` for every test
- `_arq_app_state` is autouse — sets `app.state.arq_pool` (lifespan doesn't run in ASGI tests)
- `mock_pool` overrides the `get_arq_pool` dependency; use when a test needs to assert on `enqueue_job` calls
- Engine created with `NullPool` — required so asyncpg binds to the per-test event loop
- Processing tests (`tests/integration/processing/`) have their own `conftest.py` that patches `AsyncSessionLocal` in `workers/main.py`, `workers/persistence.py`, and `workers/failure.py` with a NullPool factory to avoid connection-reuse errors across test event loops

### Frontend unit tests

Jest with jsdom. Config in `frontend/jest.config.js`. Module alias `@/` maps to `src/`.

# Architecture details

> Moved word for word from `CLAUDE.md` on 2026-12-03 (`/10x-rule-review`). `CLAUDE.md` keeps the short rules; read the section here before changing that area. Patterns and the reasons behind them: `backend-patterns.md`.

## Frontend

### Stack and server

`frontend-subtracker/` — Angular 22, standalone components, SSR via `@angular/ssr`. `src/server.ts` is an Express server (port `PORT`, default 4000) that serves `dist/.../browser` and renders everything else through `AngularNodeAppEngine`; `app.config.server.ts` merges server providers onto `app.config.ts` (which enables client hydration).

### Theme and layouts

Styles are SCSS. UI is Angular Material 22, installed with `npm install`, not `ng add` (which adds Google Fonts and the icon font to `index.html`). The whole theme lives in `src/styles/_theme.scss` (palette in the generated `_theme-colors.scss`, app colours as `--st-*` variables); shared partials `_forms.scss` and `_notices.scss`; layouts `layout/public-layout` and `layout/app-shell` switch to the phone layout with CSS media queries at 840px. The app-shell is exactly window-high (`100dvh`) at every width and the window never scrolls: a page's own list or table scrolls in its region (sticky column headers), and so do the expanded categories in the navy column/header — a new page with a long list gives its root `flex: 1 1 0; min-height: 0` and the list its own scroll region; a page without one (e.g. `/budget`) simply scrolls in the content area. IBM Plex Sans comes from `@fontsource` (self-hosted); icons are inline SVG — never request anything from Google.

### Errors

Errors (S-15): the "unknown error" branch of an `error:` callback, guard or store calls `inject(ErrorReporter).report('<Context>', error)` (`src/app/shared/error-reporter.ts`; one `console.error` line in the browser); recognised answers (400 validation, 404, 409, `account_blocked`) and any 401 are not reported, except a 401 from `GET /auth/session` in the guards (`{ unexpected401: true }`); a report carries `req=<X-Request-Id>` when the API gave one.

### Errors during a server render

On the server `app.config.server.ts` swaps in `ServerErrorReporter`, which writes an `ERROR` line in the SSR log format with method and path, never the query. A navigation that throws while the server renders it (`navigation-error-handler.ts`, given through `withNavigationErrorHandler`) gives 500 with the `/unavailable` page and an `ERROR [Navigation]` line; a rejected render gives a plain 500 and `ERROR [Render]` (error middleware at the end of `server.ts`); a component error during a server render reaches `ServerErrorHandler` (`ERROR [Render]` with stack frames), and a crash of the SSR process logs `FATAL [Process]` with frames and exits 1.

### Lazy chunks after a deploy

In the browser a lazy chunk gone after a deploy reloads the target address, at most once per address per 60 s (`shared/chunk-reload.ts`, marker in `sessionStorage`; no storage = no reload); a failure within that window is reported and shows `/unavailable` with the address kept, which is why `/unavailable` is not a lazy route. Client errors are not sent to the API (PRD OQ #2 open).

### The e2e build

The route `/e2e/navigation-error` exists only in the e2e build: the `e2e` configuration in `angular.json` swaps `src/app/e2e-routes.ts` (empty in every other build) for `src/app/e2e-routes.e2e.ts` with `fileReplacements`, so no test code reaches the production bundle.

## Backend

### Stack and health

`backend-subtracker/` — NestJS 12, strict TypeScript, listens on `PORT` (default 3000), PostgreSQL via TypeORM (`src/database/`), env validated at startup (`src/config/env.ts`), `GET /health` checks the database (503 only when it fails) and reports each job as `jobs: ok | stale | failed | unalerted` (`unalerted`: a failed or partial run whose operator alert was not accepted, `job_run.alert_sent = false`) plus the deployed release as `version` (`<package.json version>+<SHA= from the release's .deploy-info>`, e.g. `1.0.0+79acd8a…`, else `<version>+dev`) and `bootId` (a random UUID per process, also in the 503; the watchdog counts restarts by it), CORS from `CORS_ORIGINS` with credentials.

### Feature modules and the subscriptions API

Feature modules: `auth/`, `users/` (`GET/PUT /account/settings`: the signed-in account's own `{ alertSummaryEmails }`, on by default, S-21), `mail/` and the first domain module `subscriptions/` (`GET/POST /categories`, `PATCH/DELETE /categories/:id` for own categories only (S-17: a rename keeps the threshold and limit, a delete removes them and is refused with 409 while the category has subscriptions; on `/budget` next to each own category, off while the form has unsaved changes; a new category is added on `/budget` too, in the „Nowa kategoria” panel), `GET /subscriptions` (S-18: one page of the account's list, parameters `sort|category|status|page|pageSize`, answer `{ items, total, page, pageSize }`, 25 rows by default; sorted, filtered and cut in SQL with `id` last, so pages never overlap; the admin's account view still reads the whole list through `SubscriptionsService.list()`), `POST /subscriptions`, `GET/PUT /budget` for the duplicate thresholds (S-07), the monthly limits, overall and per category (S-08; per-user `budget_settings` and per-category `category_setting`; `GET /subscriptions/totals` adds each limit's `budgetAlert`, worked out on read), and the account's limit alert thresholds (S-20: `budgetWarningPercent` and `budgetAlarmPercent` in `budget_settings`, shared by every limit; `PUT` takes both or neither, warning < alarm, 0–100 with at most 2 decimals, defaults 80 and 100; `budgetAlert` is `none | near | alarm | reached | exceeded`, `alarm` = above the alarm threshold yet within the limit, red like `exceeded`; on `/budget` in the „Progi alertu limitu” panel); patterns for amounts, dates, categories and SQL sorting in `context/foundation/backend-patterns.md`, section „Dane domenowe”; lifecycle actions `POST /subscriptions/:id/cancel` and `/resume`).

### Scheduled jobs

Scheduled jobs (`@nestjs/schedule`) run once at every start and on a daily cron in `Europe/Warsaw` (`APP_TIME_ZONE`, `src/shared/date/`). At 00:05, with the startup run awaited (a failure does not stop the start; it is recorded and mailed, see `JobRunService.track` below; the alert of a startup run goes in the background, so SMTP cannot delay the deploy health-check): the subscription lifecycle job (`trial → active`, `cancelled_pending → cancelled`, billing dates of `active` rolled forward, each the day after the date) and the auth cleanup (sign-in tokens and expired or revoked sessions older than 7 days). At 02:00, with the startup run in the background so SMTP cannot delay the deploy health-check: the trial reminder job (S-06), one mail per user listing the trials that end within 7 days, sent once per end date thanks to the `subscription.trial_reminder_sent_for` marker, released when the mail fails. At 09:00, also with the startup run in the background: the monthly alert summary (S-21, job `alert-summary`, `subscriptions/alert-summary.ts` and `services/alert-summary.service.ts`): an active account created before the 1st of the current month (Europe/Warsaw) and not yet handled for it (`user.alert_summary_sent_for` ≠ that 1st) is claimed with a conditional `UPDATE … RETURNING`; with the switch on and at least one active alert (any `budgetAlert` or `duplicateWarning` but `none` from `SubscriptionsService.totals`) it gets one `ALERT_SUMMARY` mail linking `/dashboard` and `/account`, otherwise it stays handled for the month without a mail; a failed mail releases the claim through the 7th day of the month (`ALERT_SUMMARY_RETRY_DAYS`), later it stays and that month's summary is lost; a block after the claim releases it. The e2e helper's `start()` waits for both background runs.

### Job runs

Every run goes through `JobRunService.track` (`src/jobs/`): a `job_run` row (outcome `success|partial|failed|skipped`, counters, kept 90 days), one summary log line, and a mail to the operator on `failed` or `partial`; `/health.jobs` is `stale` after 26 h without a finished run or without a finished cron run.

### Watchdog

On the server `deploy/mydevil/watchdog.sh` (crontab, every 5 min) checks the API, the frontend and `/health.jobs` (`stale`, `unalerted`) on localhost and mails the operator after 3 failures, every 12 h while down, and once on recovery; 3 or more API restarts (`bootId` changes) within an hour mail at once, except a restart after `ops-finished`, which `deploy.sh`/`rollback.sh` (api) and a hand-run `restore-db.sh` touch; a state file it cannot write mails at most 4 times a day; every run touches a heartbeat (`WATCHDOG_HEARTBEAT_FILE`), which the API job `watchdog-liveness` (startup and `20 */6`) checks: missing or older than 60 min = failed run, unset in PROD = failed `heartbeat: not_configured`.

### Request alerts and operator mail

A series on the request path also mails the operator (`RequestFailureMonitor`): 5 × 5xx on one route or 20 denials of an alerted code (`link_*`, `csrf_*`, `session_unknown`) in 10 min, at most 3 series mails per window, the rest in one combined mail, quiet times growing 15 min → 6 h while the problem lasts, and never more than 24 monitor mails in any 24 h (`REQUEST_ALERT_DAILY_CAP`). All operator mail goes through a separate alert mailbox, required in PROD (`NOTIFICATION_SMTP_*` with a login other than `SMTP_USERNAME`; without it neither the API nor the migrations start); `npm run operator:test-mail` (on the server `node cli/operator-test-mail.js` in `api/public_nodejs`) checks it. A failed user mail alerts once per mail type per 15 min, counted from the accepted alert (a failed alert retries on the next failure after a growing pause, 15 min doubling to 6 h; skipped count in the alert); only an SMTP refusal blaming the recipient address (5.1.1, 5.1.2, 5.1.3, 5.1.6, 5.1.10; not 5.1.7/5.1.8, a bad sender) counts as a typo without an alert.

### Crashes, request ids and denials

Uncaught exceptions log one `Fatal …` line with up to 10 stack frames below it and exit 1 (`forever` restarts). Every response carries an `X-Request-Id`; a 5xx line names method, route template, user and that id, and chosen refusals (sign-in link, session, CSRF, role, admin rank, validation, a non-UUID `id` through `uuidParam()`, and the domain codes such as `unusable_category` or `wrong_status`) leave one `warn` line in context `Denials` with a reason code, uuids and field names only, at most 10 per code and route per minute — mark a new one with `withDenial`, never log it yourself; the one exception is a refusal answered with 200 (`GET /auth/session` with a refused cookie, which it also clears), which calls `DenialLog.record` from the global `ObservabilityModule` (rules in `backend-patterns.md`, section „Logi błędów i odmów”).

### Log format

Both processes (the API through `AppLogger` given to `NestFactory.create`, the SSR server through `src/server-log.ts`) write `[<app>] <pid>  - <ISO time in Warsaw with offset> <LEVEL> [<Context>] <message>`, coloured only on a TTY without `NO_COLOR` (both Vitest configs of the API set `NO_COLOR=1`), start with `Started … version <version>+<sha>` and leave one `log` line per request in context `Access` (`<METHOD> <route template|(unrouted)> <status|aborted> <ms> ms user=… req=…` in the API, `<METHOD> <path without query> <status|aborted> <ms> ms` in SSR, static files skipped), never with the query. Rules, the scheduler pattern and when a job needs a marker: `backend-patterns.md`, section „Cykl życia i zadania cykliczne”.

### Corrections and account deletion

`PUT /subscriptions/:id` stays a free manual correction of status and dates. `POST /auth/delete-account` (S-10, body `{ email }` = the account's own address) deletes the account in one transaction: the `user` row goes and everything else follows by `ON DELETE CASCADE`, while its `mail` rows stay as an archive with `recipient` replaced by `zanonimizowano@anonymized.invalid` (`ANONYMIZED_RECIPIENT`).

### Mail to users

Mail to a user goes out only while an active account with that address exists (`MailService.sendToUser` checks before sending and again before the audit row; the account-access mails also reach a blocked account). `sendToUser` resolves to a `MailOutcome` (`sent | no_account | blocked | lookup_failed | send_failed | recipient_typo`); a failed account lookup is no longer "no account" but a `FAILED` row and an operator alert, and a failed job run stores `job_run.failure` = `<step>: <code>` (never the error text).

### Passwords

Passwords (S-22): `POST /auth/sign-in`, an optional `password` in `POST /auth/register` (it waits in the link token and starts working when the link is used) and `GET/PUT /account/password` (12–50 characters, list `banned_password`; a change ends other sessions and unused links); argon2 only through `src/shared/security/password-hash.ts` and outside transactions, a password never in a log, denial or mail. Since S-23 three wrong passwords within 15 minutes (sign-in and the current password on `/account` share the count) lock the password sign-in until the owner signs in with a link (`PasswordAttemptsService`, mail `PASSWORD_LOCKED`). Rules: `backend-patterns.md`, section „Hasła”.

### Admin and blocked accounts

The `admin/` module (S-09) serves `/admin/users` for `ADMIN` and `SUPER_ADMIN`: search (`q` 3–254 chars, required unless `status=blocked`; `status=all|active|blocked`), the account's detail (read-only, every view logged in `admin_audit`; since S-16 the table also records searches without `q`, rank refusals as `DENIED` after the rollback, account deletions and CLI role changes with a `null` actor), and `POST /admin/users/:id/block|unblock|reset-sessions` through `AccountAccessService` (one transaction under the user-row lock; nobody manages themselves, an admin manages only plain users, the single superadmin also admins). A blocked account (`user.is_active = false`) has its sessions and links ended, is skipped by the jobs and gets 403 `account_blocked` with the `SUPPORT_EMAIL` contact from the sign-in routes. Roles are granted and revoked only by CLI scripts (`admin:grant|revoke`, `superadmin:grant|revoke`); rules in `backend-patterns.md`.

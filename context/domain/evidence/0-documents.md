# Sources: documents

- documents: 2 requirements (`prd.md`, `shape-notes.md`), 32 narrative (roadmap + 30 archived changes + 1 open change folder; each with `change.md`, `plan.md`, `plan-brief.md`, `reviews/`, 19 with `research.md`), 3 reference (`CLAUDE.md`, `README.md`, `context/foundation/README.md`), 6 engineering (`backend-patterns.md`, `lessons.md`, `test-plan.md`, `test-stack.md`, `tech-stack.md`, `infrastructure.md`) + 2 audit reports and `context/deployment/deploy-plan.md`

## Domain documents
| path | kind | what it is about |
|---|---|---|
| `context/foundation/prd.md` | requirements | product requirements: vision, personas, success criteria, user story, functional requirements by area, business logic, access control, non-goals, open questions (v1 + v2 additions) |
| `context/foundation/shape-notes.md` | requirements | discovery notes that preceded the PRD (same structure, earlier wording) |
| `context/foundation/roadmap.md` | narrative | milestones and slices with outcomes, requirement refs, statuses; done list |
| `context/archive/*/` (30 folders) and `context/changes/bootstrap-verification/` | narrative | per-change plans, briefs, research and review reports — the vocabulary used over time |
| `context/audits/observability/*.md` (2) | narrative | audits of how production errors are surfaced |
| `CLAUDE.md` | reference | agent instructions incl. a detailed description of API routes, jobs, alerts, deletion and admin behaviour |
| `README.md`, `context/foundation/README.md` | reference | placeholders / folder conventions |
| `context/foundation/backend-patterns.md` | engineering | backend patterns incl. section on domain data (amounts, dates, categories, sorting), lifecycle and jobs, logs and denials |
| `context/foundation/lessons.md` | engineering | recurring team rules |
| `context/foundation/test-plan.md`, `test-stack.md` | engineering | test strategy and risks |
| `context/foundation/tech-stack.md`, `infrastructure.md`, `context/deployment/deploy-plan.md` | engineering | stack and hosting decisions |

## Product goals
- Vision/problem: `context/foundation/prd.md:22` — individuals 18+ with many subscriptions and cards "tracą kontrolę nad swoimi cyklicznymi zobowiązaniami: nie zauważają końca okresów próbnych, płacą za nakładające się usługi i nie wiedzą, ile realnie wydają miesięcznie".
- Persona: `context/foundation/prd.md:28` (individual user, not a company); `context/foundation/prd.md:30` (v2: operator persona — learns of failures from alert mails).
- Primary success: `context/foundation/prd.md:35-36` — first subscription visible in under 3 minutes (magic-link sign-in, add with full details); monthly and yearly sums on the dashboard match a manual calculation for 100% of subscriptions.
- Secondary: `context/foundation/prd.md:39-41` — duplicate/overlap detection in the same category; budget control (per-category and overall limits); (v2) operator learns of API/job/mail failure from an alert.
- Guardrails: `context/foundation/prd.md:44-45` — privacy of financial data; account isolation.
- Non-goals: `context/foundation/prd.md:153-157` — no provider promo scraping, no shared subscriptions/cost split, no annual-plan recommendation, no price history, PLN only.

## Change goals
Each `context/archive/*/plan.md` states the goal of one slice (e.g. forecast before add, configurable alert thresholds) — not used to judge the Core.

## Limitations
- Requirements are written in Polish; code identifiers are English. Terms must be matched across languages by the synthesis, not assumed.
- The PRD has v1 and v2 sections; later slices refined rules in plans (archive) rather than in the PRD.

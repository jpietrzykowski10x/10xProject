---
title: Anti-corruption layer dla TypeORM w backend-subtracker
created: 2026-12-02
type: refactor-plan
---

# Anti-corruption layer dla TypeORM (`backend-subtracker`)

> To plan refaktoru, nie implementacja. Kod produkcyjny nie był zmieniany. Każde `plik:linia` sprawdziłem grepem 2026-12-02 na gałęzi `chore/architect-artifacts` (HEAD `6bc930b`). Ścieżki bez prefiksu liczą się od `backend-subtracker/src/`.

## Krok 0. Kontekst

**Stack** (`context/foundation/tech-stack.md:29`, `:33`):

- Angular 22 z SSR (Express 5) i Angular Material 22.
- NestJS 12 w natywnym ESM, PostgreSQL przez TypeORM („chosen over Prisma”).
- `@nestjs/schedule` do jobów, poczta przez SMTP MyDevil.
- Dwie niezależne aplikacje bez wspólnego `package.json` (`README.md:11`).

**Zależności zewnętrzne.**

- Backend (`backend-subtracker/package.json`): `@nestjs/{common,config,core,platform-express,schedule,typeorm}`, `class-transformer`, `class-validator`, `cookie`, `nodemailer`, `pg`, `reflect-metadata`, `rxjs`, `typeorm ^1.1.2`.
- Frontend (`frontend-subtracker/package.json`): `@angular/{cdk,common,compiler,core,forms,material,platform-browser,platform-server,router,ssr}`, `@fontsource/ibm-plex-sans`, `express ^5.1.0`, `rxjs`, `tslib`.
- Biblioteki dat: żadnej. Daty liczy kod własny (`shared/date/`, `Intl`).

**Warstwy kodu backendu.** Moduły funkcji `admin/ auth/ jobs/ mail/ subscriptions/ users/ health/`. W każdym są `controllers/`, `services/`, `entities/` i `dtos/` oraz czyste pliki domeny obok, np. `subscriptions/subscription-lifecycle.ts`, `budget-alert.ts`, `cost-totals.ts`. Poza modułami są jeszcze:

- `shared/`: liść bez wiedzy o domenie (lekcja „Kod ogólny w `shared/`”);
- `database/`: konfiguracja i migracje;
- `cli/`: skrypty ról i watchdog;
- `main.ts` i `app.module.ts`.

**Deklaracje o wymienialności i separacji w dokumentach.**

- Żaden dokument nie deklaruje wprost, że TypeORM ma być wymienialny. `tech-stack.md:29` zapisuje tylko wybór „TypeORM (chosen over Prisma)”.
- Celową separację deklarują za to dwie reguły:
  1. `context/foundation/lessons.md`, „Kod ogólny w `shared/`…”: helpery bazy mają leżeć w `src/shared/database/`, a `shared/` ma być liściem.
  2. `context/foundation/backend-patterns.md:129`: reguła „tylko kod, nigdy komunikat” dla błędów bazy ma obowiązywać „w każdej linii logu”. Utrzymuje ją ręczne zdanie: „Nowe miejsce, które loguje błąd bazy, robi to samo: kod w linii, stos przez `safeStack`”.
- Sam kod pokazuje wzorzec ACL tam, gdzie go zastosowano:
  - `nodemailer` zna tylko `mail/mail.transport.ts:2`, za portem `MailTransport` (`mail/mail.transport.ts:9`) i fabryką `createMailTransport` (`:97`).
  - `shared/` nie importuje `mail/`. Kanałem jest port `OperatorAlerts` (`backend-patterns.md:100`).

## Krok 1. Identyfikacja

Do liczenia użyłem grepa po importach pakietu w `*.ts`. Pliki `*.spec.ts` liczę osobno. `node_modules` i `dist` są poza `src/`.

| Zależność | Pliki produkcyjne | Specy / e2e | Gdzie (warstwy) |
| --- | --- | --- | --- |
| `typeorm` + `@nestjs/typeorm` | **70** (`src/`) | 21 specy w `src/`, 10 plików w `test/` | encje, serwisy, moduły Nest, kontroler, CLI, helpery modułów, konfiguracja, migracje, `shared/database`, `shared/{logging,filters,process}` |
| `class-validator` | 14 | 7 | `*/dtos/`, `shared/validation/` (kontrakt wejścia HTTP, jedna warstwa) |
| `@angular/common/http` (FE) | 26 | 29 | `HttpClient` tylko w 5 serwisach. `HttpErrorResponse` w 18 plikach: strony, dialogi, `shared/`, interceptor |
| `@angular/material` (FE) | 24 | 18 | komponenty UI (warstwa prezentacji, zgodnie z przeznaczeniem) |
| `class-transformer` | 7 | 7 | `*/dtos/`, `shared/validation/trimmed-string.ts` |
| `@nestjs/schedule` | 6 | 0 | `app.module.ts:4` i 5 plików `*.scheduler.ts` (każdy np. `auth/auth-cleanup.scheduler.ts:6`). Logika jest w serwisach |
| `express` (BE) | 6 | 3 | `auth/controllers/auth.controller.ts`, `auth/services/session.service.ts`, `health/health.controller.ts`, `shared/logging/{access-log,request-context}.ts`, `shared/types/auth-user.ts` |
| `express` (FE SSR) | 1 | 0 | `frontend-subtracker/src/server.ts:7`, tylko serwer, nie trafia do bundla przeglądarki |
| `nodemailer` | **1** | 1 | `mail/mail.transport.ts:2` (już za ACL) |
| `cookie` | 1 | 0 | jeden plik |
| `pg` | 0 w `src/` | 1 (FE e2e), 5 (`dev-local/`) | narzędzia testowe |

**Sygnały przecieku dla TypeORM.**

1. **Zduplikowana rekonstrukcja obiektu biblioteki.** Kształt `QueryFailedError.driverError` (`{ code, constraint }`) jest rzutowany ręcznie w trzech miejscach:
   - `shared/database/failure-code.ts:10-11`;
   - `shared/database/unique-violation.ts:8`, `:11`;
   - `shared/database/foreign-key-violation.ts:12`, `:15`.

   Do tego `instanceof QueryFailedError` stoi w trzech kolejnych warstwach przekrojowych:
   - `shared/logging/app-logger.ts:34`;
   - `shared/filters/safe-logging-exception.filter.ts:47`;
   - `shared/process/fatal-handlers.ts:16`.

   Nazwę klasy biblioteki zna też literał w `shared/logging/log-format.ts:94` (`'QueryFailedError:'`), choć ten plik niczego z TypeORM nie importuje.
2. **Typy biblioteki w sygnaturach między modułami.** `EntityManager` jest parametrem funkcji wołanych z innych modułów:
   - `admin/admin-audit-insert.ts:10` (`insertAdminAudit(manager: EntityManager, …)`), wołane z `auth/services/account-deletion.service.ts:53` (moduł `auth` → `admin`) i z `users/role-grants.ts:84`, `:116` (`users` → `admin`);
   - `admin/services/admin-audit.service.ts:22`;
   - `auth/services/account-access.service.ts:33`, `:37` (typ `AccessChange`), `:172`;
   - `auth/services/auth.service.ts:225`, `:257`, `:293`, `:304`;
   - `auth/services/session.service.ts:77`;
   - `subscriptions/services/budget.service.ts:189`;
   - `users/role-grants.ts:29`.

   Z kolei `DataSource` siedzi w kontrolerze HTTP (`health/health.controller.ts:10`, `:43`, `SELECT 1` w `:56`), w CLI (`cli/role-script.ts:6`) i w funkcjach modułu (`users/role-grants.ts:52`, `:104`, `:128`).
3. **Logika zapytań w pliku encji.** `subscriptions/entities/budget-settings.entity.ts:88` (`defaultDuplicateThresholdOf(manager: EntityManager, …)`).
4. **Zduplikowana wiedza o query builderze.** Lokalne `whereDue<T extends WhereExpressionBuilder>` stoją w `subscriptions/services/alert-summary.service.ts:4`, `:41` i w `subscriptions/services/trial-reminder.service.ts:4`, `:56`.
5. **Kontrakty wire są czyste.** Żaden kontroler nie importuje encji. Odpowiedzi to typy `*Response`, np. `subscriptions/controllers/categories.controller.ts:27`. Jedyny przeciek encji do DTO to stała `EMAIL_MAX_LENGTH` importowana z pliku encji:
   - `admin/dtos/search-users.dto.ts:9`;
   - `auth/dtos/delete-account.dto.ts:3`;
   - `auth/dtos/request-link.dto.ts:4`.

   To ładuje moduł z dekoratorami TypeORM do warstwy walidacji.
6. **Rdzeń domeny jest czysty.** Żaden z czystych plików domeny (`subscription-lifecycle.ts`, `budget-alert.ts`, `cost-totals.ts`, `duplicate-warning.ts`, `trial-reminder.ts`, `alert-summary.ts`) nie importuje `typeorm` ani encji. Przeciek dotyczy więc serwisów aplikacyjnych i warstwy przekrojowej `shared/`, nie reguł biznesowych.

**Granica klient/serwer.** Front i back nie dzielą żadnego SDK: `typeorm`, `nodemailer` i `pg` nie występują w `frontend-subtracker/src/`. `express` po stronie FE jest tylko w `server.ts`. Groźnego przecieku biblioteki serwerowej do bundla klienta **nie ma**.

## Krok 2. Klasyfikacja i wybór #1

| Kandydat | (a) pliki / warstwy | (b) ryzyko i koszt wymiany dziś | (c) rozjazd intencja vs kod |
| --- | --- | --- | --- |
| **TypeORM** | **70 plików, 10 warstw** | Wysokie. Pakiet jest w linii 1.x (`^1.1.2`), więc kolejna zmiana major albo zmiana kształtu `QueryFailedError`/`driverError` uderza w logowanie wrażliwych danych, w 409 z wyścigów i w joby. Wymiana ORM wymaga dziś przepisania 18 serwisów. | **Tak.** `backend-patterns.md:129` każe ręcznie powtarzać regułę „tylko kod” w każdym nowym miejscu. Lekcja o `shared/` jako liściu przegrywa z importem `typeorm` w 6 plikach `shared/`. `EntityManager` przecina granice modułów. Projekt sam stosuje ACL dla `nodemailer`. |
| `HttpErrorResponse` (FE) | 18 plików, 4 warstwy | Niskie. `HttpClient` jest częścią Angulara, a przeciekiem jest raczej kontrakt błędów API (porównania `error.status === 4xx` w 13 komponentach stron i dialogów) niż sama biblioteka. | Brak deklaracji |
| `class-validator` / `class-transformer` | 14 / 7, jedna warstwa (DTO) | Średnie. To konwencja NestJS, siedzi tam, gdzie powinna. | Brak |
| `@nestjs/schedule` | 6, jedna warstwa (schedulery) | Niskie. Dekorator `@Cron` jest cienką powłoką nad serwisem. | Brak |
| `express` (BE) | 6, 3 warstwy | Niskie. Typy `Request`/`Response` platformy Nest. | Brak |
| `nodemailer` | 1 | Minimalne, już jest za portem `MailTransport`. | Zgodne (wzorzec do naśladowania) |

**Wybór: TypeORM.** Wygrywa w każdym kryterium:

- ma najwięcej plików i warstw;
- najwyższy koszt wymiany;
- jako jedyny ma rozjazd intencja-vs-kod: reguła prywatności logów utrzymywana „na słowo honoru” w 7 plikach, `shared/` znający bibliotekę i `EntityManager` w sygnaturach między modułami.

Drugie miejsce (`HttpErrorResponse` na froncie) zostawiam jako osobny, mniejszy kandydat. Patrz „Poza zakresem”.

## Krok 3. Diagnoza

### 3.1 Wiedza o kształcie błędu biblioteki: 7 kopii

Ta sama wiedza („`QueryFailedError` niesie w `driverError` pola `code` i `constraint` od sterownika `pg`, a jego `message` cytuje parametry zapytania”) jest zakodowana niezależnie w siedmiu miejscach:

| Plik:linia | Co rekonstruuje |
| --- | --- |
| `shared/database/failure-code.ts:10-11` | `instanceof QueryFailedError`, rzut `driverError as { code?: unknown }` |
| `shared/database/unique-violation.ts:8`, `:11-15` | ten sam rzut plus `constraint`, stała `'23505'` (`:3`) |
| `shared/database/foreign-key-violation.ts:12`, `:15-19` | ten sam rzut plus `constraint`, stała `'23503'` (`:3`) |
| `shared/logging/app-logger.ts:34-39` | `instanceof QueryFailedError`, ręczny opis `QueryFailedError (code: …)` |
| `shared/filters/safe-logging-exception.filter.ts:47-48` | to samo, druga kopia formatu |
| `shared/process/fatal-handlers.ts:16-17` | to samo, trzecia kopia formatu |
| `shared/logging/log-format.ts:94`, `:99` | literał nazwy klasy `'QueryFailedError:'` w `safeStack` |

Dwa skutki:

- Gdyby biblioteka zmieniła nazwę klasy, sposób opakowania błędu sterownika albo przeniosła `code`, siedem miejsc zepsułoby się po cichu.
- Na tej wiedzy wisi reguła prywatności logów: `QueryFailedError.message` może cytować adres e-mail.

Dokument przyznaje, że dziś regułę trzyma tylko dyscyplina: „Nowe miejsce, które loguje błąd bazy, robi to samo” (`backend-patterns.md:129`).

**Intencja kontra kod.** Lekcja z `lessons.md` mówi, że `shared/` to liść, a helpery bazy idą do `shared/database/`. Tymczasem `shared/logging`, `shared/filters` i `shared/process` importują `typeorm` bezpośrednio, zamiast pytać `shared/database`. Wiedza o bazie wyciekła więc poza własny katalog nawet wewnątrz `shared/`.

### 3.2 `EntityManager` jako waluta transakcji między modułami

Transakcja jest przekazywana jako obiekt biblioteki. Na przykład `AccountDeletionService` (moduł `auth`) woła `insertAdminAudit(manager, …)` z modułu `admin` (`auth/services/account-deletion.service.ts:8`, `:53`). Plik `admin/admin-audit-insert.ts:5-8` wprost tłumaczy, że to zwykła funkcja, bo wstrzyknięcie `AdminAuditService` dałoby cykl modułów.

Kontrakt „zapisz wiersz audytu w transakcji wywołującego” jest więc wyrażony typem `typeorm`, a nie pojęciem domeny. To samo robią:

- `users/role-grants.ts:29` (CLI, poza Nest);
- `AccountAccessService` (`auth/services/account-access.service.ts:33`, `:37`, `:172`);
- `budget-settings.entity.ts:88`, czyli zapytanie w pliku encji.

### 3.3 Query API w serwisach aplikacyjnych

Liczba użyć `Repository<`, `@InjectRepository`, `EntityManager`, `createQueryBuilder` i `.query(` na plik, z grepa:

| Plik | Użycia |
| --- | --- |
| `auth/services/auth.service.ts` | 8 |
| `subscriptions/services/subscriptions.service.ts` | 7 |
| `subscriptions/services/subscription-lifecycle.service.ts` | 7 |
| `subscriptions/services/trial-reminder.service.ts` | 6 |
| `subscriptions/services/alert-summary.service.ts` | 6 |
| `subscriptions/services/categories.service.ts` | 5 |
| `subscriptions/services/budget.service.ts` | 5 |
| `auth/services/account-access.service.ts` | 5 |
| `admin/services/admin-users.service.ts` | 5 |
| `admin/services/admin-audit.service.ts` | 5 |

Reguły biznesowe (kiedy coś jest zaległe, kto jest aktywny) mieszają się w tych plikach z operatorami TypeORM (`IsNull`, `LessThan`, `In`, `Not`), z `WhereExpressionBuilder` i z surowym SQL. Przykłady:

- `subscriptions/active-owner.ts:5-6` (`OWNER_IS_ACTIVE`), używane przez query buildery jobów;
- zduplikowane `whereDue` w dwóch serwisach jobów (Krok 1, punkt 4).

### 3.4 Czego nie ma

- Biblioteki serwerowej w bundlu klienta.
- Encji w odpowiedziach HTTP.
- TypeORM w czystych funkcjach domeny.

Diagnoza jest więc zawężona: przeciek dotyczy warstwy aplikacyjnej i przekrojowej, a rdzeń jest zdrowy.

## Krok 4. Projekt ACL

### 4.1 Katalogi, które mogą znać TypeORM po refaktorze

| Katalog | Co zawiera |
| --- | --- |
| `src/database/` | `data-source.ts`, `database.options.ts`, `migrations/` (CLI TypeORM wymaga ich z natury) oraz nowe adaptery wspólne: `database.module.ts` (przeniesione `TypeOrmModule.forRootAsync` z `app.module.ts`), `typeorm-unit-of-work.ts`, `typeorm-database-probe.ts` |
| `src/shared/database/persistence-failure.ts` | **jedyny** plik spoza `src/database/` znający `QueryFailedError` i `driverError` |
| `src/<moduł>/persistence/` | encje (przeniesione z `entities/`, nazwy `*.entity.ts` zostają, więc glob `database.options.ts:62` nadal je znajdzie), adaptery repozytoriów `typeorm-*.repository.ts`, fragmenty SQL (`OWNER_IS_ACTIVE`), moduł `<moduł>-persistence.module.ts` z `TypeOrmModule.forFeature` |

### 4.2 Value object błędu trwałości (jedyne miejsce wiedzy o kształcie błędu)

```ts
// src/shared/database/persistence-failure.ts — jedyny plik w shared/ z importem 'typeorm'
import { QueryFailedError } from 'typeorm';

export type PersistenceFailure =
  | { kind: 'unique_violation'; code: '23505'; constraint: string }
  | { kind: 'foreign_key_violation'; code: '23503'; constraint: string }
  | { kind: 'query_failed'; code: string };          // kod SQLSTATE albo nazwa klasy

// Nazwa wyprowadzona z klasy, nie literał: zmiana nazwy w bibliotece psuje spec, nie produkcję.
export const PERSISTENCE_ERROR_NAME = QueryFailedError.name;

export function persistenceFailureOf(error: unknown): PersistenceFailure | null {
  if (!(error instanceof QueryFailedError)) return null;
  const { code, constraint } = readDriverError(error.driverError);   // jedyny rzut kształtu
  if (code === '23505' && constraint) return { kind: 'unique_violation', code, constraint };
  if (code === '23503' && constraint) return { kind: 'foreign_key_violation', code, constraint };
  return { kind: 'query_failed', code: code ?? error.name };
}

// Bezpieczny opis do logów: nigdy message, query ani parameters.
export function describePersistenceFailure(error: unknown): string | null {
  const failure = persistenceFailureOf(error);
  return failure && `${PERSISTENCE_ERROR_NAME} (code: ${failure.code})`;
}

export function isPersistenceStack(stack: string): boolean {
  return stack.startsWith(`${PERSISTENCE_ERROR_NAME}:`);
}
```

Dotychczasowe helpery zostają jako cienkie funkcje bez importu biblioteki. Publiczne sygnatury się nie zmieniają, więc wołający (Krok 1) zostają nietknięci:

```ts
// shared/database/unique-violation.ts
export const isUniqueViolation = (e: unknown, constraint: string) => {
  const f = persistenceFailureOf(e);
  return f?.kind === 'unique_violation' && f.constraint === constraint;
};
// shared/database/failure-code.ts — ogólne (SMTP, fs, PG), bez 'typeorm'
export function failureCodeOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const db = persistenceFailureOf(error);
  if (db) return db.code;
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : error.name;
}
// shared/logging/app-logger.ts, shared/filters/…, shared/process/fatal-handlers.ts:
//   const safe = describePersistenceFailure(x); if (safe) return safe;
// shared/logging/log-format.ts: safeStack używa isPersistenceStack(stack)
```

### 4.3 Wąskie porty domenowe

```ts
// src/shared/transaction/unit-of-work.ts — port, bez importów biblioteki
declare const txBrand: unique symbol;
export type Tx = { readonly [txBrand]: true };            // nieprzezroczysty uchwyt transakcji

export interface UnitOfWork {
  run<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
}
export const UNIT_OF_WORK = Symbol('UNIT_OF_WORK');

// src/database/typeorm-unit-of-work.ts — adapter
export class TypeOrmUnitOfWork implements UnitOfWork {
  constructor(private readonly dataSource: DataSource) {}
  run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dataSource.transaction((manager) => work(wrapTx(manager)));
  }
}
export function managerOf(tx: Tx): EntityManager;  // WeakMap<Tx, EntityManager>, tylko dla adapterów
```

```ts
// src/admin/audit-trail.ts — port zastępujący insertAdminAudit(manager, …)
export interface AuditTrail {
  record(tx: Tx, entry: AdminAuditEntry): Promise<string>;     // zwraca id wiersza
  recordOutside(entry: AdminAuditEntry): Promise<void>;        // dotychczasowe recordOutside
}
// src/admin/persistence/typeorm-audit-trail.ts — adapter (getRepository(AdminAudit).insert)
```

```ts
// src/subscriptions/subscription.repository.ts — port agregatu (przykład; analogicznie
// Category, BudgetSettings, Session, MagicLinkToken, User/Role, JobRun, Mail)
export interface SubscriptionRepository {
  page(userId: string, query: SubscriptionListQuery): Promise<Page<SubscriptionRecord>>;
  findOwned(userId: string, id: string, tx?: Tx): Promise<SubscriptionRecord | null>;
  save(record: NewSubscription | SubscriptionRecord, tx?: Tx): Promise<SubscriptionRecord>;
  dueTransitions(today: IsoDate): Promise<LifecycleCandidate[]>;   // whereDue + OWNER_IS_ACTIVE w adapterze
}
// SubscriptionRecord — zwykły typ domenowy (subscription.types.ts), encja go implementuje.
```

```ts
// src/health/database-probe.ts
export interface DatabaseProbe { ping(): Promise<void>; }      // adapter: dataSource.query('SELECT 1')
```

Zasady portów:

- metody nazwane językiem domeny, bez operatorów (`IsNull`, `LessThan`) i bez `FindOptions`;
- blokady (`FOR UPDATE`) wyrażone metodą, np. `lockUser(tx, id)`, a tryb blokady wybiera adapter;
- reguły biznesowe zostają w czystych funkcjach domeny, które już dziś są wolne od TypeORM.

## Krok 5. Dowód izolacji i before/after

**Co dotyka wymiana albo upgrade TypeORM po refaktorze:**

1. `src/shared/database/persistence-failure.ts` (kształt błędu);
2. `src/database/*` (konfiguracja, unit of work, probe, migracje);
3. `src/*/persistence/*` (encje, adaptery).

Nic poza tymi miejscami. W szczególności nie zmieniają się:

- `shared/logging`, `shared/filters`, `shared/process`;
- serwisy aplikacyjne, kontrolery, CLI (`cli/role-script.ts` dostaje `UnitOfWork` z `src/database/`);
- funkcje domeny;
- DTO: `EMAIL_MAX_LENGTH` przenosi się do `users/user.constants.ts` bez dekoratorów.

**Before/after dla zduplikowanych miejsc.**

| Miejsce | Before | After |
| --- | --- | --- |
| `shared/database/unique-violation.ts:8-15` | `instanceof QueryFailedError` + rzut `driverError` | `persistenceFailureOf(e)?.kind === 'unique_violation'` |
| `shared/database/foreign-key-violation.ts:12-19` | ta sama kopia rzutu | `kind === 'foreign_key_violation'` |
| `shared/database/failure-code.ts:10-11` | trzecia kopia rzutu | `persistenceFailureOf(e)?.code` |
| `shared/logging/app-logger.ts:34-39`, `shared/filters/safe-logging-exception.filter.ts:47-48`, `shared/process/fatal-handlers.ts:16-17` | trzy ręczne formaty `QueryFailedError (code: …)` | jedno `describePersistenceFailure(x)` |
| `shared/logging/log-format.ts:94` | literał `'QueryFailedError:'` | `isPersistenceStack(stack)` |
| `admin/admin-audit-insert.ts:10` i wołający `auth/services/account-deletion.service.ts:53`, `users/role-grants.ts:84`, `:116` | `insertAdminAudit(manager: EntityManager, entry)` | `auditTrail.record(tx, entry)` |
| `health/health.controller.ts:43`, `:56` | `DataSource` w kontrolerze, `query('SELECT 1')` | `databaseProbe.ping()` |
| `subscriptions/services/alert-summary.service.ts:41` i `trial-reminder.service.ts:56` | dwie kopie `whereDue<T extends WhereExpressionBuilder>` | metody `dueSummaries` / `dueReminders` w adapterach `persistence/` |
| `subscriptions/entities/budget-settings.entity.ts:88` | zapytanie w pliku encji | `BudgetSettingsRepository.defaultThreshold(userId, tx?)` |

**Otwarte pytania zależne od kontraktu biblioteki. Decyzje zapisujemy w jednym miejscu: test kontraktowy obok adaptera plus akapit w `backend-patterns.md`.**

1. **Czy linia 1.x TypeORM gwarantuje `driverError.code` i `driverError.constraint` dla `pg`?** Decyzję kodujemy w `persistence-failure.ts` i jego specu (fixture'y błędu). Prawdziwe 23505/23503 przypina e2e: według `backend-patterns.md:153` stałe FK są już „przypięte testem e2e z prawdziwym 23503”.
2. **Błędy połączenia.** Czy przychodzą opakowane w `QueryFailedError`, czy jako surowy błąd gniazda z `code` na wierzchu? `connection-failure.ts:17-19` obsługuje dziś oba warianty przez `failureCodeOf`. Decyzja zostaje w ACL, a w specu potrzebny jest przypadek dla każdego wariantu.
3. **Czy `message` i `stack` błędu zapytania zawsze zaczynają się od nazwy klasy?** Od tego zależy `safeStack`. Decyzję kodujemy w `isPersistenceStack` i teście na realnym błędzie z e2e.
4. **Tryb blokady pesymistycznej i izolacja transakcji** (`SELECT … FOR UPDATE`, `backend-patterns.md:152`) zostają w adapterach repozytoriów. Port wyraża tylko intencję (`lock…`).
5. **Encja jako typ domenowy czy osobny `Record`?** Rekomendacja: typ `Record` w `<moduł>/*.types.ts`, a encja `implements` go. Do potwierdzenia przez właściciela, bo podwaja liczbę typów w 12 encjach.
6. **Fragmenty SQL specyficzne dla Postgresa** (`POLISH_COLLATION`, `OWNER_IS_ACTIVE`) są niezależne od ORM, ale używają ich tylko adaptery, więc przenosimy je do `persistence/`. `POLISH_COLLATION` zostaje w `shared/database/`, bo nie importuje `typeorm`.

## Krok 6. Weryfikacja i plan

### Komenda dla właściciela (z katalogu `backend-subtracker/`)

Wszystkie pliki produkcyjne znające TypeORM dziś:

```sh
grep -rlE "from '(@nestjs/)?typeorm'" src --include=*.ts | grep -v '\.spec\.ts$' | sort
```

**Dzisiejszy wynik: 70 plików w 10 warstwach.**

| Warstwa | Pliki |
| --- | --- |
| encje | 12 |
| serwisy aplikacyjne | 18 (17 w `*/services/` + `jobs/job-run.service.ts`) |
| moduły Nest (`app.module.ts` + 6 modułów funkcji) | 7 |
| kontroler HTTP (`health/health.controller.ts`) | 1 |
| CLI (`cli/role-script.ts`) | 1 |
| helpery modułów (`admin/admin-audit-insert.ts`, `users/role-grants.ts`) | 2 |
| konfiguracja bazy (`src/database/*.ts`) | 2 |
| migracje | 21 |
| `shared/database` | 3 |
| `shared/{logging,filters,process}` | 3 |

Dodatkowo `shared/logging/log-format.ts:94` zna nazwę klasy bez importu. Specy w `src/`, które importują TypeORM albo znają `QueryFailedError`/`driverError`: 21. Pliki e2e w `test/`: 10.

**Kryterium sukcesu.** Ta komenda ma zwrócić pustą listę:

```sh
grep -rlE "from '(@nestjs/)?typeorm'|QueryFailedError|driverError" src --include=*.ts \
  | grep -v '\.spec\.ts$' \
  | grep -vE '^src/database/|^src/shared/database/persistence-failure\.ts$|^src/[a-z-]+/persistence/'
```

**Dziś zwraca 48 plików w 8 warstwach:** encje 12, serwisy 18, moduły 7, kontroler 1, CLI 1, helpery modułów 2, `shared/database` 3, `shared/{logging,filters,process}` + `log-format.ts` 4. Po refaktorze zwraca 0.

Pliki znające zależność **po** refaktorze:

- `src/database/**`: 2 obecne + 21 migracji + `database.module.ts`, `typeorm-unit-of-work.ts`, `typeorm-database-probe.ts`;
- `src/shared/database/persistence-failure.ts`;
- `src/*/persistence/**`: 12 encji, adaptery repozytoriów, moduły `*-persistence.module.ts`.

### Plan faz

Każda faza to osobny commit na gałęzi `change/typeorm-acl`, z zielonymi `npm test` (Vitest) i `npm run lint`. Fazy 3–8 kończą się dodatkowo `npm run test:e2e`.

| Faza | Zakres | Testy Vitest | Kryterium fazy |
| --- | --- | --- | --- |
| 1 | `shared/database/persistence-failure.ts` + spec kontraktowy. `failure-code.ts`, `unique-violation.ts`, `foreign-key-violation.ts` delegują do ACL. | nowy `persistence-failure.spec.ts`; istniejące `failure-code.spec.ts`, `unique-violation.spec.ts`, `foreign-key-violation.spec.ts`, `connection-failure.spec.ts` bez zmian asercji | `grep -l QueryFailedError src/shared/database/*.ts` (bez specy) zwraca tylko `persistence-failure.ts` |
| 2 | `app-logger.ts`, `safe-logging-exception.filter.ts`, `fatal-handlers.ts`, `log-format.ts` przez `describePersistenceFailure` / `isPersistenceStack`; aktualizacja `backend-patterns.md:129` (reguła wymuszona kodem, nie dyscypliną) | istniejące `app-logger.spec.ts`, `safe-logging-exception.filter.spec.ts`, `fatal-handlers.spec.ts`, `log-format.spec.ts` | żaden plik `shared/` poza ACL nie zna `typeorm` ani `QueryFailedError` |
| 3 | Port `UnitOfWork`/`Tx` + adapter; port `AuditTrail` zamiast `insertAdminAudit(manager)`; `EMAIL_MAX_LENGTH` do pliku bez dekoratorów | spec adaptera na fałszywym `DataSource`; istniejące specy `account-access`, `admin-audit`, `role-grants` | brak `EntityManager` w sygnaturach między modułami (`auth`→`admin`, `users`→`admin`) |
| 4 | `DatabaseProbe` dla `/health`; `cli/role-script.ts` i `users/role-grants.ts` przez `UnitOfWork`; `TypeOrmModule.forRootAsync` do `database/database.module.ts` | `health.controller.spec.ts` na fałszywym probe | kontroler, CLI i `app.module.ts` bez `typeorm` |
| 5 | Moduły `jobs` i `mail`: encje do `persistence/`, `JobRunRepository`, `MailAuditRepository` | `job-run.service.spec.ts` i `mail.service.spec.ts` na fałszywych repozytoriach | grep sukcesu nie zwraca plików z `jobs/` i `mail/` |
| 6 | Moduły `users` i `admin` (`AccountSettings`, `Roles`, `AdminUsers`) | specy serwisów na fałszywych portach | to samo dla `users/` i `admin/` |
| 7 | Moduł `auth` (`Session`, `MagicLinkToken`, blokada konta przez `lockUser`) | specy `auth`, `session`, `account-access`, `auth-cleanup` | to samo dla `auth/` |
| 8 | Moduł `subscriptions` (`Subscription`, `Category`, `BudgetSettings`, `CategorySetting`; `whereDue` i `OWNER_IS_ACTIVE` w adapterach) | specy 7 serwisów `subscriptions/services/` | grep sukcesu zwraca **0** |
| 9 | Strażnik granicy: spec Vitest skanujący `src/**/*.ts` (bez specy) z allowlistą katalogów ACL; lekcja przez `/10x-lesson` | nowy spec architektury | test pada, gdy nowy plik spoza ACL zaimportuje `typeorm` |

Uwagi do faz:

- **Migracje.** Przeniesienie encji nie zmienia schematu. Po fazach 5–8 `npm run migration:generate -- Check` ma zakończyć się komunikatem „No changes in database schema were found” (zgodnie z lekcją o migracjach). Wygenerowanego pliku nie commitujemy.
- **Kolejność.** Fazy 1–2 dają największą wartość przy najmniejszym ryzyku: prywatność logów przestaje zależeć od dyscypliny. Można je wydać jako osobną zmianę przed fazami 3–9.
- **Koszt.** Fazy 5–8 to większość pracy (18 serwisów). Jeśli właściciel uzna je za przedwczesne, kryterium pośrednie po fazie 4 brzmi: grep sukcesu zwraca wyłącznie encje, serwisy i moduły Nest, a żadnego pliku z `shared/`, kontrolerów, CLI ani helperów.

### Poza zakresem (kandydat #2)

`HttpErrorResponse` we froncie: 18 plików, ręczne `error.status === 4xx`, np.:

- `pages/budget/budget.ts:522`;
- `subscriptions/subscription-form/subscription-form.ts:350`;
- `pages/subscriptions/subscriptions.ts:515`.

Ciała błędów są dekodowane osobno w `auth/account-blocked.ts:13` i `subscriptions/unusable-category.ts:13`. Naturalny ACL to jeden `ApiFailure` VO w `shared/` (np. `toApiFailure(error): { kind: 'not_found' | 'conflict' | 'validation' | 'blocked' | … }`). To osobny plan, bo przeciekiem jest tam kontrakt błędów API, a nie wymienialność biblioteki.

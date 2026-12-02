---
title: "Niezmiennik cyklu życia subskrypcji: agregat Subscription jako jedyny strażnik"
created: 2026-12-02
type: refactor-plan
---

# Niezmiennik cyklu życia subskrypcji: agregat `Subscription` jako jedyny strażnik

> Plan refaktoru, nie implementacja. Kod produkcyjny się nie zmienia. Aliasy ścieżek jak w
> `context/domain/domain-distillation.md`: `be/` = `backend-subtracker/src/`, `fe/` = `frontend-subtracker/src/app/`,
> `prd` = `context/foundation/prd.md`, `bp` = `context/foundation/backend-patterns.md`. Identyfikatory R-xx, T-xx, D-xx
> i Q-xx pochodzą z destylacji domeny (2026-12-01). Ten plan ich nie zmienia i nie podważa
> „Rozstrzygnięć po raporcie”: Q-01 (przypomnienie „najwyżej raz”), Q-02, Q-03 i Q-05 zostają tak, jak je rozstrzygnięto.

## Krok 0: kontekst

- **Produkt:** rejestr płatności cyklicznych z cyklem życia, sumami, limitami i ostrzeżeniem o duplikatach.
  Sukces mierzy się tym, że użytkownik dodaje pierwszą subskrypcję w niecałe 3 minuty (`prd:35`) i że sumy zgadzają się
  z ręcznym wyliczeniem dla 100% subskrypcji (`prd:36`). Bezpieczniki to prywatność i izolacja kont (`prd:44-45`).
- **Reguła, którą PRD nazywa wprost kluczową:** FR-013, „trial → active → cancelled_pending → cancelled z logiką
  przejść” (`prd:104`). Sokratejska odpowiedź do FR-013 brzmi: „to kluczowa reguła domenowa MVP; formalna maszyna stanów
  (…) zostaje, bo bez niej cykl życia sprowadza się do zwykłego pola statusu” (`prd:105`). Zależą od niej FR-014
  (przypomnienie 7 dni przed końcem triala, `prd:106`) i FR-004 (data końca triala „dla subskrypcji w trialu”, `prd:74`).
- **Stack i warstwy:** NestJS 12 + TypeORM (natywny ESM) i Angular 22 SSR. Logika biznesowa w backendzie siedzi
  w czterech miejscach: DTO z `class-validator` (brzeg HTTP), serwisy Nest (`be/subscriptions/services/`), czyste funkcje
  modułu (`subscription-lifecycle.ts`, `cost-totals.ts`, `budget-alert.ts`, `duplicate-warning.ts`) i SQL pisany
  w query builderach. Encje TypeORM są anemiczne (same kolumny). Baza pilnuje tylko kluczy obcych, unikalności i NOT NULL,
  bez CHECK (destylacja, Summary). Frontend powiela reguły w walidatorach formularza i w warunkach szablonów.

## Krok 1: niezmienniki (zidentyfikowane)

| id | niezmiennik (zawsze prawdziwy) | źródło w dokumentach | gdzie w kodzie |
|---|---|---|---|
| R-01 | Subskrypcja ma datę końca triala **wtedy i tylko wtedy**, gdy jej status to `trial`; przy trialu data rozliczenia ≥ koniec triala | `A/2026-11-11-first-subscription-in-list:25` („koniec trialu tylko i zawsze przy Trial; rozliczenie ≥ koniec trialu”), `prd:74` | `be/subscriptions/dtos/create-subscription.dto.ts:22-55` |
| R-02 | Przejścia akcji: `trial\|active` → `cancelled_pending`, `cancelled_pending` → `active`; przejścia czasu: `trial` → `active` po końcu triala, `cancelled_pending` → `cancelled` po dacie rozliczenia | `prd:104`, `bp:188` | `be/subscriptions/subscription-lifecycle.ts:9-20`; job `be/subscriptions/services/subscription-lifecycle.service.ts:42-74` |
| R-02a | `PUT` jest wolną ręczną korektą statusu i dat, ale „według reguł z S-02” (czyli R-01 i R-04) | `bp:190` | `be/subscriptions/services/subscriptions.service.ts:251-275` |
| R-03 | Data rozliczenia `active` nie zostaje w przeszłości dłużej niż do najbliższego przebiegu joba; przesunięcie o całe cykle | `A/2026-11-15-subscription-lifecycle:68`, `bp:195` | `be/subscriptions/subscription-lifecycle.ts:38-56`; `subscription-lifecycle.service.ts:79-131` |
| R-04 | Kwota 0–99 999,99 zł, 2 miejsca; zamknięte listy statusu, cyklu i formy płatności | `prd:74-75`, `bp:148`, `bp:150` | `create-subscription.dto.ts:65-75` |
| R-05 | Przypomnienie o końcu triala najwyżej raz na datę końca (rozstrzygnięcie Q-01) | `prd:106`, `bp:229` | `be/subscriptions/services/trial-reminder.service.ts:56-74` |
| R-06 | Progi alertu 0–100, ostrzeżenie < alarm | `A/2026-12-01-configurable-budget-alert-thresholds:23` | `be/subscriptions/dtos/update-budget.dto.ts:50-75,94-102` |
| R-07/R-08 | Limit porównywany z tą samą sumą miesięczną; prognoza i alert po zapisie mówią to samo | `bp:168`, `A/2026-12-01-budget-forecast-before-add:67` | `be/subscriptions/cost-totals.ts:24,66-77`, `be/subscriptions/budget-forecast.ts:67` |
| R-11 | Usunąć można tylko pustą kategorię | `prd:86` | `be/subscriptions/services/categories.service.ts:157-176` |
| R-13 | Cudza kategoria daje ten sam 400 co nieistniejąca | `bp:151` | `categories.service.ts:219-227` |
| R-14 | Konto widzi wyłącznie własne dane | `prd:145` | `subscriptions.service.ts:108` i zapytania z `userId` |
| R-15/R-16 | Zablokowane konto bez logowania i sesji; nikt nie zarządza sobą ani kontem równej lub wyższej rangi | `prd:146-149` | `be/auth/services/account-access.service.ts:71`, `be/admin/admin-rank.ts:22-29` |

## Krok 2: klasyfikacja i wybór #1

Osie: **(a) rdzeniowość** (1–5, czy bez reguły produkt traci sens), **(b) rozsmarowanie** (liczba miejsc i warstw,
w których reguła jest zapisana albo zakładana), **(c) egzekwowanie** (*egzekwowany* w jednym miejscu, przez które
przechodzi każdy zapis / *tylko deklarowany* / *naruszalny*, czyli jest droga zapisu, która omija strażnika).

| id | (a) rdzeń | (b) rozsmarowanie | (c) egzekwowanie | komentarz |
|---|---|---|---|---|
| **R-01 + R-02** (spójność stanu subskrypcji) | **5** (FR-013 „kluczowa reguła”, od niej zależy FR-014) | **≈ 14 miejsc w 4 warstwach**: DTO, serwis (×3 ścieżki), SQL joba (×3 kroki), zapytania odczytu (×2), frontend (×5) | **naruszalny od środka**: strażnik stoi tylko na brzegu HTTP (DTO); akcje i job piszą stan surowym SQL i dochowują reguły z dyscypliny; baza przyjmie wszystko | wybrany |
| R-03 | 4 | 2 pliki, 1 warstwa | egzekwowany (job + czysta funkcja z testami) | dobrze skupiony |
| R-04 | 3 | DTO + frontend | egzekwowany na brzegu; baza przyjmie więcej | reguły formatu, nie stanu |
| R-05 | 4 | 1 serwis | egzekwowany z przyjętym ryzykiem (Q-01) | zamknięte przez właściciela |
| R-06 | 3 | DTO + frontend | egzekwowany na brzegu | jeden zapis (`PUT /budget`), jedna droga |
| R-07/R-08 | 5 | wspólna funkcja `alertOf` | egzekwowany: jedno miejsce z definicji | wzorcowy |
| R-11, R-13 | 2–3 | 1 serwis | egzekwowany (transakcja + blokada, FK) | Supporting |
| R-14 | 4 (Guardrail) | każde zapytanie | egzekwowany w aplikacji, bez RLS | polityka przekrojowa, nie agregat |
| R-15/R-16 | 3 | 2 serwisy | egzekwowany (transakcja pod blokadą) | Supporting |

**Wybór #1: spójność stanu cyklu życia subskrypcji** (R-01 + R-02 + R-02a jako jedna reguła):

> Każda zapisana subskrypcja jest w jednym z czterech stanów i ma dokładnie te daty, których ten stan wymaga:
> `trial` ma `trialEndDate` i `nextBillingDate ≥ trialEndDate`; każdy inny status ma `trialEndDate = null`.
> Stan zmienia się tylko przez dozwolone przejście (akcja, upływ czasu) albo przez ręczną korektę, która sama musi
> dać stan spójny.

Uzasadnienie:

1. **Rdzeniowość jest najwyższa w produkcie.** PRD odrzuca wprost model „zwykłego pola statusu” (`prd:105`).
   Na stanie opierają się sumy (`COUNTED_STATUSES`, `bp:159`), sortowanie listy, przypomnienie o trialu i job.
2. **Reguła jest najbardziej rozsmarowana spośród rdzeniowych.** R-07/R-08 (też rdzeń) żyją w jednej funkcji.
   Spójność stanu jest zapisana osobno w DTO, w trzech ręcznych `SET` serwisu i joba oraz w pięciu miejscach frontendu.
3. **Reguła jest najsłabiej egzekwowana spośród rdzeniowych.** Destylacja oznaczyła R-01 jako *enforced*, i na brzegu
   HTTP to prawda. Strażnik siedzi jednak na warstwie wejścia, nie na modelu: `cancel` i trzy kroki joba zapisują
   status i daty z pominięciem DTO, a poprawność ich `SET` wynika z tego, że autor pamiętał o regule
   (`trialEndDate: null` w `subscription-lifecycle.service.ts:47`, `COALESCE` w `subscriptions.service.ts:289`). Baza nie
   ma CHECK (`be/database/migrations/1794406389791-SubscriptionsSchema.ts:14`). Nowa droga zapisu (import, akcja
   „wznów anulowaną”, seeder, CLI) nie ma strażnika, którego mogłaby użyć. Konsumenci odczytu też nie ufają regule
   i sprawdzają ją po swojemu (Krok 3).

To nie jest powtórka rozjazdu z destylacji: dzisiejsze dane są spójne. Diagnoza dotyczy tego, *gdzie* reguła jest
pilnowana. To luka strukturalna (ranking destylacji, pozycja #5: „reguły trzyma tylko aplikacja”), a nie błąd w danych.

## Krok 3: diagnoza

### Gdzie dziś żyje reguła

| # | warstwa | plik:linia | co robi z regułą | ocena |
|---|---|---|---|---|
| 1 | brzeg HTTP (DTO) | `be/subscriptions/dtos/create-subscription.dto.ts:22-33` | `TrialEndDateRule`: data wymagana przy `trial`, zabroniona przy innym statusie | **jedyny pełny strażnik R-01**, ale tylko dla POST i PUT |
| 2 | brzeg HTTP (DTO) | `create-subscription.dto.ts:36-55` | `NotBeforeTrialEnd`: `nextBillingDate ≥ trialEndDate` przy trialu | j.w. |
| 3 | serwis (zapis) | `be/subscriptions/services/subscriptions.service.ts:71-88` (`subscriptionFields`, zwłaszcza 82-85) | po cichu zeruje `trialEndDate` dla statusu innego niż `trial` | **połyka**: gdyby DTO coś przepuściło, serwis znormalizuje dane zamiast odmówić |
| 4 | serwis (akcja) | `subscriptions.service.ts:286-292` | `cancel`: reguła „anulowany trial kończy się z trialem” zapisana jako SQL `COALESCE(trial_end_date, next_billing_date)` (289) + `trialEndDate: null` (290) | reguła domeny w napisie SQL; spójność R-01 zależy od tego wiersza |
| 5 | serwis (akcja) | `subscriptions.service.ts:294-298`, `302-337` | `resume` i `transition`: dozwolone `from` z list, warunkowe `UPDATE … status IN (…)`, 409 `wrong_status` przez `withDenial` (320-325) | przejścia egzekwowane; brak sprawdzenia, czy wynikowy stan spełnia R-01 |
| 6 | moduł (stałe) | `be/subscriptions/subscription-lifecycle.ts:9-20` | `CANCELLABLE_STATUSES`, `CANCELLED_STATUS`, `RESUMABLE_STATUSES`, `RESUMED_STATUS` | dane przejść bez zachowania; komentarz (5) zastrzega, że `PUT` ich nie używa |
| 7 | job (SQL) | `be/subscriptions/services/subscription-lifecycle.service.ts:43-52` | `trial → active` z `trialEndDate: null` (47) | R-01 dochowany ręcznie w `SET` |
| 8 | job (SQL) | `subscription-lifecycle.service.ts:54-65` | `cancelled_pending → cancelled` (58) | przejście czasu poza modelem |
| 9 | job (SQL) | `subscription-lifecycle.service.ts:79-131` (CAS 101-116) | przesunięcie daty `active` z warunkiem na odczytaną datę (113) | dobrze chronione przed wyścigiem, ale reguła „tylko `active`” znów w SQL |
| 10 | odczyt (SQL) | `be/subscriptions/subscription-order.ts:34` | `CASE WHEN status = 'trial' THEN trialEndDate ELSE nextBillingDate END` | **zakłada** R-01 (przy trialu bez daty sortuje po `NULL`) |
| 11 | odczyt (SQL) | `be/subscriptions/services/trial-reminder.service.ts:62-66` | `status = 'trial'` **i** `trial_end_date BETWEEN …` | zakłada R-01, sprawdza oba warunki osobno |
| 12 | persystencja | `be/subscriptions/entities/subscription.entity.ts:70-83`; migracja `…SubscriptionsSchema.ts:14` | `status varchar(32)`, `trial_end_date date NULL`, bez CHECK | **brak strażnika**: dowolny status, trial bez daty, `active` z datą triala |
| 13 | UI (formularz) | `fe/subscriptions/subscription-form/subscription-form.ts:177-180`, `237-248` | `notBeforeDate` przy trialu; pole włączane tylko przy `trial` | kopia R-01 (UX, nie strażnik) |
| 14 | UI (mapowanie) | `fe/subscriptions/subscription-request.ts:35`, `47-49`, `57-60` | brak żądania bez daty triala; data wysyłana tylko przy trialu; przy odczycie `status === 'trial' && trialEndDate !== null` | kopia R-01 i **brak zaufania** do odpowiedzi API |
| 15 | UI (etykiety) | `fe/subscriptions/subscription-labels.ts:88-92` (`referenceDate`) | ten sam podwójny warunek co (14) | kopia (10) z tą samą nieufnością |
| 16 | UI (akcje) | `fe/pages/subscriptions/subscription-table/subscription-table.ts:97-99` (`cancellable`); `subscription-table.html:114,127,223,236` | `active \|\| trial` → „Anuluj”, `cancelled_pending` → „Przywróć” | **kopia** `CANCELLABLE_STATUSES`/`RESUMABLE_STATUSES` wpisana na stałe |
| 17 | UI (typy) | `fe/subscriptions/subscription.types.ts:89-90` | komentarz powtarza R-01 | dokumentacja w kodzie |

### Wnioski diagnozy

- **Warstwy, które reguły nie egzekwują:** persystencja (12) i obie ścieżki zapisu poza DTO, czyli akcje (4, 5) i job
  (7, 8, 9). Akcje i job spełniają R-01 tylko dlatego, że ich `SET` napisano poprawnie. Nic tego nie sprawdza.
- **Niespójności:** R-01 jest zapisany w sześciu formach: dwa walidatory DTO, ciche zerowanie w serwisie, `COALESCE`
  w SQL, `trialEndDate: null` w jobie, warunki we frontendzie. Lista przejść istnieje w backendzie (6) i osobno
  we frontendzie (16). Dodanie przejścia (np. „wznów `cancelled`”, `bp:190`) wymaga zmian w obu miejscach
  i w SQL, a żaden test nie pilnuje, że kopie się zgadzają.
- **UI jako jedyny strażnik:** nie ma takiego miejsca. Backend odmawia każdego niedozwolonego przejścia i każdej złej
  kombinacji dat z POST/PUT. Jedynym strażnikiem jest za to **brzeg HTTP**, a nie model: dowolny kod uruchomiony
  wewnątrz procesu (job, przyszły skrypt CLI, seeder) może zapisać stan niespójny.
- **Połykanie błędu:** `subscriptionFields` (3) zamienia sprzeczną datę triala na `null`, zamiast zgłosić błąd. Dziś to
  martwa gałąź, bo DTO odrzuca taki przypadek wcześniej. Jeśli jednak DTO kiedyś to przepuści, dane zostaną po cichu
  zmienione. Frontend (14, 15) „naprawia” przy odczycie trial bez daty, więc ewentualne naruszenie w bazie nie
  będzie widoczne w UI. Z kolei sortowanie (10) i przypomnienie (11) potraktują taki wiersz inaczej: trafi na koniec
  grupy i nie dostanie przypomnienia. Naruszenie nie da żadnego objawu, który ktoś mógłby zauważyć.
- **Dobre wzorce do zachowania:** warunkowy `UPDATE` jako ochrona przed wyścigiem akcji i joba (`bp:189`), CAS na
  odczytanej dacie w kroku 3 joba, 409 `wrong_status` przez `withDenial` z kodem z `subscription-denials.ts:15`.

## Krok 4: projekt agregatu-strażnika

### Granica agregatu

- **Root:** `Subscription` (identyczność: `id`, właściciel `ownerId`). Wewnątrz root trzyma value object
  `LifecycleState` (unia rozłączna statusu i dat) oraz pola opisowe: nazwę, kwotę (`Amount`), cykl, formę płatności
  i `categoryId`.
- **Poza agregatem:** kategoria (inny agregat, tylko referencja przez `categoryId`; to, czy konto może jej użyć, sprawdza
  dalej `CategoriesService.findUsable`), znacznik przypomnienia `trialReminderSentFor` (stan procesu wysyłki R-05,
  nie stanu domeny) i sumy/alerty (odczyt, liczony przy odczycie, `bp:167`).
- **Jedno miejsce egzekwowania:** każda zmiana `status`, `trialEndDate` i `nextBillingDate` przechodzi przez metodę
  roota. Encja TypeORM zostaje modelem zapisu (mapowanie), bez logiki. Nowy kod nie pisze tych trzech kolumn
  query builderem z pominięciem repozytorium agregatu. Zakaz pilnuje test architektoniczny (Faza 6).

### Typy i błędy domenowe (`be/subscriptions/domain/`)

```ts
// lifecycle-state.ts — stan i daty jako jedna wartość; niespójnej kombinacji nie da się zbudować.
export type LifecycleState =
  | { readonly status: SubscriptionStatus.TRIAL; readonly trialEndDate: DateOnly; readonly nextBillingDate: DateOnly }
  | { readonly status: SubscriptionStatus.ACTIVE; readonly nextBillingDate: DateOnly }
  | { readonly status: SubscriptionStatus.CANCELLED_PENDING; readonly nextBillingDate: DateOnly }
  | { readonly status: SubscriptionStatus.CANCELLED; readonly nextBillingDate: DateOnly };

export type LifecycleAction = 'cancel' | 'resume';

// subscription-errors.ts — nazwane błędy domeny, bez zależności od Nest.
export abstract class SubscriptionDomainError extends Error {
  abstract readonly code: string;
}
export class TrialEndDateRequired extends SubscriptionDomainError { readonly code = 'trial_end_date_required'; }
export class TrialEndDateNotAllowed extends SubscriptionDomainError {
  readonly code = 'trial_end_date_not_allowed';
  constructor(readonly status: SubscriptionStatus) { super(); }
}
export class BillingBeforeTrialEnd extends SubscriptionDomainError { readonly code = 'billing_before_trial_end'; }
export class TransitionNotAllowed extends SubscriptionDomainError {
  readonly code = 'transition_not_allowed';
  constructor(readonly action: LifecycleAction, readonly from: SubscriptionStatus) { super(); }
}
// Zapis warunkowy nie trafił w wiersz: między odczytem a zapisem zmienił go job, inna karta albo usunięcie.
export class LifecycleChangedConcurrently extends SubscriptionDomainError { readonly code = 'lifecycle_changed'; }
```

`DateOnly` to istniejący kształt `YYYY-MM-DD` (`be/shared/validation/date-only.ts`). Brand typu dodajemy w `shared/`,
zgodnie z lekcją „Kod ogólny w `shared/`”.

### Root i metody z warunkami wstępnymi

```ts
// subscription.ts
export interface LifecycleInput {          // surowe wejście z formularza (POST/PUT)
  status: SubscriptionStatus;
  trialEndDate: DateOnly | null;
  nextBillingDate: DateOnly;
}

export class Subscription {
  private constructor(
    readonly id: string | null,            // null przed pierwszym zapisem
    readonly ownerId: string,
    private details: SubscriptionDetails,  // name, amount, billingCycle, paymentMethod, categoryId
    private state: LifecycleState,
    private readonly loadedState: LifecycleState | null, // do zapisu warunkowego (CAS)
  ) {}

  // Jedyna fabryka stanu z wejścia. Tu jest cały R-01.
  static lifecycleFrom(input: LifecycleInput): LifecycleState {
    if (input.status === SubscriptionStatus.TRIAL) {
      if (input.trialEndDate === null) throw new TrialEndDateRequired();
      if (input.nextBillingDate < input.trialEndDate) throw new BillingBeforeTrialEnd();
      return { status: input.status, trialEndDate: input.trialEndDate, nextBillingDate: input.nextBillingDate };
    }
    if (input.trialEndDate !== null) throw new TrialEndDateNotAllowed(input.status);
    return { status: input.status, nextBillingDate: input.nextBillingDate };
  }

  static register(ownerId: string, details: SubscriptionDetails, input: LifecycleInput): Subscription {
    return new Subscription(null, ownerId, details, Subscription.lifecycleFrom(input), null);
  }

  static rehydrate(row: PersistedSubscription): Subscription {
    // Wiersz z bazy też przechodzi przez lifecycleFrom: naruszenie w danych to błąd, nie ciche „naprawienie”.
    const state = Subscription.lifecycleFrom(row);
    return new Subscription(row.id, row.ownerId, row.details, state, state);
  }

  // PUT (FR-005, bp:190): dowolny status i daty, ale wynik musi spełniać R-01. Bez list przejść, celowo.
  correct(details: SubscriptionDetails, input: LifecycleInput): void {
    this.details = details;
    this.state = Subscription.lifecycleFrom(input);
  }

  // POST …/cancel. Pre: status ∈ {trial, active}. Anulowany trial kończy się z trialem (bp:188).
  cancel(): void {
    const s = this.state;
    if (s.status === SubscriptionStatus.TRIAL) {
      this.state = { status: SubscriptionStatus.CANCELLED_PENDING, nextBillingDate: s.trialEndDate };
      return;
    }
    if (s.status === SubscriptionStatus.ACTIVE) {
      this.state = { status: SubscriptionStatus.CANCELLED_PENDING, nextBillingDate: s.nextBillingDate };
      return;
    }
    throw new TransitionNotAllowed('cancel', s.status);
  }

  // POST …/resume. Pre: status = cancelled_pending. Daty zostają.
  resume(): void {
    const s = this.state;
    if (s.status !== SubscriptionStatus.CANCELLED_PENDING) throw new TransitionNotAllowed('resume', s.status);
    this.state = { status: SubscriptionStatus.ACTIVE, nextBillingDate: s.nextBillingDate };
  }

  // Job, jeden przebieg dla jednej subskrypcji, w kolejności z bp:194: trial → active, potem przesunięcie daty;
  // cancelled_pending → cancelled. Idempotentne: drugi przebieg tego samego dnia nic nie zmienia.
  advance(today: DateOnly): LifecycleChange[] {
    const changes: LifecycleChange[] = [];
    let s = this.state;
    if (s.status === SubscriptionStatus.TRIAL && s.trialEndDate < today) {
      s = { status: SubscriptionStatus.ACTIVE, nextBillingDate: s.nextBillingDate };
      changes.push('trial_activated');
    }
    if (s.status === SubscriptionStatus.CANCELLED_PENDING && s.nextBillingDate < today) {
      s = { status: SubscriptionStatus.CANCELLED, nextBillingDate: s.nextBillingDate };
      changes.push('cancellation_completed');
    }
    if (s.status === SubscriptionStatus.ACTIVE && s.nextBillingDate < today) {
      s = { ...s, nextBillingDate: rolledBillingDate(s.nextBillingDate, this.details.billingCycle, today) };
      changes.push('billing_date_rolled');
    }
    this.state = s;
    return changes;
  }

  // Dla API i frontendu: jedyne źródło listy dostępnych akcji (zastępuje fe `cancellable`).
  allowedActions(): LifecycleAction[] { /* cancel dla trial|active, resume dla cancelled_pending */ }

  // Czytane przez sortowanie i przypomnienie (dziś ich CASE w SQL).
  referenceDate(): DateOnly { return this.state.status === SubscriptionStatus.TRIAL ? this.state.trialEndDate : this.state.nextBillingDate; }

  snapshot(): SubscriptionSnapshot { /* stan do zapisu i odpowiedzi */ }
  expectedState(): LifecycleState | null { return this.loadedState; }
}
```

`rolledBillingDate` (`be/subscriptions/subscription-lifecycle.ts:38-56`) zostaje czystą funkcją i przechodzi do
`domain/` bez zmian. Listy `CANCELLABLE_STATUSES` i `RESUMABLE_STATUSES` przestają być źródłem prawdy: zastępują je
gałęzie `cancel()`/`resume()`/`allowedActions()`. Na czas przejścia zostają jako eksport wyliczany z jednej tabeli
przejść w `domain/lifecycle-transitions.ts`, żeby nie zmieniać importów w testach naraz.

### Repozytorium agregatu

```ts
// be/subscriptions/domain/subscription.repository.ts (port) + infrastruktura na TypeORM obok serwisów
export interface SubscriptionRepository {
  // Zawsze zawężone do konta (R-14): cudzy i nieistniejący dają null, tak jak dziś (ten sam 404).
  load(ownerId: string, id: string): Promise<Subscription | null>;
  // Job: wiersze, którym advance(today) może coś zmienić (ten sam warunek co dziś w trzech krokach),
  // konta zablokowane pominięte (OWNER_IS_ACTIVE), porcjami po N wierszy.
  loadDue(today: DateOnly, batchSize: number): AsyncIterable<Subscription>;
  insert(subscription: Subscription): Promise<Subscription>;
  // Zapis warunkowy: UPDATE … WHERE id AND user_id AND status = :expected.status
  //   AND next_billing_date = :expected.nextBillingDate AND trial_end_date IS NOT DISTINCT FROM :expected.trialEndDate.
  // 0 wierszy → LifecycleChangedConcurrently (albo NotFound, gdy wiersza konta już nie ma).
  save(subscription: Subscription): Promise<void>;
}
```

**Atomowość:** jeden agregat zapisuje się jednym `UPDATE`, więc transakcja nie jest potrzebna. Zapis warunkowy
na stanie z odczytu (CAS) zachowuje dzisiejszą gwarancję „akcja i job nigdy się nie nadpisują i nie potrzebują
blokad” (`bp:189`). Ten sam mechanizm działa już w kroku 3 joba (`subscription-lifecycle.service.ts:113`). Koszt
zmiany: akcja robi teraz odczyt i zapis zamiast jednego `UPDATE`. Przy jednym procesie API (Q-05) i skali konta
prywatnego to dopuszczalne. Kolumna `version` (`@VersionColumn`) jest alternatywą, ale wymaga migracji i nie daje tu
nic ponad CAS, więc jej nie proponujemy. Po CAS-miss nie ma ponawiania (`no-spammy-retries`): akcja odpowiada 409
`wrong_status`, a job liczy wiersz do następnego przebiegu, jak dziś.

**Job na agregacie:** kroki 1 i 2 przestają być zbiorczymi `UPDATE`. Każdy wiersz z `loadDue` przechodzi przez
`advance(today)` → `save`. Licznik `LifecycleRunResult` (`trialsActivated`, `cancellationsCompleted`,
`billingDatesRolled`, `billingRollFailed`) liczy się ze zwróconych `LifecycleChange[]`. Nazwy kroków `inStep`
zostają w przebiegu: `trial_to_active` i `cancelled_pending_to_cancelled` obejmują odczyt porcji, a błędy
pojedynczych wierszy idą dalej ścieżką `billingRollFailed`. Kontrakt `/health.jobs` i `job_run.failure`
(`<step>: <code>`) się nie zmienia. Ryzyko: N zapisów zamiast 2. Przy porcjach i tej skali to bez znaczenia, ale
przegląd planu powinien to potwierdzić (Faza 4).

### Cienkie API: parse → metoda agregatu → mapowanie błędu

```ts
// SubscriptionsService (application service) — bez reguł domeny.
async cancel(userId: string, id: string): Promise<SubscriptionResponse> {
  return this.mutate(userId, id, (s) => s.cancel(), 'cancel');
}
async update(userId: string, id: string, dto: CreateSubscriptionDto): Promise<SubscriptionResponse> {
  const category = await this.usableCategory(userId, dto.categoryId);          // bez zmian (R-13)
  return this.mutate(userId, id, (s) => s.correct(detailsFrom(dto, category), lifecycleInputFrom(dto)));
}
private async mutate(userId, id, change: (s: Subscription) => void, action?: LifecycleAction) {
  const subscription = await this.repo.load(userId, id);
  if (subscription === null) throw new NotFoundException(NOT_FOUND_MESSAGE);
  try {
    change(subscription);
    await this.repo.save(subscription);
  } catch (error) {
    throw toHttpError(error, { subscriptionId: id, action });   // nieznany błąd leci dalej bez zmian
  }
  return toSubscriptionResponse(subscription.snapshot(), …);
}
```

Mapowanie (`be/subscriptions/subscription-denials.ts`, obok istniejących kodów; kody jako eksportowane stałe,
`bp:121`):

| błąd domenowy | HTTP | ciało | linia `Denials` |
|---|---|---|---|
| `TransitionNotAllowed` | 409 | `The subscription status does not allow this action` (bez zmian) | `withDenial(…, { code: WRONG_STATUS_DENIAL, ids: { subscription, action } })`, jak dziś `subscriptions.service.ts:320-325` |
| `LifecycleChangedConcurrently` | 409 | ten sam co wyżej | ten sam `wrong_status`: skutek dla użytkownika jest ten sam co dziś po przebiegu joba |
| `TrialEndDateRequired`, `TrialEndDateNotAllowed`, `BillingBeforeTrialEnd` | 400 | kształt ciała `ValidationPipe` (`{ statusCode, message: [<dzisiejszy komunikat>], error }`), komunikaty z `create-subscription.dto.ts:31,53` | `withDenial(…, { code: VALIDATION_DENIAL, fields: ['trialEndDate'] \| ['nextBillingDate'] })`, czyli ta sama linia co dziś z `LoggingValidationPipe` (`be/shared/validation/validation-pipe.ts:58`) |
| błąd domeny przy `rehydrate` (dane naruszone w bazie) | 500 (nie mapujemy) | — | linia `error` z filtra; to usterka, nie pomyłka użytkownika |

Kontrakt API się nie zmienia: te same statusy, ciała i linie odmów. DTO zostawia tylko kształt i format:
`@IsOptional() @IsDateOnly()` na `trialEndDate`, `@IsDateOnly()` na `nextBillingDate`, enumy, kwotę.
`TrialEndDateRule` i `NotBeforeTrialEnd` znikają z DTO, bo regułę stanu ma agregat. Walidatory frontendu (13, 14)
zostają jako UX: dają szybką podpowiedź przy polu, ale serwer jest jedynym strażnikiem.

## Krok 5: przed i po, fazy, testy, nazwy

### Before/after dla każdego dzisiejszego miejsca reguły

| # | przed | po |
|---|---|---|
| 1, 2 | `TrialEndDateRule`, `NotBeforeTrialEnd` w DTO (`create-subscription.dto.ts:22-55`) | DTO sprawdza tylko format; `Subscription.lifecycleFrom` rzuca `TrialEndDateRequired` / `TrialEndDateNotAllowed` / `BillingBeforeTrialEnd`; ten sam 400 przez `toHttpError` |
| 3 | `subscriptionFields` po cichu zeruje datę triala (`subscriptions.service.ts:82-85`) | znika; `detailsFrom(dto)` + `lifecycleInputFrom(dto)` przekazują wejście bez zmian, a sprzeczność jest błędem domenowym |
| 4 | `cancel`: `COALESCE` w SQL (`:289-290`) | `Subscription.cancel()`, gałąź `TRIAL` ustawia `nextBillingDate = trialEndDate`; SQL tylko zapisuje wynik (CAS) |
| 5 | `transition` z listami `from` i warunkowym `UPDATE` (`:302-337`) | `mutate` → `load` → metoda → `save` (CAS); 409 z `TransitionNotAllowed` albo `LifecycleChangedConcurrently` |
| 6 | listy przejść jako dane (`subscription-lifecycle.ts:9-20`) | jedna tabela przejść w `domain/lifecycle-transitions.ts`, czytana przez `cancel/resume/allowedActions`; stare eksporty wyliczane z niej do końca Fazy 5, potem usunięte |
| 7, 8 | zbiorcze `UPDATE` kroków 1 i 2 joba (`subscription-lifecycle.service.ts:43-65`) | `loadDue` → `advance(today)` → `save`; liczniki z `LifecycleChange[]` |
| 9 | krok 3 z własnym CAS (`:79-131`) | ten sam CAS w `SubscriptionRepository.save`; `rolledBillingDate` wołany tylko przez `advance` |
| 10 | `CASE WHEN status = 'trial' …` w `subscription-order.ts:34` | zostaje w SQL (sortowanie i stronicowanie muszą zostać w bazie, `bp:157`); dostaje test zgodności z `Subscription.referenceDate()` na tych samych danych i komentarz, że opiera się na R-01 zagwarantowanym przez agregat i CHECK |
| 11 | `status = 'trial' AND trial_end_date BETWEEN …` (`trial-reminder.service.ts:62-66`) | bez zmian w zapytaniu (to proces R-05, poza agregatem); po CHECK z Fazy 6 warunek na status jest równoważny warunkowi na datę, co opisuje komentarz |
| 12 | brak CHECK (`…SubscriptionsSchema.ts:14`, encja `:70-83`) | migracja z trzema `CHECK` (Faza 6) jako zabezpieczenie na wypadek obejścia agregatu; strażnikiem pozostaje agregat |
| 13 | walidatory formularza (`subscription-form.ts:177-180,237-248`) | bez zmian; komentarz „UX; regułę egzekwuje API (agregat `Subscription`)” |
| 14, 15 | `status === 'trial' && trialEndDate !== null` (`subscription-request.ts:57-60`, `subscription-labels.ts:88-92`) | typ odpowiedzi jako unia rozłączna (`trial` ⇒ `trialEndDate: string`), więc warunek `!== null` znika, bo kompilator wie, że data jest |
| 16 | `cancellable()` na stałe (`subscription-table.ts:97-99`, `.html:114,127,223,236`) | pole `allowedActions` w `SubscriptionResponse` z `Subscription.allowedActions()`; szablon pyta `allowedActions.includes('cancel')`. Zmiana kontraktu jest addytywna |
| 17 | komentarz z regułą (`fe/subscriptions/subscription.types.ts:89-90`) | zastąpiony typem unii (jak 14, 15) |

### Fazy refaktoru

Każda faza kończy się zielonym `npm test` i `npm run test:e2e` w `backend-subtracker/` (fazy frontendu: `npm test`
w `frontend-subtracker/`). Zachowanie zewnętrzne zostaje takie samo aż do Fazy 5, która dodaje pole do odpowiedzi.
Praca na gałęzi `change/subscription-lifecycle-aggregate`, każda faza osobnym commitem.

| faza | zakres | test-first | warunek końca |
|---|---|---|---|
| **0. Siatka bezpieczeństwa** | Testy e2e, które przypinają dzisiejszy kontrakt: statusy, ciała i linie `Denials` dla POST/PUT z naruszeniem R-01, `cancel`/`resume` z każdego statusu, wyścig akcji z jobem. Część już istnieje (`test/subscriptions/subscriptions.e2e-spec.ts:88-115`, `subscription-actions.e2e-spec.ts`, `subscription-lifecycle.e2e-spec.ts`); fazę kończy uzupełnienie braków z listy niżej | **tak** (charakteryzacja: testy muszą być zielone na dzisiejszym kodzie) | każdy przypadek z listy E-xx ma test, wszystkie zielone przed refaktorem |
| **1. Model domeny** | `be/subscriptions/domain/`: `LifecycleState`, błędy, `Subscription` (`lifecycleFrom`, `register`, `rehydrate`, `correct`, `cancel`, `resume`, `advance`, `allowedActions`, `referenceDate`), przeniesienie `rolledBillingDate`; brand `DateOnly` w `shared/` | **tak** (Vitest unit: najpierw czerwone U-xx, potem kod) | U-01…U-20 zielone; moduł `domain/` nie importuje `@nestjs/*` ani `typeorm` |
| **2. Repozytorium** | `SubscriptionRepository` + implementacja TypeORM (`load`, `insert`, `save` z CAS, `loadDue` porcjami) | **tak** (e2e na prawdziwej bazie: R-01…R-05) | CAS-miss daje `LifecycleChangedConcurrently`; cudzy id daje `null` |
| **3. Ścieżki użytkownika** | `create`, `update`, `cancel`, `resume` przez agregat; `toHttpError`; usunięcie `subscriptionFields`, `transition` i walidatorów krzyżowych z DTO | nie (refaktor pod istniejącą siatką z Fazy 0) | testy z Fazy 0 bez zmian zielone; `grep` nie znajduje `TrialEndDateRule`, `COALESCE(trial_end_date` w `be/` |
| **4. Job** | `SubscriptionLifecycleService.advance` na `loadDue` → `advance` → `save`; liczniki z `LifecycleChange[]` | częściowo (nowy test J-05 przed zmianą) | `subscription-lifecycle.e2e-spec.ts` bez zmian zielony; J-05 zielony; przegląd potwierdza koszt N zapisów |
| **5. Kontrakt odczytu i frontend** | `allowedActions` w `SubscriptionResponse`; typ unii w `fe/subscriptions/subscription.types.ts`; `cancellable()` i podwójne warunki usunięte | **tak** (spec komponentu tabeli i `subscription-request.spec.ts` najpierw) | F-01…F-04 zielone; `npm run test:ci` frontendu zielony; ręcznie: tabela w trzech szerokościach (lekcja „Widok listy…”) |
| **6. Zabezpieczenie w bazie i strażnik architektury** | Migracja `migration:create -- SubscriptionLifecycleChecks` (ręczna, bo `migration:generate` nie widzi CHECK bez `@Check` w encji; `@Check` w encji, żeby `synchronize` w DEV dał to samo): `status IN (…)`, `(status = 'trial') = (trial_end_date IS NOT NULL)`, `status <> 'trial' OR next_billing_date >= trial_end_date`. Przed migracją zapytanie kontrolne na kopii danych. Test architektury: poza repozytorium agregatu nikt nie pisze `status`/`trial_end_date`/`next_billing_date` | **tak** (D-01…D-03 najpierw czerwone) | `migration:run` na `subtracker-db`; job CI `backend-e2e` zielony; na produkcji migracja tylko w `deploy.sh` po `pg_dump` (lekcja o migracjach) |

Faza 6 to decyzja właściciela (CHECK w bazie zmienia zasadę „bez strażników w bazie”, ranking destylacji #5,
warunek „albo brak strażnika w bazie jest zapisaną decyzją”). Fazy 1–5 są kompletne i bez niej.

### Przypadki testowe

**Unit, agregat (Faza 1):**

| id | przypadek | oczekiwane |
|---|---|---|
| U-01 | `register` z `trial`, data triala, rozliczenie = koniec triala | legalne; stan `trial` |
| U-02 | `register` z `trial`, rozliczenie > koniec triala | legalne |
| U-03 | `register` z `trial` bez daty triala | `TrialEndDateRequired` |
| U-04 | `register` z `trial`, rozliczenie < koniec triala | `BillingBeforeTrialEnd` |
| U-05 | `register` z `active` / `cancelled_pending` / `cancelled` i datą triala | `TrialEndDateNotAllowed(status)` dla każdego |
| U-06 | `register` z `active` bez daty triala, rozliczenie w przeszłości | legalne (daty w przeszłości dozwolone, `bp:149`) |
| U-07 | `cancel` z `active` | `cancelled_pending`, ta sama data rozliczenia |
| U-08 | `cancel` z `trial` | `cancelled_pending`, `nextBillingDate = trialEndDate`, bez daty triala |
| U-09 | `cancel` z `cancelled_pending` / `cancelled` | `TransitionNotAllowed('cancel', from)` |
| U-10 | `resume` z `cancelled_pending` | `active`, daty bez zmian |
| U-11 | `resume` z `trial` / `active` / `cancelled` | `TransitionNotAllowed('resume', from)` |
| U-12 | `correct` z `cancelled` na `active` (wznowienie przez edycję, `bp:190`) | legalne |
| U-13 | `correct` z `active` na `trial` bez daty triala | `TrialEndDateRequired`, stan bez zmian |
| U-14 | `advance`: trial, koniec triala = wczoraj | `active` + data przesunięta ≥ dziś; `['trial_activated', 'billing_date_rolled']` (jeśli data < dziś) |
| U-15 | `advance`: trial, koniec triala = dziś | bez zmian, `[]` |
| U-16 | `advance`: `cancelled_pending`, rozliczenie = wczoraj | `cancelled`, `['cancellation_completed']` |
| U-17 | `advance`: `active`, rozliczenie rok temu, cykl roczny | data ≥ dziś, `['billing_date_rolled']` |
| U-18 | `advance` dwa razy tego samego dnia | drugi raz `[]` (idempotencja, lekcja o jobach) |
| U-19 | `allowedActions` dla każdego statusu | `trial`/`active` → `['cancel']`, `cancelled_pending` → `['resume']`, `cancelled` → `[]` |
| U-20 | `rehydrate` wiersza `trial` bez daty triala | `TrialEndDateRequired` (naruszenie w danych nie jest naprawiane po cichu) |

**API e2e (Fazy 0, 2–4):**

| id | przypadek | oczekiwane |
|---|---|---|
| E-01 | POST trial bez daty / `active` z datą / rozliczenie przed końcem triala | 400, ten sam `message`, linia `Denials` `validation fields=…`, brak wiersza (rozszerza `subscriptions.e2e-spec.ts:88-115` o sprawdzenie linii) |
| E-02 | PUT z każdym z trzech naruszeń R-01 | 400, wiersz bez zmian |
| E-03 | PUT `cancelled` → `active` | 200 (FR-005 zostaje wolną korektą) |
| E-04 | `cancel` z `trial`, `active`; `resume` z `cancelled_pending` | 200, daty jak w U-07, U-08, U-10 |
| E-05 | `cancel` z `cancelled`; `resume` z `active` | 409 `wrong_status` z `subscription=` i `action=` |
| E-06 | `cancel` cudzej / nieistniejącej | 404, ten sam komunikat (R-14) |
| E-07 | wyścig: wiersz odczytany przez akcję, potem job zmienia status, potem zapis akcji | 409 `wrong_status`, stan z joba nie nadpisany (CAS) |
| R-01…R-05 | repozytorium: `load` zawężone do konta; `save` z CAS trafia / pudłuje; `loadDue` pomija konta zablokowane; porcje kończą się na ostatnim wierszu | jak w opisie repozytorium |
| J-01…J-04 | istniejące testy joba (`subscription-lifecycle.e2e-spec.ts:126-186`) | bez zmian zielone |
| J-05 | job, gdy jeden wiersz zmienia się między `loadDue` a `save` | ten wiersz pominięty bez błędu przebiegu, licznik bez niego, następny przebieg go nadrabia |
| D-01…D-03 | (Faza 6) bezpośredni `INSERT` z trialem bez daty / `active` z datą triala / nieznanym statusem | baza odrzuca (23514) |

**Frontend (Faza 5):**

| id | przypadek | oczekiwane |
|---|---|---|
| F-01 | tabela: wiersz z `allowedActions: ['cancel']` | przycisk „Anuluj subskrypcję”, bez „Przywróć” |
| F-02 | tabela: `allowedActions: []` | żadnej akcji cyklu życia |
| F-03 | `toSubscriptionFormValue` dla `trial` | data triala z odpowiedzi bez sprawdzania `!== null` (typ unii) |
| F-04 | `referenceDate` dla każdego statusu | ta sama data co `Subscription.referenceDate()` dla tych samych danych |

### Nowe nazwy „load-bearing”

Po wdrożeniu planu te nazwy niosą regułę. Zmiana którejkolwiek oznacza zmianę domeny, więc trzeba je dopisać do
`context/domain/glossary.md` (sekcja „Subskrypcje i cykl życia”):

- `Subscription` (agregat, root; `be/subscriptions/domain/subscription.ts`), odrębny od encji zapisu `Subscription`
  w `entities/`. Proponowana nazwa encji po refaktorze to `SubscriptionRecord`, żeby nazwy się nie zderzały
  (zmiana nazwy jako osobna decyzja, zgodnie z zasadą glosariusza).
- `LifecycleState`: unia rozłączna statusu i dat.
- `LifecycleInput`, `Subscription.lifecycleFrom`: jedyna fabryka stanu z wejścia (cały R-01).
- `Subscription.register`, `.rehydrate`, `.correct`, `.cancel`, `.resume`, `.advance`, `.allowedActions`, `.referenceDate`.
- `LifecycleAction` (`cancel | resume`), `LifecycleChange` (`trial_activated | cancellation_completed | billing_date_rolled`).
- Błędy: `SubscriptionDomainError`, `TrialEndDateRequired`, `TrialEndDateNotAllowed`, `BillingBeforeTrialEnd`,
  `TransitionNotAllowed`, `LifecycleChangedConcurrently`.
- `SubscriptionRepository` (`load`, `loadDue`, `insert`, `save` z CAS).
- `toHttpError` (mapowanie błędów domeny na odpowiedzi i odmowy, `subscription-denials.ts`).
- `domain/lifecycle-transitions.ts`: tabela przejść akcji.
- `allowedActions` w `SubscriptionResponse` (kontrakt API, addytywny).
- (Faza 6) nazwy ograniczeń `CHK_subscription_status`, `CHK_subscription_trial_end_date`,
  `CHK_subscription_billing_after_trial` jako stałe przy encji (wzór: `SUBSCRIPTION_CATEGORY_FK`).

### Ryzyka i otwarte punkty

- **Koszt joba:** N zapisów warunkowych zamiast dwóch zbiorczych. Do potwierdzenia w przeglądzie planu (`/10x-plan-review`).
  Alternatywą jest zostawienie zbiorczego SQL w krokach 1–2, ale z warunkami i `SET` generowanymi z tabeli przejść
  agregatu. To słabsze, bo regułę nadal zapisuje SQL.
- **Wznowienie anulowanego triala:** `resume` po `cancel` z `trial` daje `active` z datą rozliczenia równą dawnemu
  końcowi triala. To dzisiejsze zachowanie (`bp:188`), które plan przenosi bez zmian. Czy to zamierzone, nie jest
  zapisane (destylacja, Unknowns: „Przejście `active → trial` …” to pokrewne pytanie). Proponowane pytanie do
  właściciela, Q-07: „Czy przywrócenie anulowanego triala ma wracać do `trial` z jego datą końca, czy do `active`?”.
- **Faza 6** wymaga decyzji właściciela (CHECK w bazie) i zapytania kontrolnego przed migracją na produkcji.

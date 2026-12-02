---
date: 2026-12-02T16:00:00+01:00
researcher: Claude (Opus 5.5) z Jakubem Pietrzykowskim
git_commit: 4cd6fe8
branch: chore/architect-artifacts
repository: 10xProject (SubTracker)
topic: "Które problemy z długu przepływu budżetu warto naprawić, w jakim kształcie i kolejności"
tags: [research, refactor-opportunities, m4l4, subscriptions, budget, contract, cost-totals-store, verified]
status: complete
last_updated: 2026-12-02
last_updated_by: Claude (Opus 5.5)
last_updated_note: "Twierdzenia, na których stoi ranking, zweryfikowane ast-grepem 0.51.3 (prompt m4l4-3) na commicie 0c894fc; ranking i werdykty intencjonalności bez zmian."
verified_at_commit: 0c894fc
---

# Research: refactor opportunities z długu przepływu budżetu

**Wejście**: `context/archive/2026-12-02-subscription-budget-flow-analysis/research.md` (TD-1…TD-7, TG-1…TG-5), mapa
`context/map/repo-map.md`, `context/domain/02-invariant-aggregate-refactor.md`. Ustalenia wejścia traktowane jako
dowody, nie wyprowadzane od nowa. Ścieżki: `BE/` = `backend-subtracker/src/`, `FE/` = `frontend-subtracker/src/app/`,
`A/` = `context/archive/`. Tagi: **[E]** dowód, **[I]** wniosek, **[U]** niewiadoma.

## Research Question

Które z problemów zapisanych w analizie przepływu „zapis subskrypcji → sumy i alerty → odświeżenie sum” warto
naprawić, w jakim docelowym kształcie i w jakiej kolejności. Etap eksploracji: żadnego refaktoru, żadnej decyzji.

## Lista problemów i klasyfikacja (do audytu)

| Problem w raporcie wejściowym | Klasyfikacja | Uzasadnienie |
|---|---|---|
| TD-1 etykiety alertów w kopiach BE (mail) i FE | **KANDYDAT K1** | naprawa zmienia strukturę (źródło tekstów albo strażnik zgodności) |
| TD-2 typy kontraktu BE/FE kopiowane ręcznie | **KANDYDAT K2** | j.w. — źródło typów albo strażnik kontraktu |
| TD-3 algorytm kwoty miesięcznej i `toGrosze` w dwóch kopiach | **KANDYDAT K3** | j.w. |
| TD-4 unieważnianie sum jako konwencja, `clear()` w modułach przekrojowych | **KANDYDAT K4** | przeniesienie odpowiedzialności między warstwami FE |
| TD-6 dwie drogi zmiany statusu (PUT vs akcje) | **KANDYDAT K5** | dotyczy modelu domeny — patrz werdykt niżej |
| TD-7 kolejność kategorii jako niejawny kontrakt | **KANDYDAT K6** | nazwanie kontraktu w kodzie |
| TD-5 sumy nieaktualne poza bieżącą kartą | nie-kandydat | decyzja produktowa (odświeżanie przy powrocie do karty), nie struktura |
| TG-1 brak e2e: sumy w powłoce po zapisie | nie-kandydat → **prerekwizyt K4** | test charakteryzujący |
| TG-2 dodanie subskrypcji bez testu strony | nie-kandydat → **prerekwizyt K4** | j.w. |
| TG-3 `onMissing` i resume 404 bez testu | nie-kandydat → **prerekwizyt K4** | j.w. |
| TG-4 `/dashboard` bez testu błędu i retry | nie-kandydat → wejście do kosztu K4 | `retry()` woła `load()` |
| TG-5 gałęzie wyścigu w `update`/`transition` | nie-kandydat → **prerekwizyt K5** (faza 0 planu 02) | |

## Kandydaci: obecny kształt, intencjonalność, wykonalność

### K1 — polskie etykiety alertów w dwóch aplikacjach (TD-1)

**Obecny kształt.** BE `subscriptions/alert-summary.ts:100-102` komentarz „kept in step by hand; the unit test pins
this copy only” **[E]**; `:103-108` `BUDGET_ALERT_LABELS` (klucze enum BE), `:110-115` `DUPLICATE_WARNING_LABELS`
**[E]**. FE `subscriptions/subscription-labels.ts:215-221` `BUDGET_ALERT_LABELS: Record<Exclude<BudgetAlert,'none'>,
string>`, `:177-186` `duplicateWarningNote` z etykietą wpisaną w szablon **[E]**. Dashboard nie jest trzecią kopią
słów: woła `budgetAlertNote()` (`FE/pages/dashboard/dashboard.ts:11,56`), teksty ma tylko w komentarzach **[E]** —
w kodzie są **2 kopie** (raport wejściowy: „trzy”, trzecie miejsce to testy przypinające napisy osobno). Obie mapy
mają `Record<>`, więc kompletność kluczy sprawdza kompilator każdej aplikacji osobno; zgodności słów między
aplikacjami nie sprawdza nic **[I]**. Podobna para już się rozjechała: BE `trial-reminder.ts:41-44` ('mies.'/'rok')
vs FE `BILLING_CYCLE_SHORT` `subscription-labels.ts:64-67` ('/ mies.'/'/ rok') **[E]**.

**Intencjonalność: świadome (pewność wysoka).** `A/2026-12-01-periodic-alert-summary-email/plan.md:61` („What We're
NOT Doing”): „Wspólny moduł tekstów front/back — teksty stanów w mailu są w backendzie, zgodne słowo w słowo z frontem
i pilnowane testem.” Przegląd F7 (`reviews/impl-review.md:95-103`) stwierdził, że test pilnuje tylko kopii BE;
rozstrzygnięcie: wpis w `context/foundation/backend-patterns.md:238` („kopia … trzymana w zgodzie ręcznie”) **[E]**.
Decyzja nośna: nie ma wspólnego modułu. Słabe ogniwo: plan zakładał „pilnowane testem”, a takiego testu nie ma.

**Wykonalność.** Wzorzec czytania źródła drugiej aplikacji w teście już istnieje: `frontend-subtracker/e2e/support/
accounts.ts:20-29` czyta `auth.constants.ts` z BE przez `readFileSync` i regex, bez importu **[E]**. Każdy job CI
robi checkout całego repo, więc spec w BE może czytać plik FE; nic nie trafia do bundli ani paczek deployu **[I]**.
Ścieżka: eksport map z `alert-summary.ts` → spec zgodności w BE (job `backend`) → komentarz „pinned by …”.
Koszt **S** (1 spec, 1 eksport), ryzyko **niskie** (bez zmian w runtime; regex zależny od formatu, który stabilizuje
prettier). Testy charakteryzujące: nie są potrzebne — sam spec zgodności musi być zielony na dzisiejszym kodzie.

**Docelowy kształt.** Dwie kopie zostają (decyzja S-21), ale ich zgodność przypina test kontraktowy w CI.

### K2 — typy kontraktu BE/FE kopiowane ręcznie (TD-2)

**Obecny kształt.** BE `subscriptions/subscription.types.ts`: enumy `SubscriptionStatus :5`, `BillingCycle :12`,
`PaymentMethod :18`, `SubscriptionSort :29`, stałe `:40-49`, `CostTotalsResponse :96`; `BudgetAlert` w
`budget-alert.ts:5-12`; progi w `duplicate-warning.ts:4-6` **[E]**. FE `subscriptions/subscription.types.ts`: unie
stringów (`:4,6,9,13,21`), te same stałe `:41-47`, interfejsy pod innymi nazwami; `budget/budget.types.ts:7-15`
**[E]**. Brak kroku porównującego: tsconfig FE bez `paths` do BE, brak OpenAPI/swaggera, `ci.yml` bez kontroli
kontraktu **[E]**. Importujący: 39 plików FE importuje `subscription.types`, 40 razem z `budget.types` (raport
wejściowy: 46) **[E]**. `Record<Union,…>` na typach kontraktu w FE w 10 miejscach, w BE w 5 (raport: 3) — chroni tylko względem własnej unii; nowa
wartość w BE bez zmiany unii FE przejdzie kompilację **[I]**.

**Intencjonalność: brak monorepo — świadome (wysoka); ręczna kopia typów — skutek uboczny, nigdy osobno
rozważony (średnia pewność, że przypadkowy).** `context/foundation/tech-stack.md:29` („in one repo without monorepo
tooling”), CLAUDE.md „No root package.json. Two independent apps” **[E]**. Kopia była planowana jako „lustrzana”:
`A/2026-11-15-dashboard-cost-totals/plan.md:179` **[E]**. Brak dokumentu, który rozważa wspólny pakiet albo generację
typów (grep po `context/archive`, `context/foundation`, CLAUDE.md) **[E]**.

**Wykonalność.** Opcje:
- (a) **spec zgodności wartości** — BE czyta unie i stałe FE, porównuje z `Object.values(BudgetAlert)`,
  `DuplicateWarning`, `SubscriptionStatus` i stałymi progów; uproszczona zgodność kluczy `CostTotalsResponse`
  (nazwy pól FE vs klucze wyniku `costTotals([], …)`). Koszt **S–M**, ryzyko **niskie**. Pokrywa wartości, nie pełny
  kształt typów.
- (b) **typy z OpenAPI** (`@nestjs/swagger` + generator w FE) — brak `@nestjs/swagger` w zależnościach, odpowiedzi to
  interfejsy (swagger potrzebuje klas), deploy FE nie widzi BE, więc trzeba commitować wygenerowany plik i sprawdzać
  świeżość w CI. Koszt **L**, ryzyko **średnie**.
- (c) **wspólny pakiet** — `tsconfig.build.json` BE ma `rootDir: ./src`, `prepare-mydevil.mjs` kopiuje tylko `dist/`
  i manifesty, serwer robi `npm ci --omit=dev` (zależność `file:../shared` nie istniałaby na FreeBSD), a filtry
  `paths` w `deploy-backend.yml:6-8` / `deploy-frontend.yml:6-8` nie wdrożyłyby zmiany w katalogu głównym **[E]**.
  Narusza też decyzję z `tech-stack.md:29`. **Odrzucone.**

**Docelowy kształt.** Kontrakt wartości przypięty testem w CI (a); generacja typów (b) dopiero, gdy współzmiana
`subscription.types` BE i FE (7 z 7 change'y) nadal boli po (a).

### K3 — kwota miesięczna i grosze w dwóch kopiach (TD-3)

**Obecny kształt.** BE `cost-totals.ts:30-34` `monthlyGrosze` z komentarzem „the same rule as the frontend's
monthlyAmount”, FE `subscription-amounts.ts:7-14` **[E]**. FE używa `monthlyAmount` wyłącznie do kwoty w wierszu
tabeli (`subscription-table.html:81,212`); sumy liczy zawsze BE — rozjazd dałby wiersz niezgodny z sumą kategorii,
nie błędną sumę **[I]**. `toGrosze` celowo różny: FE `shared/grosze.ts:6-9` zwraca `null` (tekst z formularza), BE
`shared/money/grosze.ts:6-14` rzuca (zły format z bazy = błąd programu) **[E]**. `alarmUsageHundredths`
(`FE/subscriptions/budget-alert.ts:68-76`) liczy tylko procent do tekstu; stan ustala BE **[E]**.

**Intencjonalność: świadome (wysoka).** `A/2026-11-15-dashboard-cost-totals/plan.md:35`: „Backend powtarza ten wzór i
tę samą wyrocznię, inaczej dopisek na liście i suma się rozjadą”; `context/foundation/test-plan.md:57` (ryzyko #4)
wymaga wyroczni liczonej ręcznie, a „skopiowany wzór z kodu produkcyjnego” nazywa antywzorcem **[E]**. Rzucanie w BE:
`plan.md:76` **[E]**. `null` w FE: uzasadnienie niezapisane **[U]**.

**Wykonalność.** Wspólna tabela wektorów (kwota, cykl, oczekiwana wartość) jako fixture JSON czytany przez spec BE i
spec FE. Koszt **S**, ryzyko **niskie**. Ujednolicanie `toGrosze` — odrzucone (różnica kontraktów jest celowa).

**Docelowy kształt.** Dwie implementacje, jeden zestaw wektorów testowych; zgodnie z test-plan §2.

### K4 — unieważnianie sum jako konwencja (TD-4)

**Obecny kształt.** `CostTotalsStore` (`FE/subscriptions/cost-totals.store.ts:17-56`) nie odświeża się sam **[E]**.
`refresh()`: `pages/subscriptions/subscriptions.ts:414` (retry odczytu — to nie zapis), `:428` onSaved, `:437`
onMissing, `:467` usunięcie, `:540` cancel/resume; `pages/budget/budget.ts:487,518,557` — 7 z 8 po zapisie **[E]**.
Wszystkie zapisy subskrypcji i kategorii przechodzą przez jeden serwis HTTP (`FE/subscriptions/subscriptions.service.ts:45-89`),
budżet przez `FE/budget/budget.service.ts` — naturalny punkt zbiegu, dziś nieużywany **[I]**. `clear()`:
`auth/session-expired.interceptor.ts:25` (warstwa auth importuje store domeny), `layout/app-shell/app-shell.ts:61`,
`pages/account/account.ts:133`, `delete-account-dialog.ts:125` **[E]**. Częściowy sygnał końca sesji już jest:
`AuthService.user` zerowany w `logout()` (`auth/auth.service.ts:51`) i `deleteAccount()` (`:59`), ale nie w
interceptorze 401 **[E]**.

**Intencjonalność: wzorzec świadomy, mechanizm dopisywania przypadkowy (średnio-wysoka).** Store i „odświeżenie
tam, gdzie strona przeładowuje listę”: `A/2026-11-15-dashboard-cost-totals/plan.md:55,185-194,222-228`; „Cache nie
jest potrzebny” `:291`; `clear()` przy wylogowaniu: `:60`, ryzyko #1 „nie mignie suma poprzedniego użytkownika” **[E]**.
Dwa brakujące wywołania znalazły dopiero przeglądy: F1 (`clear()` w interceptorze 401) i F2 (`refresh()` przy retry),
`A/2026-11-15-dashboard-cost-totals/reviews/impl-review.md:45-57` **[E]**. To dowód, że konwencja przecieka.

**Wykonalność.** Ścieżka: (1) testy charakteryzujące TG-2, TG-3, TG-1 (Playwright: kwota w powłoce po dodaniu i
anulowaniu, bez `goto`); (2) serwisy zapisu emitują zdarzenie „zapisano” tylko po sukcesie, store sam się odświeża;
(3) usuwanie 7 wywołań `refresh()` po jednym, każde osobnym commitem; (4) sygnał „sesja zakończona” w `AuthService`
(także z interceptora), store go subskrybuje, cztery pliki przestają znać `CostTotalsStore`. Pułapki: `onMissing`
(404) też odświeża — zachować świadomie; kolejność `clear()` przed nawigacją przy wylogowaniu decyduje, czy następne
konto zobaczy sumy poprzedniego **[I]**. SSR nie dotyczy (strony `RenderMode.Client`) **[E]**. Istniejące osłony:
`cost-totals.store.spec.ts:55-106`, `subscriptions.spec.ts:176…535`, `budget.spec.ts:307…935` **[E]**. Koszt **M**
(3 testy charakteryzujące, ~12 miejsc w ~8 plikach), ryzyko **średnie**. CI: `frontend` (`test:ci`) i `browser-e2e`.

**Docelowy kształt.** Unieważnianie w warstwie danych (serwisy zapisu + store), czyszczenie pod jednym sygnałem
końca sesji; strony i auth nie znają `CostTotalsStore`.

### K5 — dwie drogi zmiany statusu (TD-6)

**Obecny kształt.** POST i PUT na jednym `CreateSubscriptionDto` (`subscriptions.controller.ts:61-78`), `update()`
bez warunku na status (`subscriptions.service.ts:251-275`), akcje z warunkowym `UPDATE … status IN`
(`:302-337`) **[E]**. Diagnoza w `context/domain/02-invariant-aggregate-refactor.md:89-130` (reguła w 6 formach,
lista przejść w BE i osobno w FE `subscription-table.ts:97-99`, brak CHECK w bazie) **[E, przejęte]**.

**Intencjonalność: świadome (wysoka).** `A/2026-11-15-subscription-lifecycle/plan.md:5` („Edycja subskrypcji zostaje
pełną ręczną korektą … FR-005”), `:43` („Nie ograniczamy edycji”), CLAUDE.md („PUT /subscriptions/:id stays a free
manual correction”) **[E]**.

**Werdykt: przeprojektowanie pojęć biznesowych, nie struktury kodu — zatrzymane.** Czy „korekta ręczna” istnieje
jako osobne pojęcie i czy `cancelled → active` ma być akcją, rozstrzyga produkt (FR-005, Q-07 z dokumentu 02). Plan
agregatu jest już w dokumencie 02 (7 faz, koszt **L**, ryzyko **średnie**, faza 6 z migracją wymaga decyzji
właściciela). Poza rankingiem tej zmiany.

### K6 — kolejność kategorii jako niejawny kontrakt (TD-7)

**Obecny kształt.** Jedno miejsce sortowania: `BE/subscriptions/cost-totals.ts:111-116` (monthly malejąco,
`localeCompare(…,'pl')`, potem `id`) **[E]**, w pamięci Node, nie w SQL — ryzyko `C.UTF-8` nie dotyczy **[I]**.
Kontrakt tylko w komentarzach: BE `subscription.types.ts:102`, FE `subscription.types.ts:155-156` **[E]**. Mail
(`alert-summary.ts:71-72`) i admin (`admin-users.service.ts:154`) polegają na kolejności; FE nie sortuje ponownie
**[E]**. Testy przypinają porządek: BE `cost-totals.spec.ts:196,220` (raport wejściowy: 308,332) **[E]**.

**Intencjonalność: świadome (wysoka).** `A/2026-11-15-dashboard-cost-totals/plan.md:20,36,87,92` (kontrakt, sortowanie
w JS celowo niezależne od kolacji bazy, remis po `id` dla determinizmu, przypadek „Łączność” przed „Zdrowie”) **[E]**.

**Wykonalność.** Eksport nazwanego komparatora (`compareCategoryTotals`) pod istniejącymi testami, odwołanie w typie.
Koszt **S** (1–2 pliki, ~15 linii), ryzyko **niskie**. Dług tani — CI już go pilnuje.

## Refactor opportunities (ranked)

### 1. Strażnik kontraktu BE↔FE w CI (K1 + K2a + K3) — „guard, nie przebudowa”

- **Obecny → docelowy:** trzy pary ręcznych kopii (etykiety alertów, wartości enumów i stałych kontraktu, reguła kwoty
  miesięcznej) bez żadnego testu łączącego → te same kopie przypięte specami zgodności w jobie `backend`, które czytają
  źródła FE przez `readFileSync` (wzorzec z `frontend-subtracker/e2e/support/accounts.ts:20-29`), plus wspólny fixture
  wektorów kwot czytany przez spec BE i FE.
- **Dlaczego pierwsze miejsce:** to jedyny dług z raportu wejściowego, który dziś **przechodzi przez wszystkie bramki**
  (TD-1, TD-3 „prawdziwy dług”; TD-2 częściowo), a koszt jest najniższy (**S–M**, bez zmian w runtime). Szanuje trzy
  świadome decyzje (brak monorepo, ręczna kopia tekstów w mailu S-21, dwie implementacje kwoty z ręczną wyrocznią) —
  domyka tylko lukę, którą plan S-21 sam zakładał („pilnowane testem”).
- **Blast radius:** nowe pliki testów w BE (`src/subscriptions/*.spec.ts` albo `test/support/`), eksport map z
  `alert-summary.ts`, fixture JSON; zero zmian w paczkach deployu i bundlach.
- **Ścieżka:** (1) helper testowy czytający źródło FE; (2) spec etykiet (K1); (3) spec wartości enumów i stałych (K2a);
  (4) fixture wektorów kwot w obu specach (K3); (5) komentarze „kept in step by hand” → „pinned by <spec>”. Każdy krok
  osobnym commitem, zielony na dzisiejszym kodzie; celowe zepsucie jednej kopii musi go zaczerwienić.
- **Pierwszy krok-prerekwizyt:** wyeksportować `BUDGET_ALERT_LABELS` i `DUPLICATE_WARNING_LABELS` z
  `BE/subscriptions/alert-summary.ts` (dziś `const` modułu).

### 2. Unieważnianie sum w warstwie danych (K4)

- **Obecny → docelowy:** 7 ręcznych `refresh()` po zapisie na dwóch stronach i 4 `clear()` w auth/layout/account →
  serwisy zapisu emitują „zapisano” po sukcesie, store odświeża się sam; jeden sygnał końca sesji czyści store.
- **Dlaczego drugie:** to prawdziwy refaktor struktury z udokumentowanym przeciekiem konwencji (F1, F2 znalazły
  dopiero przeglądy), ale kosztuje więcej (**M**, ryzyko **średnie**) i wymaga najpierw trzech testów
  charakteryzujących (TG-1, TG-2, TG-3).
- **Blast radius:** ~8 plików FE (2 serwisy, store, `AuthService`, interceptor, app-shell, account, dialog, 2 strony),
  ~60–100 linii, aktualizacja specs, które dziś sprawdzają wywołanie `refresh`.
- **Ścieżka:** testy charakteryzujące → zdarzenie w serwisach (store słucha, strony nadal wołają `refresh` — podwójne
  odświeżenie znoszone przez anulowanie starszego żądania, `cost-totals.store.ts:44`) → usuwanie wywołań po jednym →
  sygnał końca sesji → usunięcie `clear()` z czterech plików.
- **Pierwszy krok-prerekwizyt:** test strony dla dodania subskrypcji (TG-2) w `pages/subscriptions/subscriptions.spec.ts`.

### 3. Nazwany komparator kolejności kategorii (K6) — szybki zysk

- **Obecny → docelowy:** kontrakt kolejności w dwóch komentarzach → eksportowana funkcja `compareCategoryTotals`, do
  której odwołują się typy po obu stronach.
- **Dlaczego trzecie:** tani (**S**, ryzyko **niskie**), ale dług jest już pilnowany przez `cost-totals.spec.ts:196,220`;
  zysk to czytelność, nie bezpieczeństwo.
- **Pierwszy krok:** ekstrakcja komparatora z `cost-totals.ts:111-116` pod istniejącymi testami.

### Rozważone i odrzucone

- **K2c wspólny pakiet typów** — narusza `tech-stack.md:29` i tripwire CLAUDE.md; nie przeżyje deployu
  (`rootDir`, `prepare-mydevil.mjs`, `npm ci --omit=dev` na FreeBSD, filtry `paths` workflowów deploy).
- **K2b generacja typów z OpenAPI** — koszt **L**; odłożone, dopóki strażnik z pozycji 1 nie pokaże, że to za mało.
- **Ujednolicenie `toGrosze`** — różne kontrakty błędu są celowe (formularz vs dane z bazy).
- **Etykiety alertów w odpowiedzi API** — zmiana kontraktu i 6–8 plików dla problemu, który pozycja 1 zamyka testem.
- **K5 dwie drogi zmiany statusu** — przeprojektowanie pojęć biznesowych (FR-005, Q-07); osobny plan w
  `context/domain/02-invariant-aggregate-refactor.md`.

## Weryfikacja twierdzeń (ast-grep)

Prompt `.claude/prompts/m4l4-3-ranking-ast-grep-verification.md`, 2026-12-02, ast-grep 0.51.3
(`npx -p @ast-grep/cli@0.51.3 ast-grep`), commit 0c894fc, bez `*.spec.ts`. Każde zero sprawdzone grepem.

| Twierdzenie | Werdykt | Dowód (plik:linia) | Metoda |
|---|---|---|---|
| K4: 8 ręcznych `refresh()`, 7 z nich po zapisie | **potwierdzone** | `subscriptions.ts:414` (retry odczytu, `:410-415`), `:428,437,467,540`; `budget.ts:487,518,557` | `$S.totals.refresh()` + kontekst |
| K4: 4 `clear()` w auth, layout, account, dialogu | **potwierdzone** | `session-expired.interceptor.ts:25`, `app-shell.ts:61`, `account.ts:133`, `delete-account-dialog.ts:125` | `$S.totals.clear()`, `totals.clear()` |
| K4: `CostTotalsStore` zna 8 plików produkcyjnych | **potwierdzone** | lista w research L3, sekcja Weryfikacja | `inject(CostTotalsStore)` |
| K4: `AuthService` zeruje użytkownika w `logout` i `deleteAccount`, interceptor nie | **potwierdzone** | `auth.service.ts:51,59`; w `auth/` 2 trafienia, w interceptorze 0 | `$S.user.set(null)` |
| K1: mapy etykiet BE nie są eksportowane (prerekwizyt kroku 1) | **potwierdzone** | `alert-summary.ts` eksportuje tylko `:24` `ALERT_SUMMARY_RETRY_DAYS` i `:202` `ALERT_SUMMARY_ALL_FAILED`; `BUDGET_ALERT_LABELS :103` i `DUPLICATE_WARNING_LABELS :111` są `const` modułu | `export const $N = $V` |
| K2: `Record<Union,…>` na typach kontraktu — FE 10 | **potwierdzone** | `budget-alert.ts:13`; `subscription-labels.ts:26,34,52,58,64,69,79,215`; `subscription-list-query.ts:24` (`SEVERITY :21` jest na typie tylko FE, poza liczbą) | `Record<$U, $V>` dał 0 (wzorzec typu bez kontekstu); grep: 11 trafień; `const $N: Record<$U, $V> = $X`: 17 w FE, z czego 10 na typach kontraktu |
| K2: to samo w BE — 3 | **doprecyzowane: 5** (raport: 3) | `subscription-order.ts:9`, `subscription-lifecycle.ts:29`, `trial-reminder.ts:41`, oraz `alert-summary.ts:103,111` (klucze z typów BE) | `const $N: Record<$U, $V> = $X` (8 w BE, 5 w `subscriptions/`) + grep |
| K2: 39 plików FE importuje `subscription.types` (raport wejściowy: 46) | **potwierdzone po korekcie** | 39 plików | `import $$$I from '$P'` z filtrem ścieżki |
| K3: reguła kwoty miesięcznej w 2 kopiach | **potwierdzone** | `cost-totals.ts:33`, `subscription-amounts.ts:12` | `Math.round($X / 12)` |
| K6: jedno sortowanie sum po polskiej nazwie | **doprecyzowane** | `localeCompare(…, 'pl')` w 3 miejscach: `cost-totals.ts:114` (kolejność sum), `categories.service.ts:74` (lista kategorii), `trial-reminder.ts:79` (mail o trialu) — dla kontraktu sum jedno miejsce | `$A.localeCompare($B, 'pl')` |
| K6: testy kolejności | **potwierdzone po korekcie** | `cost-totals.spec.ts:196,220` (raport wejściowy: 308,332) | grep `it(` |
| Odrzucenie K2c / dokument 03: 70 plików produkcyjnych BE zna TypeORM | **potwierdzone** | 63 pliki z `typeorm`, 20 z `@nestjs/typeorm`, suma bez powtórzeń 70 | `import $$$I from 'typeorm'` / `'@nestjs/typeorm'` + grep |

Żaden wynik nie podważa pozycji kandydatów w rankingu. Doprecyzowanie K2 (5 map w BE zamiast 3) zwiększa
zasięg specu zgodności z pozycji 1 o dwie mapy etykiet maila — do decyzji na etapie planowania.

## Open Questions

- Czy pozycja 1 ma też przypiąć `BILLING_CYCLE_SHORT` vs `trial-reminder.ts:41-44` (słowa już się różnią) — czy to
  zamierzona różnica w mailu?
- Q-07 z dokumentu 02 i przyszłość PUT jako wolnej korekty — decyzja produktowa przed jakąkolwiek pracą nad K5.

---
artifact: domain-glossary
created: 2026-12-01
source: context/domain/domain-distillation.md
---

# Glossary: SubTracker

Use these words in code, tests, commits and conversations. When a name in the code differs from the term, the term
wins in new code; renaming old code is a separate decision.

## Subskrypcje i cykl życia

| term | means | name in code | don't call it |
|---|---|---|---|
| subskrypcja | jedna płatność cykliczna użytkownika z kwotą, cyklem, formą płatności, statusem i datami | `Subscription` (`subscription`) | „płatność” (gdy chodzi o rekord), „zobowiązanie” w kodzie |
| status subskrypcji | etap cyklu życia: trial, aktywna, w trakcie anulowania, anulowana | `SubscriptionStatus` (`trial`, `active`, `cancelled_pending`, `cancelled`) | `status` bez przedrostka tam, gdzie obok jest status maila albo konta |
| trial (okres próbny) | darmowy okres przed pierwszą płatnością, kończy się datą końca triala | `TRIAL`, `trialEndDate` | „okres testowy” |
| aktywna | status `active`: płatna, w trakcie | `SubscriptionStatus.ACTIVE` | „aktywna” w znaczeniu „wliczana do sum” — to *wliczana subskrypcja* |
| anulowanie | akcja użytkownika: subskrypcja przechodzi w „w trakcie anulowania” do końca opłaconego okresu | `cancel`, `cancelled_pending` | `CANCELLED_STATUS` (to nie jest stan „Anulowana”) |
| anulowana | stan końcowy po dacie rozliczenia | `cancelled` | „usunięta” |
| przywrócenie | cofnięcie anulowania przed końcem okresu | `resume` | „wznowienie anulowanej” (to tylko przez edycję) |
| usunięcie subskrypcji | twarde skasowanie błędnie dodanego rekordu, odrębne od anulowania | `remove` | „anulowanie” |
| edycja | ręczna korekta pól, także dowolnego statusu i dat | `update` (`PUT /subscriptions/:id`) | „przejście statusu” |
| cykl rozliczeniowy | miesięczny albo roczny | `BillingCycle` (`monthly`, `yearly`) | „okres” |
| data następnego rozliczenia | dzień kolejnej płatności | `nextBillingDate` | „data płatności” w nowych nazwach |
| przesunięcie daty rozliczenia | job przenosi przeszłą datę aktywnej subskrypcji o pełne cykle | `rolledBillingDate` | „aktualizacja daty” |
| forma płatności | karta kredytowa, karta debetowa, BLIK, przelew/zlecenie stałe, portfel, inne | `PaymentMethod` | „metoda płatności” (dopuszczalne w UI) |
| kwota | kwota za jeden cykl w PLN, do dwóch miejsc | `amount` (grosze w obliczeniach) | „cena miesięczna” (to suma miesięczna) |
| przypomnienie o końcu triala | mail na 7 dni przed końcem triala, raz na datę końca | `TRIAL_REMINDER`, `trialReminderSentFor` | „powiadomienie okresowe” |

## Koszty i budżet

| term | means | name in code | don't call it |
|---|---|---|---|
| wliczana subskrypcja | subskrypcja liczona do sum, duplikatów i limitów: trial, aktywna, w trakcie anulowania | `COUNTED_STATUSES` | „aktywna” |
| suma miesięczna | suma kwot miesięcznych zaokrąglonych per subskrypcja | `monthly`, `monthlyGrosze` | „suma roczna / 12” |
| suma roczna | realny wydatek w roku | `yearly`, `yearlyGrosze` | — |
| limit całościowy | miesięczny limit na wszystkie wliczane subskrypcje | `monthlyLimit` w `budget_settings`, `overall` w prognozie | „kwotowy limit miesięczny” w nowych tekstach |
| limit kategorii | miesięczny limit jednej kategorii | `monthlyLimit` w `category_setting` | — |
| alert budżetowy | stan limitu liczony przy odczycie: brak, zbliżasz się, próg alarmowy, wykorzystano, przekroczono | `BudgetAlert` (`none`, `near`, `alarm`, `reached`, `exceeded`) | `AlertLevel` (to kolor ikony), „alarm” (to operator) |
| próg ostrzeżenia | procent limitu, od którego alert jest pomarańczowy | `budgetWarningPercent` | „próg” bez dopowiedzenia |
| próg alarmowy | procent limitu, powyżej którego alert jest czerwony | `budgetAlarmPercent` | „próg” bez dopowiedzenia |
| prognoza | stan limitów po zapisie subskrypcji, pokazany przed zapisem | `budgetForecast`, `forecast` | „symulacja” |

## Kategorie i duplikaty

| term | means | name in code | don't call it |
|---|---|---|---|
| kategoria predefiniowana | kategoria wspólna dla wszystkich kont, nie do zmiany | `category` z `userId = null`, `isDefault` | „domyślna” w nowych nazwach (koliduje z domyślnym progiem) |
| własna kategoria | kategoria dodana przez użytkownika; można zmienić nazwę albo usunąć pustą | `category` z `userId` | — |
| próg ilościowy (duplikatów) | liczba wliczanych subskrypcji w kategorii, od której pojawia się ostrzeżenie | `duplicateThreshold`, `defaultDuplicateThreshold` | „próg” bez dopowiedzenia, „limit” |
| ostrzeżenie o duplikatach | stan kategorii: osiągnięto próg albo przekroczono próg | `DuplicateWarning` (`none`, `reached`, `exceeded`) | „alert budżetowy” |

## Konto i dostęp

| term | means | name in code | don't call it |
|---|---|---|---|
| konto | konto jednej osoby z adresem e-mail i danymi subskrypcji | `User` (`user`) | „owner” w nowych nazwach |
| konto zablokowane | konto, które administrator wyłączył: bez logowania, sesji i linków | `isActive = false`, `account_blocked` | „konto nieaktywne” (to osobne pojęcie: brak logowania 12 miesięcy) |
| hasło zablokowane | logowanie hasłem wyłączone po 3 błędach w ciągu 15 minut; link i sesje działają, użycie linku zdejmuje blokadę | `passwordLocked`, `password_locked` | „konto zablokowane” (to blokada administratora) |
| hasło konta | opcjonalny drugi sposób logowania; link działa zawsze | `passwordHash`, `signInMethod = 'password'` | „PIN” |
| oczekujące hasło | hasło z rejestracji, które zacznie działać po użyciu linku | `pendingPasswordHash` | „hasło tymczasowe” |
| lista zakazanych haseł | popularne hasła, których nie można ustawić | `banned_password`, `isBannedPassword` | „czarna lista” |
| administrator / superadministrator | role zarządzające kontami według rangi | `RoleCode.ADMIN`, `RoleCode.SUPER_ADMIN`, `AdminRank` | — |
| usunięcie konta | natychmiastowe skasowanie konta i jego danych, archiwum maili anonimizowane | `AccountDeletionService.delete` | „blokada” |

## Operator

| term | means | name in code | don't call it |
|---|---|---|---|
| alarm (operatora) | mail do operatora o awarii API, zadania albo wysyłki | `notifyOperator`, alerty operatora | „alert” (to użytkownik), stan `alarm` alertu budżetowego |

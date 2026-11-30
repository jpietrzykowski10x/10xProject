---
change_id: observability-audit-fixes
title: Poprawki z powtórnego audytu obserwowalności (sekcja 6, punkty 1–7)
status: archived
created: 2026-11-27
updated: 2026-11-30
archived_at: 2026-11-30T21:57:07Z
---

## Notes

poprawki z sekcji 6 (punkty 1–7) raportu context/audits/observability/2026-11-25_sign-in-subscriptions-jobs-account-admin.md: X1 alarm z licznika 5xx/odmów, J-N1/J-N2 potwierdzenie alarmu jobów, X2/J-N3/J-N7/J-N8 watchdog, P-N2/X4/P-N3/P13 diagnoza, L-N2/L-N3/L-N9 wylogowany jako sygnał, S-N1/S-N5/S-N6/A-N2/A-N7/L-N11 domenowe odmowy, X5 opróżnianie deduplikacji. Punkt 8 do backlogu.

Odstępstwa od planu po fazie 5 (prośba użytkownika 2026-11-30: nic nie może zalewać serwera, bazy ani skrzynki; każde częste powtarzanie zgłaszać z uzasadnieniem):
- c52b1b1: nieprzyjęte podsumowanie porażek maili ponawiane po 15 min, potem dwa razy dłużej, najwyżej co 6 h (zamiast co minutę z poprawki F7);
- 3d29693: mail watchdoga „nie może zapisać stanu” tylko o 0, 6, 12 i 18 (najwyżej 4 na dobę zamiast co godzinę);
- 52088a4: alarmy ze ścieżki żądania z rosnącą ciszą klucza i oknem budżetu (15 min → 6 h), seria trwająca idzie do maila zbiorczego „serie trwają”;
- gałąź change/observability-audit-fixes-followup: poprawki z przeglądu faz 6–7 (reviews/impl-review-phases-6-7.md), m.in. dobowy limit maili monitora i rosnąca przerwa alarmów o porażce maila.

---
change_id: subscription-budget-flow-analysis
title: Analiza przepływu zapis subskrypcji → sumy kosztów → alerty budżetu
status: archived
created: 2026-12-02
updated: 2026-12-02
archived_at: 2026-12-02T19:07:13Z
---

## Notes

Deep Focus (M4L3) na jednym przepływie ze strefy ryzyka nr 2 mapy (context/map/repo-map.md): zapis subskrypcji (POST/PUT /subscriptions) → sumy kosztów i alerty budżetu (GET /subscriptions/totals, cost-totals.ts, budget-alert.ts) → odświeżenie sum na froncie (cost-totals.store.ts). Start od subscriptions.module.ts i subscriptions.service.ts; mapa wskazała ten obszar, bo trzy możliwości rdzenia (lista, budżet, kategorie) zmieniają się razem w jednym module (Ce 17, zasięg 86 plików, współzmiana 0,76–0,78). Unknowns z mapy: zgodność typów BE/FE bez wspólnego kontraktu, globalny CostTotalsStore w logowaniu i layoucie. Tylko analiza stanu obecnego, bez refaktoru.

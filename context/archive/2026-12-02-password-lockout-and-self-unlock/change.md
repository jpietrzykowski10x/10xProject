---
change_id: password-lockout-and-self-unlock
title: Blokada po nieudanych próbach hasła i samoobsługowe odblokowanie (S-23)
status: archived
created: 2026-12-02
updated: 2026-12-04
archived_at: 2026-12-04T15:36:59Z
---

## Notes

S-23 z roadmapy (po S-22 password-sign-in): po 3 nieudanych próbach hasła (licznik zeruje się po 15 minutach) blokuje się tylko logowanie hasłem; link z maila i sesje działają, a zalogowanie linkiem zdejmuje blokadę, bez administratora (FR-003). Decyzja właściciela z 2026-12-03 (wariant A), zmienia decyzję z 2026-11-21 o is_active = false. Blokady nałożonej przez administratora link nie zdejmuje. Ryzyko: zablokowane logowanie nie może zdradzać, czy hasło było dobre ani czy konto istnieje, a próby równoczesne nie mogą ominąć limitu. Research S-22: context/archive/2026-12-02-password-sign-in/research.md.

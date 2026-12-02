---
change_id: password-lockout-and-self-unlock
title: Blokada po nieudanych próbach hasła i samoobsługowe odblokowanie (S-23)
status: preparing
created: 2026-12-02
updated: 2026-12-02
archived_at: null
---

## Notes

S-23 z roadmapy (po S-22 password-sign-in): po kilku nieudanych próbach hasła konto zostaje zablokowane (mechanizm blokady z S-09, is_active = false), właściciel dostaje mail z linkiem odblokowującym i odblokowuje je sam, bez administratora (FR-003). Ryzyko: blokada dotyka też magic linku i sesji, a zgadujący może celowo blokować cudze konto, więc link odblokowujący i limit maili o blokadzie (najwyżej raz na godzinę) są częścią slice'u. Unknowns do planu: liczba prób i okno czasowe przed blokadą, czy odblokowanie linkiem obejmuje też blokadę nałożoną przez administratora (raczej nie). Research S-22: context/changes/password-sign-in/research.md (gałąź change/password-sign-in).

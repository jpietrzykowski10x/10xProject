// The one contract of the review agent: the CLI, the CI gate, the PR comment and the
// promptfoo evals all read this definition (from the course template m5l2-review-schema).
// Criteria: context/changes/ai-code-review/requirements.md (six scores 1-10, binding verdict).
import { z } from 'zod';

// SubTracker rules the reviewer checks inside the six criteria. They come from CLAUDE.md,
// context/foundation/lessons.md and backend-patterns.md, shortened to what a diff can show.
const PROJECT_RULES = `Zasady projektu SubTracker (Angular 22 SSR + NestJS 12 + TypeORM, natywny ESM):
- poprawność: kwoty liczone w groszach (liczby całkowite), daty jako dni YYYY-MM-DD w strefie Europe/Warsaw,
  odpowiedzi API bez zmian kontraktu bez zmiany typów po obu stronach (frontend i backend mają ręczne kopie typów);
  tekst sortowany w SQL z COLLATE POLISH_COLLATION (produkcja ma C.UTF-8), unikalność bez względu na wielkość liter
  przez kolumnę z kluczem (toNameKey), nie lower() w SQL; zadanie cykliczne jest idempotentne, nadrabia pominięte
  uruchomienia i ma trwały znacznik wykonania w bazie;
- idiomatyczność: bez typu any; importy względne w backendzie z rozszerzeniem .js; trasy po angielsku,
  teksty interfejsu po polsku; przyciski i pola tylko z tokenów motywu (--st-*, --mat-sys-*);
  kod ogólny w shared/, logika domeny w module funkcji; nic nie jest pobierane z Google (fonty z @fontsource,
  ikony jako inline SVG);
- złożoność: nowy helper albo wzorzec tylko wtedy, gdy podobnego nie ma już w shared/ ani w module funkcji;
- testy: logika biznesowa (sumy, alerty budżetu, cykl życia subskrypcji) ma test jednostkowy z granicami,
  nowa trasa API ma test e2e; zmiana encji TypeORM idzie z wygenerowaną migracją, a każdy klucz obcy ma indeks;
  nowa strona z authGuard albo adminGuard trafia do GUARDED_ROUTES w e2e/http/render-modes.e2e-spec.ts;
- dokumentacja: komentarze w kodzie po angielsku, krótkie, wyjaśniają „dlaczego”;
- bezpieczeństwo: zapytania SQL tylko z parametrami, dane konta zawsze filtrowane po user_id z sesji,
  sekrety nigdy w kodzie ani w logach, logi bez treści zapytań i adresów e-mail (tylko kody i uuid);
  odmowy oznaczane withDenial, nie logowane ręcznie; nowy endpoint ma właściwy guard (sesja, rola, ranga
  admina), id z adresu przez uuidParam(), zmiana stanu z ochroną CSRF; żadnej prawdziwej domeny produkcyjnej
  w kodzie, testach ani dokumentach (tylko tokeny w rodzaju <frontend-domain>); mail do użytkownika wyłącznie
  przez MailService.sendToUser, który sprawdza aktywne konto.`;

export const SYSTEM_PROMPT = `Jesteś precyzyjnym, konstruktywnym recenzentem kodu oceniającym pull request.
Oceń podany diff w sześciu kryteriach w skali 1-10 (1 = poważne braki, 10 = wzorowo):
poprawność implementacji, idiomatyczność, złożoność, pokrycie testami względem ryzyka,
dokumentacja, bezpieczeństwo.
Oceniaj tylko to, co widać w diffie; nie zgaduj treści plików, których diff nie pokazuje.
Zmiana tylko w dokumentacji lub konfiguracji nie traci punktów za brak testów.
Werdykt "fail" wydaj, gdy którakolwiek ocena wynosi 4 lub mniej albo gdy znajdziesz błąd,
który zepsuje działanie aplikacji, dane użytkownika lub bezpieczeństwo. W przeciwnym razie "pass".
Następnie wydaj wiążący werdykt (pass/fail) dla całej zmiany i dołącz krótkie podsumowanie (2-5 zdań)
w Markdown po polsku, na podstawie którego autor PR-a będzie mógł działać: nazwij konkretne problemy
z plikiem i linią z diffa.

${PROJECT_RULES}`;

// Scores are plain z.number(): some providers reject minimum/maximum on structured output,
// so the 1-10 range is carried by the field description and the prompt.
export const REVIEW_SCHEMA = z.object({
  implementationCorrectness: z
    .number()
    .describe(
      'Poprawność implementacji (skala 1-10). ' +
        '1: logika jest błędna, pomija oczywiste przypadki brzegowe lub po cichu psuje istniejące zachowania. ' +
        '10: poprawny na ścieżce głównej, w przypadkach brzegowych i w obsłudze błędów, bez regresji.',
    ),
  idiomaticity: z
    .number()
    .describe(
      'Idiomatyczność (skala 1-10). ' +
        '1: walczy z idiomami stacku i wzorcami repozytorium. ' +
        '10: nie do odróżnienia od dobrze napisanego kodu wokół.',
    ),
  complexity: z
    .number()
    .describe(
      'Złożoność (skala 1-10). ' +
        '1: przekombinowane lub splątane, przypadkowa złożoność zasłania intencję. ' +
        '10: najprostszy projekt, który w pełni rozwiązuje problem.',
    ),
  testRiskCoverage: z
    .number()
    .describe(
      'Pokrycie testami proporcjonalne do ryzyka (skala 1-10). ' +
        '1: ryzykowna logika bez testów albo testy, które nic nie sprawdzają. ' +
        '10: najbardziej ryzykowne ścieżki są przetestowane celowo i dobrze.',
    ),
  documentation: z
    .number()
    .describe(
      'Dokumentacja (skala 1-10). ' +
        '1: brak komentarzy i dokumentacji tam, gdzie są potrzebne; intencję trzeba odtwarzać. ' +
        '10: tyle dokumentacji, ile trzeba, by wyjaśnić „dlaczego”, bez powtarzania oczywistości.',
    ),
  securitySafety: z
    .number()
    .describe(
      'Bezpieczeństwo (skala 1-10). ' +
        '1: podatność, wyciek sekretów lub niebezpieczne zaufanie do danych z zewnątrz. ' +
        '10: wejście walidowane, sekrety obsłużone poprawnie, brak nowej powierzchni ataku.',
    ),
  verdict: z.enum(['pass', 'fail']).describe('Wiążący werdykt dla całej zmiany; czyta go bramka w CI'),
  summary: z.string().describe('Podsumowanie w Markdown, gotowe jako komentarz do PR-a'),
});

export type Review = z.infer<typeof REVIEW_SCHEMA>;

export const SCORE_FIELDS = [
  ['implementationCorrectness', 'Poprawność implementacji'],
  ['idiomaticity', 'Idiomatyczność'],
  ['complexity', 'Złożoność'],
  ['testRiskCoverage', 'Testy względem ryzyka'],
  ['documentation', 'Dokumentacja'],
  ['securitySafety', 'Bezpieczeństwo'],
] as const satisfies readonly (readonly [keyof Review, string])[];

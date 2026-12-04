import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatDialogHarness } from '@angular/material/dialog/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import { environment } from '../../../../environments/environment';
import type { AccountPassword } from '../../../auth/account-password.service';
import { ErrorReporter } from '../../../shared/error-reporter';
import { openPasswordDialog, type PasswordDialogResult } from './password-dialog';

const PASSWORD_URL = `${environment.apiUrl}/account/password`;
const CURRENT = 'Obecne hasło';
const NEW = 'Nowe hasło';
const REPEATED = 'Powtórz nowe hasło';
const NEW_PASSWORD = 'nowe-dobre-haslo';
const CURRENT_PASSWORD = 'stare-haslo';

const WITHOUT: AccountPassword = { hasPassword: false, currentPasswordRequired: false };
const WITH: AccountPassword = { hasPassword: true, currentPasswordRequired: true };
// Signed in with a link at most 15 minutes ago.
const RECENT_LINK: AccountPassword = { hasPassword: true, currentPasswordRequired: false };

// An empty host: the harness loader needs a fixture, the dialog itself opens in the overlay.
@Component({ template: '' })
class Host {}

// The dialog is opened the way the page opens it, through the real MatDialog; only the HTTP
// boundary is replaced. `results` records what afterClosed() emitted.
// ErrorReporter.report: only an unknown error is reported, under 'PasswordDialog'.
let report: MockInstance<ErrorReporter['report']>;

async function openDialog(password: AccountPassword) {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
  const httpTesting = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(Host);
  const loader = TestbedHarnessEnvironment.documentRootLoader(fixture);
  const results: (PasswordDialogResult | undefined)[] = [];
  openPasswordDialog(TestBed.inject(MatDialog), password)
    .afterClosed()
    .subscribe((result) => results.push(result));
  await fixture.whenStable();

  const field = (label: string) =>
    loader.getHarness(MatFormFieldHarness.with({ floatingLabelText: label }));
  const input = async (label: string) => {
    const control = await (await field(label)).getControl(MatInputHarness);
    if (control === null) {
      throw new Error(`No input in the field "${label}"`);
    }
    return control;
  };
  const type = async (label: string, value: string) => (await input(label)).setValue(value);
  const saveButton = () =>
    loader.getHarness(MatButtonHarness.with({ text: /^(Ustaw|Zmień) hasło$/ }));
  const save = async () => (await saveButton()).click();
  const labels = async () =>
    Promise.all((await loader.getAllHarnesses(MatFormFieldHarness)).map((item) => item.getLabel()));
  const fill = async (current?: string) => {
    await type(NEW, NEW_PASSWORD);
    await type(REPEATED, NEW_PASSWORD);
    if (current !== undefined) {
      await type(CURRENT, current);
    }
  };
  const expectPut = () => httpTesting.expectOne({ method: 'PUT', url: PASSWORD_URL });
  // Saves and answers the PUT.
  const saveAndAnswer = async (status: number, body: object | null = null) => {
    await save();
    const request = expectPut();
    request.flush(body, { status, statusText: 'Answer' });
    await fixture.whenStable();
    return request;
  };
  return {
    httpTesting,
    fixture,
    loader,
    results,
    field,
    input,
    type,
    saveButton,
    save,
    labels,
    fill,
    expectPut,
    saveAndAnswer,
  };
}

const alerts = () => document.querySelectorAll('mat-dialog-container [role="alert"]');

// The oracle is the plan of S-22 (Phase 6) and the API contract of PUT /account/password:
// { newPassword, currentPassword? }, 204; 400 with a code, 409 when the password changed meanwhile.
describe('PasswordDialog', () => {
  afterEach(() => {
    try {
      TestBed.inject(HttpTestingController).verify();
      // No password in a report, a message or the address.
      const left = JSON.stringify(report.mock.calls) + document.body.textContent;
      for (const password of [NEW_PASSWORD, CURRENT_PASSWORD]) {
        expect(left).not.toContain(password);
        expect(TestBed.inject(Router).url).not.toContain(password);
      }
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it.each([
    [WITHOUT, 'Ustaw hasło', [NEW, REPEATED]],
    [RECENT_LINK, 'Zmień hasło', [NEW, REPEATED]],
    [WITH, 'Zmień hasło', [CURRENT, NEW, REPEATED]],
  ])('for %j shows "%s" with the fields %j', async (password, title, fields) => {
    const { loader, labels, saveButton, input } = await openDialog(password);

    const dialog = await loader.getHarness(MatDialogHarness);
    expect(await dialog.getTitleText()).toBe(title);
    expect(await (await saveButton()).getText()).toBe(title);
    expect(await labels()).toEqual(fields);
    const describedBy = await dialog.getAriaDescribedby();
    expect(document.getElementById(describedBy ?? '')?.textContent).toContain(
      'inne urządzenia zostaną wylogowane',
    );
    for (const label of fields) {
      const host = await (await input(label)).host();
      expect(await host.getAttribute('type')).toBe('password');
      expect(await host.getAttribute('autocomplete')).toBe(
        label === CURRENT ? 'current-password' : 'new-password',
      );
    }
    expect(await (await input(fields[0])).isFocused()).toBe(true);
  });

  it.each([
    [WITHOUT, undefined, { newPassword: NEW_PASSWORD }, 'set'],
    [RECENT_LINK, undefined, { newPassword: NEW_PASSWORD }, 'changed'],
    [
      WITH,
      CURRENT_PASSWORD,
      { newPassword: NEW_PASSWORD, currentPassword: CURRENT_PASSWORD },
      'changed',
    ],
  ])('for %j sends only what is asked for and closes', async (password, current, body, result) => {
    const { loader, fill, saveAndAnswer, results } = await openDialog(password);

    await fill(current);
    const request = await saveAndAnswer(204);

    expect(request.request.body).toStrictEqual(body);
    expect(results).toEqual([result]);
    expect(await loader.getAllHarnesses(MatDialogHarness)).toHaveLength(0);
  });

  it('cannot be sent twice or closed while sending', async () => {
    const opened = await openDialog(WITH);
    await opened.fill(CURRENT_PASSWORD);
    await opened.save();
    const request = opened.expectPut();

    const cancel = await opened.loader.getHarness(MatButtonHarness.with({ text: 'Anuluj' }));
    expect(await (await opened.saveButton()).isDisabled()).toBe(true);
    expect(await cancel.isDisabled()).toBe(true);
    for (const label of [CURRENT, NEW, REPEATED]) {
      expect(await (await opened.input(label)).isReadonly()).toBe(true);
    }
    // Neither a second click, nor Enter, nor Escape does anything (one PUT: verify()).
    await opened.save();
    document.querySelector('mat-dialog-container form')?.dispatchEvent(new Event('submit'));
    await (await opened.loader.getHarness(MatDialogHarness)).close();
    expect(opened.results).toEqual([]);

    request.flush(null, { status: 500, statusText: 'Error' });
    await opened.fixture.whenStable();
    expect(await cancel.isDisabled()).toBe(false);
    await (await opened.loader.getHarness(MatDialogHarness)).close();
    expect(opened.results).toEqual([undefined]);
  });

  it.each([
    [NEW, 11, true],
    [NEW, 12, false],
    [NEW, 50, false],
    [NEW, 51, true],
    [CURRENT, 0, true],
    [CURRENT, 1, false],
    [CURRENT, 50, false],
    [CURRENT, 51, true],
  ])('checks "%s" of %i characters: refused %j', async (label, length, refused) => {
    const opened = await openDialog(WITH);
    const value = 'a'.repeat(length);
    await opened.fill(CURRENT_PASSWORD);
    await opened.type(label, value);
    if (label === NEW) {
      await opened.type(REPEATED, value);
    }
    await opened.save();

    expect(await (await opened.field(label)).hasErrors()).toBe(refused);
    if (refused) {
      opened.httpTesting.expectNone({ method: 'PUT', url: PASSWORD_URL });
    } else {
      opened.expectPut().flush(null, { status: 204, statusText: 'No Content' });
    }
  });

  it('refuses a different repeated password, also when the first one changes later', async () => {
    const opened = await openDialog(WITHOUT);
    await opened.fill();
    await opened.type(NEW, `${NEW_PASSWORD}!`);
    await opened.save();

    opened.httpTesting.expectNone({ method: 'PUT', url: PASSWORD_URL });
    expect(await (await opened.field(REPEATED)).hasErrors()).toBe(true);

    await opened.type(NEW, NEW_PASSWORD);
    expect(await (await opened.field(REPEATED)).hasErrors()).toBe(false);
  });

  // 15 minutes passed since the sign-in with a link, or another tab set a password.
  it.each([RECENT_LINK, WITHOUT])(
    'for %j asks for the current password after current_password_required',
    async (password) => {
      const opened = await openDialog(password);
      await opened.fill();
      await opened.saveAndAnswer(400, { statusCode: 400, code: 'current_password_required' });

      expect(await opened.labels()).toEqual([CURRENT, NEW, REPEATED]);
      expect(await (await opened.saveButton()).getText()).toBe('Zmień hasło');
      expect(alerts()).toHaveLength(1);
      expect(alerts()[0].textContent).toContain('podaj też obecne hasło');
      expect(await (await opened.input(CURRENT)).isFocused()).toBe(true);
      expect(report).not.toHaveBeenCalled();
      // Nothing is sent without it.
      await opened.save();
      opened.httpTesting.expectNone({ method: 'PUT', url: PASSWORD_URL });

      await opened.type(CURRENT, CURRENT_PASSWORD);
      expect(alerts()).toHaveLength(0);
      const request = await opened.saveAndAnswer(204);
      expect(request.request.body).toStrictEqual({
        newPassword: NEW_PASSWORD,
        currentPassword: CURRENT_PASSWORD,
      });
      expect(opened.results).toEqual(['changed']);
    },
  );

  it.each([
    ['current_password_wrong', CURRENT, 'Nieprawidłowe hasło.'],
    ['password_banned', NEW, 'To hasło jest zbyt popularne. Wybierz inne.'],
  ])('shows %s at the field "%s" until its value changes', async (code, label, message) => {
    const opened = await openDialog(WITH);
    await opened.fill(CURRENT_PASSWORD);
    await opened.saveAndAnswer(400, { statusCode: 400, code });

    for (const other of [CURRENT, NEW, REPEATED]) {
      expect(await (await opened.field(other)).getTextErrors()).toEqual(
        other === label ? [message] : [],
      );
    }
    expect(alerts()).toHaveLength(0);
    expect(report).not.toHaveBeenCalled();
    expect(opened.results).toEqual([]);
    // The refused value is not sent again.
    await opened.save();
    opened.httpTesting.expectNone({ method: 'PUT', url: PASSWORD_URL });

    const changed = 'calkiem-inne-haslo';
    await opened.type(label, changed);
    if (label === NEW) {
      await opened.type(REPEATED, changed);
    }
    expect(await (await opened.field(label)).hasErrors()).toBe(false);
    await opened.saveAndAnswer(204);
    expect(opened.results).toEqual(['changed']);
  });

  it.each([
    [400, { statusCode: 400, message: ['newPassword is wrong'] }, 'Sprawdź hasła', 0],
    // S-23: the lock is a known answer; only a sign-in with a link lifts it.
    [
      400,
      { statusCode: 400, code: 'password_locked' },
      'Hasło jest zablokowane po kilku błędnych próbach. Zaloguj się linkiem z maila, żeby je odblokować albo ustawić nowe.',
      0,
    ],
    [409, { statusCode: 409 }, 'Spróbuj ponownie.', 0],
    [500, null, 'Serwis jest chwilowo niedostępny.', 1],
    [0, null, 'Serwis jest chwilowo niedostępny.', 1],
  ])('stays open with one alert after a %i', async (status, body, message, reports) => {
    const opened = await openDialog(WITH);
    await opened.fill(CURRENT_PASSWORD);
    await opened.saveAndAnswer(status, body);

    expect(opened.results).toEqual([]);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].textContent).toContain(message);
    expect(report).toHaveBeenCalledTimes(reports);
    if (reports > 0) {
      expect(report).toHaveBeenCalledWith('PasswordDialog', expect.anything());
    }
    // The same passwords can be sent again.
    await opened.saveAndAnswer(204);
    expect(opened.results).toEqual(['changed']);
  });

  it('after a 409 speaks of a change, and the message goes with the next typing', async () => {
    const opened = await openDialog(WITHOUT);
    await opened.fill();
    await opened.saveAndAnswer(409);

    expect(await (await opened.saveButton()).getText()).toBe('Zmień hasło');
    expect(alerts()).toHaveLength(1);
    await opened.type(NEW, `${NEW_PASSWORD}2`);
    expect(alerts()).toHaveLength(0);
  });

  it('closes with "signed-out" on a 401, unreported', async () => {
    const opened = await openDialog(WITH);
    await opened.fill(CURRENT_PASSWORD);
    await opened.saveAndAnswer(401);

    expect(opened.results).toEqual(['signed-out']);
    expect(report).not.toHaveBeenCalled();
  });

  it('closes on "Anuluj" without a result and without a request', async () => {
    const opened = await openDialog(WITH);
    await opened.fill(CURRENT_PASSWORD);
    await (await opened.loader.getHarness(MatButtonHarness.with({ text: 'Anuluj' }))).click();
    await opened.fixture.whenStable();

    expect(opened.results).toEqual([undefined]);
    expect(await opened.loader.getAllHarnesses(MatDialogHarness)).toHaveLength(0);
  });
});

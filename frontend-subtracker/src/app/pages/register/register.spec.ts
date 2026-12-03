import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideRouter, Router } from '@angular/router';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatButtonToggleHarness } from '@angular/material/button-toggle/testing';
import { MatCheckboxHarness } from '@angular/material/checkbox/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import type { MockInstance } from 'vitest';
import { environment } from '../../../environments/environment';
import { ErrorReporter } from '../../shared/error-reporter';
import type { RegisterRequest } from '../../auth/auth.service';
import { Register } from './register';

const REGISTER_URL = `${environment.apiUrl}/auth/register`;
const EMAIL = 'anna@example.com';

// Labels of the two required statements, matched in part (the second one contains a link).
const ADULT = /18 lat/;
const PRIVACY_POLICY = /polityk/;

let fixture: ComponentFixture<Register>;
let loader: HarnessLoader;
let httpTesting: HttpTestingController;
let report: MockInstance<ErrorReporter['report']>;

async function createRegister(): Promise<void> {
  TestBed.configureTestingModule({
    imports: [Register],
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  httpTesting = TestBed.inject(HttpTestingController);
  report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
  fixture = TestBed.createComponent(Register);
  loader = TestbedHarnessEnvironment.loader(fixture);
  await fixture.whenStable();
}

async function typeEmail(email: string): Promise<void> {
  const field = await loader.getHarness(
    MatFormFieldHarness.with({ floatingLabelText: 'Adres e-mail' }),
  );
  const input = await field.getControl(MatInputHarness);
  if (input === null) {
    throw new Error('No text input in the e-mail field.');
  }
  await input.setValue(email);
}

async function check(label: RegExp): Promise<void> {
  await (await loader.getHarness(MatCheckboxHarness.with({ label }))).check();
}

async function save(): Promise<void> {
  await (await loader.getHarness(MatButtonHarness.with({ text: 'Załóż konto' }))).click();
}

function host(): HTMLElement {
  return fixture.nativeElement as HTMLElement;
}

function alertCount(): number {
  return host().querySelectorAll('[role="alert"]').length;
}

// MatCheckbox binds aria-describedby on its inner input, not on the host, and the harness does not
// read it. In template order: the adult statement, then the privacy policy.
function describedBy(): string[] {
  return Array.from(
    host().querySelectorAll<HTMLInputElement>('mat-checkbox input[type=checkbox]'),
    (input) => input.getAttribute('aria-describedby') ?? '',
  );
}

// The element an aria-describedby points to, if it exists and is an alert.
function describedAlert(id: string): Element | null {
  return id === '' ? null : host().querySelector(`[id="${id}"][role="alert"]`);
}

afterEach(() => {
  TestBed.inject(HttpTestingController).verify();
});

describe('Register', () => {
  it('should create', async () => {
    await createRegister();

    expect(fixture.componentInstance).toBeTruthy();
  });
});

// The oracle is the API contract of POST /auth/register (RegisterRequest: both statements must be
// true) and the rule of test-plan §2 #7: a field the user has to fix shows a message after a save
// attempt, and the message is linked to its control. The statements' messages are not mat-error,
// so this test covers what Material does not. Only the presence of the messages and their link are
// asserted, not their text.
describe('Register required statements', () => {
  it('does not register without the statements and links a message to each checkbox', async () => {
    await createRegister();
    await typeEmail(EMAIL);

    expect(describedBy()).toEqual(['', '']);

    await save();

    httpTesting.expectNone({ method: 'POST', url: REGISTER_URL });
    expect(alertCount()).toBe(2);
    const [adult, privacyPolicy] = describedBy();
    expect(describedAlert(adult)).not.toBeNull();
    expect(describedAlert(privacyPolicy)).not.toBeNull();
    expect(adult).not.toBe(privacyPolicy);
  });

  it('shows the message only at the statement left unchecked', async () => {
    await createRegister();
    await typeEmail(EMAIL);
    await check(ADULT);

    await save();

    httpTesting.expectNone({ method: 'POST', url: REGISTER_URL });
    expect(alertCount()).toBe(1);
    const [adult, privacyPolicy] = describedBy();
    expect(adult).toBe('');
    expect(describedAlert(privacyPolicy)).not.toBeNull();
  });

  it('registers with both statements checked and shows no message', async () => {
    await createRegister();
    await typeEmail(EMAIL);
    await check(ADULT);
    await check(PRIVACY_POLICY);

    await save();

    const request = httpTesting.expectOne({ method: 'POST', url: REGISTER_URL });
    const body: unknown = request.request.body;
    // Read while the request is pending: once answered, the form gives way to the success notice.
    const alerts = alertCount();
    const links = describedBy();
    request.flush(null);

    const expected: RegisterRequest = {
      email: EMAIL,
      confirmedAdult: true,
      acceptedPrivacyPolicy: true,
    };
    expect(body).toEqual(expected);
    expect(alerts).toBe(0);
    expect(links).toEqual(['', '']);
  });
});

// The oracle is the API contract of a blocked account (backend AccountBlockedResponse, S-09): a
// registration with the address of a blocked account answers 403 with `code: 'account_blocked'`
// and the contact address; the form shows the block with a mailto link, not "unavailable".
describe('Register blocked account', () => {
  it('shows the block with the contact address', async () => {
    const contact = 'pomoc@example.com';
    await createRegister();
    await typeEmail(EMAIL);
    await check(ADULT);
    await check(PRIVACY_POLICY);
    await save();

    httpTesting
      .expectOne({ method: 'POST', url: REGISTER_URL })
      .flush(
        { statusCode: 403, code: 'account_blocked', contact, message: 'Account blocked' },
        { status: 403, statusText: 'Forbidden' },
      );
    await fixture.whenStable();

    expect(alertCount()).toBe(1);
    const alert = host().querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('zablokowane');
    expect(alert?.querySelector('a')?.getAttribute('href')).toBe(`mailto:${contact}`);
    expect(report).not.toHaveBeenCalled();
  });
});

// The oracle is the rule of S-15: an answer the form does not recognize (here a 5xx) shows
// "unavailable" and its cause is reported (ErrorReporter) under the page's name.
describe('Register unknown error', () => {
  it('shows one alert and reports the error', async () => {
    await createRegister();
    await typeEmail(EMAIL);
    await check(ADULT);
    await check(PRIVACY_POLICY);
    await save();

    httpTesting
      .expectOne({ method: 'POST', url: REGISTER_URL })
      .flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    await fixture.whenStable();

    expect(alertCount()).toBe(1);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('Register', expect.anything());
  });
});

// The oracle is the plan of S-22 and the API contract of POST /auth/register: an optional
// `password` of 12–50 characters, sent only in the password mode, the repeated one never; a common
// password answers 400 `password_banned`.
describe('Register with a password', () => {
  const PASSWORD = 'bardzo-dobre-haslo';

  async function field(label: string): Promise<MatFormFieldHarness> {
    return loader.getHarness(MatFormFieldHarness.with({ floatingLabelText: label }));
  }

  async function type(label: string, value: string): Promise<void> {
    const input = await (await field(label)).getControl(MatInputHarness);
    await input?.setValue(value);
  }

  async function choose(text: string): Promise<void> {
    await (await loader.getHarness(MatButtonToggleHarness.with({ text }))).check();
  }

  async function fillPassword(password: string, repeated = password): Promise<void> {
    await createRegister();
    await choose('Hasło');
    await typeEmail(EMAIL);
    await type('Hasło', password);
    await type('Powtórz hasło', repeated);
    await check(ADULT);
    await check(PRIVACY_POLICY);
  }

  afterEach(() => {
    expect(JSON.stringify(report.mock.calls)).not.toContain(PASSWORD);
    expect(TestBed.inject(Router).url).not.toContain(PASSWORD);
  });

  it('sends the password without the repeated one and shows the general message', async () => {
    await fillPassword(PASSWORD);
    await save();

    const request = httpTesting.expectOne({ method: 'POST', url: REGISTER_URL });
    expect(request.request.body).toEqual({
      email: EMAIL,
      confirmedAdult: true,
      acceptedPrivacyPolicy: true,
      password: PASSWORD,
    });
    request.flush(null);
    await fixture.whenStable();
    expect(host().querySelector('[role="status"]')?.textContent).toContain('Sprawdź skrzynkę');
  });

  it('sends no password after a change to the link, keeping the rest of the form', async () => {
    await fillPassword('krótkie', 'inne');
    await choose('Link z maila');
    await save();

    const request = httpTesting.expectOne({ method: 'POST', url: REGISTER_URL });
    expect(request.request.body).toEqual({
      email: EMAIL,
      confirmedAdult: true,
      acceptedPrivacyPolicy: true,
    });
    request.flush(null);
  });

  it('clears both passwords when the way changes', async () => {
    await fillPassword(PASSWORD);
    await choose('Link z maila');
    await choose('Hasło');

    for (const label of ['Hasło', 'Powtórz hasło']) {
      const input = await (await field(label)).getControl(MatInputHarness);
      expect(await input?.getValue()).toBe('');
    }
  });

  it.each([11, 51])('refuses a password of %i characters', async (length) => {
    await fillPassword('a'.repeat(length));
    await save();

    httpTesting.expectNone({ method: 'POST', url: REGISTER_URL });
    expect(await (await field('Hasło')).hasErrors()).toBe(true);
    expect(await (await field('Powtórz hasło')).hasErrors()).toBe(false);
  });

  it.each([12, 50])('accepts a password of %i characters', async (length) => {
    await fillPassword('a'.repeat(length));
    await save();

    httpTesting.expectOne({ method: 'POST', url: REGISTER_URL }).flush(null);
  });

  it('refuses a different repeated password, also when the first one changes later', async () => {
    await fillPassword(PASSWORD);
    await type('Hasło', `${PASSWORD}!`);
    await save();

    httpTesting.expectNone({ method: 'POST', url: REGISTER_URL });
    expect(await (await field('Powtórz hasło')).hasErrors()).toBe(true);

    await type('Hasło', PASSWORD);
    expect(await (await field('Powtórz hasło')).hasErrors()).toBe(false);
  });

  it('shows a common password at the field until its value changes', async () => {
    await fillPassword(PASSWORD);
    await save();
    httpTesting
      .expectOne({ method: 'POST', url: REGISTER_URL })
      .flush(
        { statusCode: 400, code: 'password_banned' },
        { status: 400, statusText: 'Bad Request' },
      );
    await fixture.whenStable();

    expect(await (await field('Hasło')).hasErrors()).toBe(true);
    expect(alertCount()).toBe(0);
    expect(report).not.toHaveBeenCalled();
    await save();
    httpTesting.expectNone({ method: 'POST', url: REGISTER_URL });

    await type('Hasło', `${PASSWORD}2`);
    await type('Powtórz hasło', `${PASSWORD}2`);
    expect(await (await field('Hasło')).hasErrors()).toBe(false);
    await save();
    httpTesting.expectOne({ method: 'POST', url: REGISTER_URL }).flush(null);
  });

  it('reports an unknown error without the password', async () => {
    await fillPassword(PASSWORD);
    await save();
    httpTesting
      .expectOne({ method: 'POST', url: REGISTER_URL })
      .flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    await fixture.whenStable();

    expect(alertCount()).toBe(1);
    expect(report).toHaveBeenCalledExactlyOnceWith('Register', expect.anything());
  });

  it('marks the address as the username only with a password', async () => {
    const email = () => host().querySelector('input[type="email"]')?.getAttribute('autocomplete');
    await createRegister();
    expect(email()).toBe('email');

    await choose('Hasło');

    expect(email()).toBe('username');
  });

  it('marks both fields as a new password for the password manager', async () => {
    await createRegister();
    await choose('Hasło');

    expect(host().querySelectorAll('input[autocomplete="new-password"]')).toHaveLength(2);
  });
});

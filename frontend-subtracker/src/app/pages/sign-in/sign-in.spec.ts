import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatButtonToggleHarness } from '@angular/material/button-toggle/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { MockInstance } from 'vitest';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../auth/auth.service';
import { ErrorReporter } from '../../shared/error-reporter';
import { SignIn } from './sign-in';

@Component({ template: '' })
class Empty {}

// Only proves the component is created and its template rendered with the providers it has in the
// app (a lost import or provider fails here); it says nothing about behaviour. verify() also proves
// that rendering sends no request.
describe('SignIn', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('should create', async () => {
    TestBed.configureTestingModule({
      imports: [SignIn],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(SignIn);
    await fixture.whenStable();

    expect(fixture.componentInstance).toBeTruthy();
  });
});

// The oracle is the API contract of a blocked account (backend AccountBlockedResponse, S-09):
// POST /auth/request-link answers 403 with `code: 'account_blocked'` and the contact address, and
// the page shows the block with a mailto link instead of "service unavailable". Another 403 (e.g.
// a refused CSRF check) stays "unavailable", and only that unknown error is reported (ErrorReporter).
describe('SignIn blocked account', () => {
  const REQUEST_LINK_URL = `${environment.apiUrl}/auth/request-link`;
  const CONTACT = 'pomoc@example.com';

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  async function requestLink(): Promise<{
    fixture: ComponentFixture<SignIn>;
    request: TestRequest;
    report: MockInstance<ErrorReporter['report']>;
  }> {
    TestBed.configureTestingModule({
      imports: [SignIn],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
    const fixture = TestBed.createComponent(SignIn);
    const loader = TestbedHarnessEnvironment.loader(fixture);
    await fixture.whenStable();
    const field = await loader.getHarness(
      MatFormFieldHarness.with({ floatingLabelText: 'Adres e-mail' }),
    );
    await (await field.getControl(MatInputHarness))?.setValue('anna@example.com');
    await (await loader.getHarness(MatButtonHarness.with({ text: 'Wyślij link' }))).click();
    const request = TestBed.inject(HttpTestingController).expectOne({
      method: 'POST',
      url: REQUEST_LINK_URL,
    });
    return { fixture, request, report };
  }

  it('shows the block with the contact address', async () => {
    const { fixture, request, report } = await requestLink();

    request.flush(
      { statusCode: 403, code: 'account_blocked', contact: CONTACT, message: 'Account blocked' },
      { status: 403, statusText: 'Forbidden' },
    );
    await fixture.whenStable();

    const alerts = (fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain('zablokowane');
    expect(alerts[0].querySelector('a')?.getAttribute('href')).toBe(`mailto:${CONTACT}`);
    expect(report).not.toHaveBeenCalled();
  });

  it('does not report a 400 of validation', async () => {
    const { fixture, request, report } = await requestLink();

    request.flush(
      { statusCode: 400, message: ['email must be an email'] },
      { status: 400, statusText: 'Bad Request' },
    );
    await fixture.whenStable();

    expect(report).not.toHaveBeenCalled();
  });

  it('shows "unavailable" for another 403 and reports it', async () => {
    const { fixture, request, report } = await requestLink();

    request.flush(
      { statusCode: 403, message: 'Forbidden' },
      { status: 403, statusText: 'Forbidden' },
    );
    await fixture.whenStable();

    const alerts = (fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).not.toContain('zablokowane');
    expect(alerts[0].querySelector('a')).toBeNull();
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('SignIn', expect.anything());
  });
});

// The oracle is the plan of S-22 and the API contract of POST /auth/sign-in: `{ email, password }`,
// 401 for any wrong pair, 403 account_blocked, then GET /auth/session as after a link (L-N3).
// The password goes only into that request: never into the page's address or an error report.
describe('SignIn with a password', () => {
  const SIGN_IN_URL = `${environment.apiUrl}/auth/sign-in`;
  const REQUEST_LINK_URL = `${environment.apiUrl}/auth/request-link`;
  const SESSION_URL = `${environment.apiUrl}/auth/session`;
  const EMAIL = 'anna@example.com';
  // Shorter than 12: the minimum belongs to setting a password.
  const PASSWORD = 'sekret-1';
  const user = { id: 'u1', email: EMAIL, roles: ['USER'] };

  let harness: RouterTestingHarness;
  let loader: HarnessLoader;
  let httpTesting: HttpTestingController;
  let report: MockInstance<ErrorReporter['report']>;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'sign-in', component: SignIn },
          { path: 'subscriptions', component: Empty },
        ]),
      ],
    });
    httpTesting = TestBed.inject(HttpTestingController);
    report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
    harness = await RouterTestingHarness.create('/sign-in');
    loader = TestbedHarnessEnvironment.loader(harness.fixture);
  });

  afterEach(() => {
    try {
      httpTesting.verify();
      expect(JSON.stringify(report.mock.calls)).not.toContain(PASSWORD);
      expect(TestBed.inject(Router).url).not.toContain(PASSWORD);
    } finally {
      TestBed.resetTestingModule();
    }
  });

  const host = () => harness.routeNativeElement as HTMLElement;
  const alerts = () =>
    Array.from(host().querySelectorAll('[role="alert"]'), (alert) => alert.textContent?.trim());

  async function input(label: string): Promise<MatInputHarness> {
    const field = await loader.getHarness(MatFormFieldHarness.with({ floatingLabelText: label }));
    return (await field.getControl(MatInputHarness)) as MatInputHarness;
  }

  async function choose(text: string): Promise<void> {
    await (await loader.getHarness(MatButtonToggleHarness.with({ text }))).check();
  }

  async function press(text: string): Promise<void> {
    await (await loader.getHarness(MatButtonHarness.with({ text }))).click();
  }

  const passwordFields = () =>
    loader.getAllHarnesses(MatFormFieldHarness.with({ floatingLabelText: 'Hasło' }));

  async function submitPassword(): Promise<TestRequest> {
    await choose('Hasło');
    await (await input('Adres e-mail')).setValue(EMAIL);
    await (await input('Hasło')).setValue(PASSWORD);
    await press('Zaloguj się');
    return httpTesting.expectOne({ method: 'POST', url: SIGN_IN_URL });
  }

  it('starts with the link, which sends no password and needs none', async () => {
    expect(await passwordFields()).toHaveLength(0);
    await choose('Hasło');
    await (await input('Adres e-mail')).setValue(EMAIL);
    await (await input('Hasło')).setValue(PASSWORD);
    await choose('Link z maila');

    await press('Wyślij link');

    const request = httpTesting.expectOne({ method: 'POST', url: REQUEST_LINK_URL });
    expect(request.request.body).toEqual({ email: EMAIL });
    request.flush(null);
  });

  it('marks the address as the username only with a password', async () => {
    const email = () => host().querySelector('input[type="email"]')?.getAttribute('autocomplete');
    expect(email()).toBe('email');

    await choose('Hasło');

    expect(email()).toBe('username');
  });

  it('keeps the address and clears the password when the way changes', async () => {
    await choose('Hasło');
    await (await input('Adres e-mail')).setValue(EMAIL);
    await (await input('Hasło')).setValue(PASSWORD);
    await choose('Link z maila');
    await choose('Hasło');

    expect(await (await input('Adres e-mail')).getValue()).toBe(EMAIL);
    expect(await (await input('Hasło')).getValue()).toBe('');
    expect(await (await passwordFields())[0].hasErrors()).toBe(false);
  });

  it('refuses an empty password and one of 51 characters before asking the API', async () => {
    await choose('Hasło');
    await (await input('Adres e-mail')).setValue(EMAIL);
    for (const value of ['', 'a'.repeat(51)]) {
      await (await input('Hasło')).setValue(value);
      await press('Zaloguj się');
      httpTesting.expectNone({ method: 'POST', url: SIGN_IN_URL });
      expect(await (await passwordFields())[0].hasErrors()).toBe(true);
    }
  });

  it('signs in and opens the list with the user known to AuthService', async () => {
    const request = await submitPassword();
    expect(request.request.body).toEqual({ email: EMAIL, password: PASSWORD });
    request.flush(user);
    httpTesting.expectOne(SESSION_URL).flush({ user });
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/subscriptions');
    expect(TestBed.inject(AuthService).currentUser()).toEqual(user);
    expect(report).not.toHaveBeenCalled();
  });

  it('opens the list when the session check fails, leaving it to the guard', async () => {
    (await submitPassword()).flush(user);
    httpTesting.expectOne(SESSION_URL).error(new ProgressEvent('error'));
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/subscriptions');
    expect(report).not.toHaveBeenCalled();
  });

  it('explains and reports a session cookie the browser did not store', async () => {
    (await submitPassword()).flush(user);
    httpTesting.expectOne(SESSION_URL).flush({ user: null });
    await harness.fixture.whenStable();

    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toContain('przeglądarka nie zapisała ciasteczka sesji');
    expect(TestBed.inject(Router).url).toBe('/sign-in');
    expect(report).toHaveBeenCalledExactlyOnceWith(
      'SignIn',
      new Error('session cookie not stored'),
    );
  });

  it('shows one message for a wrong pair and clears it when the way changes', async () => {
    (await submitPassword()).flush(
      { statusCode: 401, message: 'Unauthorized' },
      { status: 401, statusText: 'Unauthorized' },
    );
    await harness.fixture.whenStable();
    expect(alerts()).toEqual([
      'Nieprawidłowy e-mail lub hasło. Możesz zalogować się linkiem z maila.',
    ]);
    expect(report).not.toHaveBeenCalled();

    await choose('Link z maila');
    expect(alerts()).toEqual([]);
  });

  it('shows the block with the contact address', async () => {
    (await submitPassword()).flush(
      { statusCode: 403, code: 'account_blocked', contact: 'pomoc@example.com' },
      { status: 403, statusText: 'Forbidden' },
    );
    await harness.fixture.whenStable();

    expect(alerts()).toHaveLength(1);
    expect(host().querySelector('[role="alert"] a')?.getAttribute('href')).toBe(
      'mailto:pomoc@example.com',
    );
    expect(report).not.toHaveBeenCalled();
  });

  it('shows a refused field without a report', async () => {
    (await submitPassword()).flush(
      { statusCode: 400, message: ['email must be an email'] },
      { status: 400, statusText: 'Bad Request' },
    );
    await harness.fixture.whenStable();

    expect(alerts()).toHaveLength(1);
    expect(report).not.toHaveBeenCalled();
  });

  it('reports an unknown error without the password, in the report and in the console', async () => {
    report.mockRestore();
    report = vi.spyOn(TestBed.inject(ErrorReporter), 'report');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      (await submitPassword()).flush('Internal Server Error', {
        status: 500,
        statusText: 'Internal Server Error',
      });
      await harness.fixture.whenStable();

      expect(alerts()).toHaveLength(1);
      expect(report).toHaveBeenCalledExactlyOnceWith('SignIn', expect.anything());
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain(PASSWORD);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('switches to the link from "forgot the password", keeping the address', async () => {
    await choose('Hasło');
    await (await input('Adres e-mail')).setValue(EMAIL);
    await press('Zaloguj się linkiem.');

    expect(await passwordFields()).toHaveLength(0);
    expect(await (await input('Adres e-mail')).getValue()).toBe(EMAIL);
    expect(await (await input('Adres e-mail')).isFocused()).toBe(true);
    expect(host().querySelector('[role="status"]')?.textContent).toContain('stronie konta');

    await press('Wyślij link');
    const request = httpTesting.expectOne({ method: 'POST', url: REQUEST_LINK_URL });
    expect(request.request.body).toEqual({ email: EMAIL });
    request.flush(null);
  });
});

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { environment } from '../../../environments/environment';
import type { MockInstance } from 'vitest';
import { AuthService } from '../../auth/auth.service';
import { ErrorReporter } from '../../shared/error-reporter';
import { VerifyLink } from './verify-link';

// Only proves the component is created and its template rendered with the providers it has in the
// app (a lost import or provider fails here); it says nothing about behaviour. verify() also proves
// that rendering sends no request.
@Component({ template: '' })
class Empty {}

describe('VerifyLink', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('should create', async () => {
    TestBed.configureTestingModule({
      imports: [VerifyLink],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
    const fixture = TestBed.createComponent(VerifyLink);
    await fixture.whenStable();

    expect(fixture.componentInstance).toBeTruthy();
  });
});

// The oracle is the sign-in flow of S-01 with the checks of L-N3 and L-N9: after a 200 from
// POST /auth/verify the page asks GET /auth/session. A user there means the browser kept the
// cookie, so the list opens; `user: null` means the browser dropped it, so the page explains it
// and reports it; an outage of that check is left to the list's guard. A link without a token is
// a bad link and is reported too.
describe('VerifyLink session check', () => {
  const user = { id: 'u1', email: 'anna@example.com', roles: ['USER'] };
  const sessionUrl = `${environment.apiUrl}/auth/session`;
  let report: MockInstance<ErrorReporter['report']>;

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  async function verifiedLink(): Promise<RouterTestingHarness> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'auth/verify', component: VerifyLink },
          { path: 'subscriptions', component: Empty },
          { path: 'sign-in', component: Empty },
        ]),
      ],
    });
    report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
    const harness = await RouterTestingHarness.create('/auth/verify#token=abc');
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    await (await loader.getHarness(MatButtonHarness.with({ text: 'Zaloguj' }))).click();
    TestBed.inject(HttpTestingController)
      .expectOne({ method: 'POST', url: `${environment.apiUrl}/auth/verify` })
      .flush(user);
    return harness;
  }

  it('opens the list when the session is there, with the user known to AuthService', async () => {
    const harness = await verifiedLink();

    TestBed.inject(HttpTestingController).expectOne(sessionUrl).flush({ user });
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/subscriptions');
    expect(TestBed.inject(AuthService).currentUser()).toEqual(user);
    expect(report).not.toHaveBeenCalled();
  });

  it('explains and reports a session cookie the browser did not store', async () => {
    const harness = await verifiedLink();

    TestBed.inject(HttpTestingController).expectOne(sessionUrl).flush({ user: null });
    await harness.fixture.whenStable();

    const host = harness.routeNativeElement as HTMLElement;
    const alerts = host.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain('przeglądarka nie zapisała ciasteczka sesji');
    expect(host.querySelector('a[href="/sign-in"]')).not.toBeNull();
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(TestBed.inject(Router).url).toBe('/auth/verify#token=abc');
    expect(report).toHaveBeenCalledExactlyOnceWith(
      'VerifyLink',
      new Error('session cookie not stored'),
    );
  });

  it('opens the list when the session check fails, leaving it to the guard', async () => {
    const harness = await verifiedLink();

    TestBed.inject(HttpTestingController).expectOne(sessionUrl).error(new ProgressEvent('error'));
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/subscriptions');
    expect(report).not.toHaveBeenCalled();
  });

  it('shows a bad link and reports it when the address has no token', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'auth/verify', component: VerifyLink }]),
      ],
    });
    report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
    const harness = await RouterTestingHarness.create('/auth/verify');

    const host = harness.routeNativeElement as HTMLElement;
    const alerts = host.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain('nieprawidłowy');
    expect(report).toHaveBeenCalledExactlyOnceWith('VerifyLink', new Error('link without token'));
  });
});

// The oracle is the API contract of a blocked account (backend AccountBlockedResponse, S-09): a
// valid link of a blocked account answers 403 with `code: 'account_blocked'` and the contact
// address; the page shows the block with a mailto link instead of "unavailable".
describe('VerifyLink blocked account', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('shows the block with the contact address', async () => {
    const contact = 'pomoc@example.com';
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'auth/verify', component: VerifyLink }]),
      ],
    });
    const report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
    const harness = await RouterTestingHarness.create('/auth/verify#token=abc');
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    await (await loader.getHarness(MatButtonHarness.with({ text: 'Zaloguj' }))).click();

    TestBed.inject(HttpTestingController)
      .expectOne({ method: 'POST', url: `${environment.apiUrl}/auth/verify` })
      .flush(
        { statusCode: 403, code: 'account_blocked', contact, message: 'Account blocked' },
        { status: 403, statusText: 'Forbidden' },
      );
    await harness.fixture.whenStable();

    const host = harness.routeNativeElement as HTMLElement;
    const alerts = host.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent).toContain('zablokowane');
    expect(alerts[0].querySelector('a')?.getAttribute('href')).toBe(`mailto:${contact}`);
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(report).not.toHaveBeenCalled();
  });
});

// The oracle is the rule of S-15: a failure the page does not recognize (here a network error)
// shows "unavailable" and its cause is reported (ErrorReporter) under the page's name.
describe('VerifyLink unknown error', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('reports a network error', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'auth/verify', component: VerifyLink }]),
      ],
    });
    const report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
    const harness = await RouterTestingHarness.create('/auth/verify#token=abc');
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    await (await loader.getHarness(MatButtonHarness.with({ text: 'Zaloguj' }))).click();

    TestBed.inject(HttpTestingController)
      .expectOne({ method: 'POST', url: `${environment.apiUrl}/auth/verify` })
      .error(new ProgressEvent('error'));
    await harness.fixture.whenStable();

    const host = harness.routeNativeElement as HTMLElement;
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('VerifyLink', expect.anything());
  });
});

// The oracle is the plan of S-22: `activation=password` in the fragment (backend mail templates)
// warns that the click turns on the password given at registration; any other link looks as before.
// The API gets the token alone either way.
describe('VerifyLink activation', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  async function open(fragment: string): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'auth/verify', component: VerifyLink }]),
      ],
    });
    const harness = await RouterTestingHarness.create(`/auth/verify#${fragment}`);
    return harness.routeNativeElement as HTMLElement;
  }

  const button = (host: HTMLElement) => host.querySelector('button') as HTMLButtonElement;

  it('warns before turning on the password and sends the token', async () => {
    const host = await open('token=abc&activation=password');

    expect(host.querySelector('h1')?.textContent).toBe('Aktywacja konta');
    expect(button(host).textContent?.trim()).toBe('Aktywuj konto');
    const text = host.textContent?.replace(/\s+/g, ' ');
    expect(text).toContain('włączasz hasło podane przy rejestracji');
    expect(text).toContain('Jeśli to nie Ty, zamknij tę stronę');

    button(host).click();
    const request = TestBed.inject(HttpTestingController).expectOne({
      method: 'POST',
      url: `${environment.apiUrl}/auth/verify`,
    });
    expect(request.request.body).toEqual({ token: 'abc' });
  });

  it('says where to set the password when the link no longer works', async () => {
    const host = await open('token=abc&activation=password');

    button(host).click();
    TestBed.inject(HttpTestingController)
      .expectOne(`${environment.apiUrl}/auth/verify`)
      .flush({ statusCode: 401 }, { status: 401, statusText: 'Unauthorized' });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());

    expect(host.textContent?.replace(/\s+/g, ' ')).toContain('ustaw je na stronie konta');
  });

  it.each(['token=abc', 'token=abc&activation=other'])(
    'signs in as before for %s',
    async (link) => {
      const host = await open(link);

      expect(host.querySelector('h1')?.textContent).toBe('Logowanie');
      expect(button(host).textContent?.trim()).toBe('Zaloguj');
      expect(host.textContent).not.toContain('hasło');
    },
  );
});

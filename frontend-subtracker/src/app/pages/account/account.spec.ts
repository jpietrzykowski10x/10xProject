import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { TestBed } from '@angular/core/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatDialogHarness } from '@angular/material/dialog/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { MatSlideToggleHarness } from '@angular/material/slide-toggle/testing';
import { provideRouter, Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import type { AccountSettings } from '../../account/account-settings.types';
import { AuthService, type AuthUser } from '../../auth/auth.service';
import { ErrorReporter } from '../../shared/error-reporter';
import { CostTotalsStore } from '../../subscriptions/cost-totals.store';
import type { CostTotals } from '../../subscriptions/subscription.types';
import { Account } from './account';

const SESSION_URL = `${environment.apiUrl}/auth/session`;
const TOTALS_URL = `${environment.apiUrl}/subscriptions/totals`;
const DELETE_URL = `${environment.apiUrl}/auth/delete-account`;
const SETTINGS_URL = `${environment.apiUrl}/account/settings`;

const USER: AuthUser = { id: 'user-1', email: 'jan.kowalski@example.com', roles: [] };
const NO_TOTALS: CostTotals = {
  monthly: '0.00',
  yearly: '0.00',
  monthlyLimit: null,
  budgetAlert: 'none',
  categories: [],
};

// The page with its shell, after authGuard has read the session (AuthService.currentUser set).
// `settings` is the answer of GET /account/settings; 'pending' leaves the request open.
async function createPage(settings: AccountSettings | 'pending' = { alertSummaryEmails: true }) {
  TestBed.configureTestingModule({
    imports: [Account],
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  const httpTesting = TestBed.inject(HttpTestingController);
  const report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
  TestBed.inject(AuthService).session().subscribe();
  httpTesting.expectOne({ method: 'GET', url: SESSION_URL }).flush({ user: USER });
  const fixture = TestBed.createComponent(Account);
  const pageLoader = TestbedHarnessEnvironment.loader(fixture);
  const loader = TestbedHarnessEnvironment.documentRootLoader(fixture);
  await fixture.whenStable();
  httpTesting.expectOne({ method: 'GET', url: TOTALS_URL }).flush(NO_TOTALS);
  const settingsRequest = httpTesting.expectOne({ method: 'GET', url: SETTINGS_URL });
  if (settings !== 'pending') {
    settingsRequest.flush(settings);
  }
  await fixture.whenStable();
  return {
    httpTesting,
    fixture,
    pageLoader,
    loader,
    report,
    settingsRequest,
    host: fixture.nativeElement as HTMLElement,
  };
}

function notificationsSwitch(pageLoader: HarnessLoader) {
  return pageLoader.getHarness(
    MatSlideToggleHarness.with({ label: 'Włącz powiadomienia mailowe' }),
  );
}

const SERVER_ERROR = { status: 500, statusText: 'Internal Server Error' };

// The oracle is the plan of S-21 (Phase 3 #2): the switch reads GET /account/settings, is off while
// it loads and while a change is saved, saves every change with PUT at once, says "Zapisano." in
// the status region, and after a failed save shows the previous value with an alert.
describe('Account notifications', () => {
  afterEach(() => {
    try {
      TestBed.inject(HttpTestingController).verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it('shows the stored setting with its hint under the heading "Powiadomienia"', async () => {
    const { pageLoader, host } = await createPage({ alertSummaryEmails: false });
    const toggle = await notificationsSwitch(pageLoader);

    expect(await toggle.isChecked()).toBe(false);
    expect(await toggle.isDisabled()).toBe(false);
    expect(
      Array.from(host.querySelectorAll('h2')).map((heading) => heading.textContent?.trim()),
    ).toEqual(['Powiadomienia', 'Usuń konto']);
    const hint = host.querySelector('#account-notifications-hint');
    expect(hint?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Raz w miesiącu, 1. dnia, wyślemy podsumowanie Twoich alertów limitów i duplikatów — tylko gdy jakieś są.',
    );
    expect(host.querySelector('button[role="switch"]')?.getAttribute('aria-describedby')).toContain(
      'account-notifications-hint',
    );
  });

  it('keeps the switch off while the settings load', async () => {
    const { fixture, pageLoader, settingsRequest } = await createPage('pending');
    const toggle = await notificationsSwitch(pageLoader);

    expect(await toggle.isDisabled()).toBe(true);

    settingsRequest.flush({ alertSummaryEmails: true });
    await fixture.whenStable();
    expect(await toggle.isDisabled()).toBe(false);
    expect(await toggle.isChecked()).toBe(true);
  });

  it('saves a change with PUT at once, off while saving, then says "Zapisano."', async () => {
    const { httpTesting, fixture, pageLoader, host } = await createPage();
    const toggle = await notificationsSwitch(pageLoader);

    await toggle.toggle();
    const request = httpTesting.expectOne({ method: 'PUT', url: SETTINGS_URL });
    expect(request.request.body).toStrictEqual({ alertSummaryEmails: false });
    expect(await toggle.isDisabled()).toBe(true);
    expect(await toggle.isChecked()).toBe(false);

    request.flush({ alertSummaryEmails: false });
    await fixture.whenStable();

    expect(host.querySelector('[role="status"]')?.textContent?.trim()).toBe('Zapisano.');
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
    expect(await toggle.isChecked()).toBe(false);
    expect(await toggle.isDisabled()).toBe(false);
  });

  it('puts the previous value back and shows an alert when the save fails', async () => {
    const { httpTesting, fixture, pageLoader, host, report } = await createPage();
    const toggle = await notificationsSwitch(pageLoader);

    await toggle.toggle();
    httpTesting
      .expectOne({ method: 'PUT', url: SETTINGS_URL })
      .flush({ statusCode: 500 }, SERVER_ERROR);
    await fixture.whenStable();

    expect(await toggle.isChecked()).toBe(true);
    expect(await toggle.isDisabled()).toBe(false);
    const alerts = host.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].textContent?.trim()).toBe(
      'Nie udało się zapisać ustawienia. Spróbuj ponownie.',
    );
    expect(host.querySelector('[role="status"]')?.textContent?.trim()).toBe('');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('Account', expect.anything());
  });

  it('offers "Spróbuj ponownie" when the settings cannot be read, and reads them again', async () => {
    const { httpTesting, fixture, pageLoader, settingsRequest, report } =
      await createPage('pending');
    settingsRequest.flush({ statusCode: 500 }, SERVER_ERROR);
    await fixture.whenStable();

    expect(report).toHaveBeenCalledWith('Account', expect.anything());
    expect(await pageLoader.getAllHarnesses(MatSlideToggleHarness)).toHaveLength(0);
    await (
      await pageLoader.getHarness(MatButtonHarness.with({ text: 'Spróbuj ponownie' }))
    ).click();
    httpTesting
      .expectOne({ method: 'GET', url: SETTINGS_URL })
      .flush({ alertSummaryEmails: false });
    await fixture.whenStable();

    expect(await (await notificationsSwitch(pageLoader)).isChecked()).toBe(false);
    expect(
      await pageLoader.getAllHarnesses(MatButtonHarness.with({ text: 'Spróbuj ponownie' })),
    ).toHaveLength(0);
  });
});

describe('Account', () => {
  afterEach(() => {
    try {
      TestBed.inject(HttpTestingController).verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it('should create', async () => {
    const { fixture, host } = await createPage();

    expect(fixture.componentInstance).toBeTruthy();
    expect(host.querySelector('h1')?.textContent?.trim()).toBe('Konto');
    expect(host.querySelector('.account__email')?.textContent?.trim()).toBe(USER.email);
  });

  // State sequencing of the plan: after the 204 the user is gone, then the cost totals, then the
  // start page is opened with { accountDeleted: true } for its notice.
  it('after the deletion drops the user and the totals and goes to / with the state', async () => {
    const { httpTesting, fixture, pageLoader, loader } = await createPage();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const clear = vi.spyOn(TestBed.inject(CostTotalsStore), 'clear');

    await (await pageLoader.getHarness(MatButtonHarness.with({ text: 'Usuń konto' }))).click();
    const dialog = await loader.getHarness(MatDialogHarness);
    const field = await dialog.getHarness(
      MatFormFieldHarness.with({ floatingLabelText: 'Wpisz swój adres e-mail, aby potwierdzić' }),
    );
    await (await field.getControl(MatInputHarness))?.setValue(USER.email);
    await (await dialog.getHarness(MatButtonHarness.with({ text: 'Usuń konto' }))).click();
    httpTesting
      .expectOne({ method: 'POST', url: DELETE_URL })
      .flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();

    expect(TestBed.inject(AuthService).currentUser()).toBeNull();
    expect(clear).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/'], { state: { accountDeleted: true } });
  });

  it('stays on the page when the dialog is cancelled', async () => {
    const { fixture, pageLoader, loader } = await createPage();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    const clear = vi.spyOn(TestBed.inject(CostTotalsStore), 'clear');

    await (await pageLoader.getHarness(MatButtonHarness.with({ text: 'Usuń konto' }))).click();
    const dialog = await loader.getHarness(MatDialogHarness);
    await (await dialog.getHarness(MatButtonHarness.with({ text: 'Anuluj' }))).click();
    await fixture.whenStable();

    expect(clear).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(TestBed.inject(AuthService).currentUser()).toEqual(USER);
  });
});

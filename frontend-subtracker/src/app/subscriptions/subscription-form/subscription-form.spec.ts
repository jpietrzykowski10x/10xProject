import { type HttpRequest, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatDatepickerInputHarness } from '@angular/material/datepicker/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import type { MockInstance } from 'vitest';
import { environment } from '../../../environments/environment';
import { ErrorReporter } from '../../shared/error-reporter';
import type { Category, CreateSubscriptionRequest, Subscription } from '../subscription.types';
import { FORECAST_DEBOUNCE_MS, SubscriptionForm } from './subscription-form';

// The oracle is the API contract of POST /subscriptions (subscription.types.ts,
// CreateSubscriptionRequest; backend DTO) and the rule of test-plan §2 #7: for every state of the
// form a conditional field is either in the DOM or not, a hidden field never blocks saving, and a
// field the user has to fix shows an error after a save attempt. The whole body is compared, so an
// extra field fails too. Fields are found by their label (the user's handle); error texts are not
// asserted. Only the HTTP boundary is replaced; SubscriptionsService and the form are the real ones.

const CATEGORIES_URL = `${environment.apiUrl}/categories`;
const SUBSCRIPTIONS_URL = `${environment.apiUrl}/subscriptions`;
const FORECAST_URL = `${SUBSCRIPTIONS_URL}/forecast`;
// A read of the forecast, whatever its query parameters.
const isForecast = (req: HttpRequest<unknown>) => req.method === 'GET' && req.url === FORECAST_URL;

const CATEGORY: Category = { id: 'category-1', name: 'Rozrywka', isDefault: true };
const OWN_CATEGORY: Category = { id: 'category-2', name: 'Muzyka', isDefault: false };

const NAME = 'Nazwa';
const CATEGORY_FIELD = 'Kategoria';
const NEW_CATEGORY_NAME = 'Nazwa nowej kategorii';
const AMOUNT = 'Kwota w PLN';
const PAYMENT_METHOD = 'Forma płatności';
const STATUS = 'Status';
const TRIAL_END = 'Koniec okresu próbnego';
const NEXT_BILLING = 'Następne rozliczenie';

const ADD_OWN_CATEGORY = 'Dodaj własną…';
const SAVE = 'Zapisz subskrypcję';

// What a valid form sends, from the contract: amount as a number, dates as YYYY-MM-DD, no trial end
// outside a trial.
const BODY: CreateSubscriptionRequest = {
  name: 'Netflix',
  categoryId: CATEGORY.id,
  amount: 43,
  billingCycle: 'monthly',
  paymentMethod: 'blik',
  status: 'active',
  nextBillingDate: '2027-01-05',
};

const SAVED: Subscription = {
  id: 'subscription-1',
  name: 'Netflix',
  category: CATEGORY,
  amount: '43.00',
  billingCycle: 'monthly',
  paymentMethod: 'blik',
  status: 'active',
  trialEndDate: null,
  nextBillingDate: '2027-01-05',
  createdAt: '2026-11-13T12:00:00.000Z',
};

// What the user types or picks; null leaves the field as it is.
interface FormInput {
  name: string | null;
  category: string | null;
  amount: string | null;
  paymentMethod: string | null;
  nextBillingDate: string | null;
}

const VALID_INPUT: FormInput = {
  name: 'Netflix',
  category: CATEGORY.name,
  amount: '43,00',
  paymentMethod: 'BLIK',
  nextBillingDate: '05.01.2027',
};

let fixture: ComponentFixture<SubscriptionForm>;
let loader: HarnessLoader;
let httpTesting: HttpTestingController;
// ErrorReporter.report: an unknown error is reported under 'SubscriptionForm', a recognized one is not.
let report: MockInstance<ErrorReporter['report']>;

// Creates the form (editing `subscription`, if given) and renders it; GET /categories is left open
// for the test to answer. `forecastDebounceMs` shortens the pause before the budget forecast (S-19).
async function createForm(
  subscription: Subscription | null = null,
  forecastDebounceMs?: number,
): Promise<void> {
  TestBed.configureTestingModule({
    imports: [SubscriptionForm],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      ...(forecastDebounceMs === undefined
        ? []
        : [{ provide: FORECAST_DEBOUNCE_MS, useValue: forecastDebounceMs }]),
    ],
  });
  httpTesting = TestBed.inject(HttpTestingController);
  report = vi.spyOn(TestBed.inject(ErrorReporter), 'report').mockImplementation(() => {});
  fixture = TestBed.createComponent(SubscriptionForm);
  if (subscription !== null) {
    fixture.componentRef.setInput('subscription', subscription);
  }
  loader = TestbedHarnessEnvironment.loader(fixture);
  await fixture.whenStable();
}

// The usual start: the form with its category list loaded.
async function createLoadedForm(
  subscription: Subscription | null = null,
  forecastDebounceMs?: number,
): Promise<void> {
  await createForm(subscription, forecastDebounceMs);
  httpTesting.expectOne({ method: 'GET', url: CATEGORIES_URL }).flush([CATEGORY]);
  await fixture.whenStable();
}

function field(label: string): Promise<MatFormFieldHarness> {
  return loader.getHarness(MatFormFieldHarness.with({ floatingLabelText: label }));
}

async function fieldCount(label: string): Promise<number> {
  return (await loader.getAllHarnesses(MatFormFieldHarness.with({ floatingLabelText: label })))
    .length;
}

async function typeInto(label: string, text: string): Promise<void> {
  const input = await (await field(label)).getControl(MatInputHarness);
  if (input === null) {
    throw new Error(`No text input in the field "${label}".`);
  }
  await input.setValue(text);
}

async function typeDate(label: string, text: string): Promise<void> {
  const input = await (await field(label)).getControl(MatDatepickerInputHarness);
  if (input === null) {
    throw new Error(`No date input in the field "${label}".`);
  }
  await input.setValue(text);
}

async function pick(label: string, option: string): Promise<void> {
  const select = await (await field(label)).getControl(MatSelectHarness);
  if (select === null) {
    throw new Error(`No select in the field "${label}".`);
  }
  await select.clickOptions({ text: option });
}

// Fills every always-visible required field with a valid value; status and trial are left alone.
async function fillValidForm(overrides: Partial<FormInput> = {}): Promise<void> {
  const input = { ...VALID_INPUT, ...overrides };
  if (input.name !== null) {
    await typeInto(NAME, input.name);
  }
  if (input.category !== null) {
    await pick(CATEGORY_FIELD, input.category);
  }
  if (input.amount !== null) {
    await typeInto(AMOUNT, input.amount);
  }
  if (input.paymentMethod !== null) {
    await pick(PAYMENT_METHOD, input.paymentMethod);
  }
  if (input.nextBillingDate !== null) {
    await typeDate(NEXT_BILLING, input.nextBillingDate);
  }
}

async function clickButton(text: string): Promise<void> {
  await (await loader.getHarness(MatButtonHarness.with({ text }))).click();
}

async function save(): Promise<void> {
  await clickButton(SAVE);
}

// The single POST /subscriptions the save sent, answered so that verify() passes.
function expectSavedBody(): CreateSubscriptionRequest {
  const request = httpTesting.expectOne({ method: 'POST', url: SUBSCRIPTIONS_URL });
  const body = request.request.body as CreateSubscriptionRequest;
  request.flush(SAVED);
  return body;
}

function expectNothingSaved(): void {
  httpTesting.expectNone({ method: 'POST', url: SUBSCRIPTIONS_URL });
}

// A filled form also asks for the budget forecast (S-19); the tests of other behaviour leave those
// reads unanswered, so they are dropped here. The forecast tests answer every read they expect.
afterEach(() => {
  const http = TestBed.inject(HttpTestingController);
  http.match(isForecast);
  http.verify();
});

describe('SubscriptionForm conditional fields and field errors', () => {
  it('shows the error of an empty own category name after a save attempt', async () => {
    await createLoadedForm();
    await fillValidForm({ category: ADD_OWN_CATEGORY });

    await save();

    expectNothingSaved();
    expect(await (await field(NEW_CATEGORY_NAME)).hasErrors()).toBe(true);
    expect(await (await field(CATEGORY_FIELD)).hasErrors()).toBe(true);
  });

  it('shows the trial end field exactly while the status is a trial', async () => {
    await createLoadedForm();

    expect(await fieldCount(TRIAL_END)).toBe(0);

    await pick(STATUS, 'Trial');
    expect(await fieldCount(TRIAL_END)).toBe(1);

    await pick(STATUS, 'Aktywna');
    expect(await fieldCount(TRIAL_END)).toBe(0);
  });

  it('saves an active subscription without the hidden trial end field', async () => {
    await createLoadedForm();
    await fillValidForm();

    await save();

    expect(expectSavedBody()).toEqual(BODY);
  });

  it('does not send a trial end typed before the status changed away from a trial', async () => {
    await createLoadedForm();
    await pick(STATUS, 'Trial');
    await typeDate(TRIAL_END, '01.01.2027');
    await pick(STATUS, 'Aktywna');
    await fillValidForm();

    await save();

    expect(expectSavedBody()).toEqual(BODY);
  });

  describe('a trial', () => {
    it('is not saved without its end, and the trial end field shows an error', async () => {
      await createLoadedForm();
      await pick(STATUS, 'Trial');
      await fillValidForm();

      await save();

      expectNothingSaved();
      expect(await (await field(TRIAL_END)).hasErrors()).toBe(true);
    });

    it('is not saved with billing before the trial ends, and billing shows an error', async () => {
      await createLoadedForm();
      await pick(STATUS, 'Trial');
      await typeDate(TRIAL_END, '10.01.2027');
      await fillValidForm({ nextBillingDate: '09.01.2027' });

      await save();

      expectNothingSaved();
      expect(await (await field(NEXT_BILLING)).hasErrors()).toBe(true);
    });

    it('is saved with billing on the day the trial ends', async () => {
      await createLoadedForm();
      await pick(STATUS, 'Trial');
      await typeDate(TRIAL_END, '10.01.2027');
      await fillValidForm({ nextBillingDate: '10.01.2027' });

      await save();

      expect(expectSavedBody()).toEqual({
        ...BODY,
        status: 'trial',
        trialEndDate: '2027-01-10',
        nextBillingDate: '2027-01-10',
      });
    });
  });

  it('shows the own category name field exactly while "Dodaj własną…" is picked', async () => {
    await createLoadedForm();

    expect(await fieldCount(NEW_CATEGORY_NAME)).toBe(0);

    await pick(CATEGORY_FIELD, ADD_OWN_CATEGORY);
    expect(await fieldCount(NEW_CATEGORY_NAME)).toBe(1);

    await pick(CATEGORY_FIELD, CATEGORY.name);
    expect(await fieldCount(NEW_CATEGORY_NAME)).toBe(0);
  });

  it('saves after "Dodaj własną…" was picked and left, with the category name empty', async () => {
    await createLoadedForm();
    await pick(CATEGORY_FIELD, ADD_OWN_CATEGORY);
    await pick(CATEGORY_FIELD, CATEGORY.name);
    await fillValidForm({ category: null });

    await save();

    expect(expectSavedBody()).toEqual(BODY);
  });

  describe('adding an own category', () => {
    it('creates the trimmed name, reloads the list and saves with the new category', async () => {
      await createLoadedForm();
      await pick(CATEGORY_FIELD, ADD_OWN_CATEGORY);
      await typeInto(NEW_CATEGORY_NAME, '  Muzyka  ');

      await clickButton('Dodaj');

      const created = httpTesting.expectOne({ method: 'POST', url: CATEGORIES_URL });
      expect(created.request.body).toEqual({ name: 'Muzyka' });
      created.flush(OWN_CATEGORY);
      httpTesting.expectOne({ method: 'GET', url: CATEGORIES_URL }).flush([CATEGORY, OWN_CATEGORY]);
      await fixture.whenStable();

      expect(await fieldCount(NEW_CATEGORY_NAME)).toBe(0);

      await fillValidForm({ category: null });
      await save();

      expect(expectSavedBody()).toEqual({ ...BODY, categoryId: OWN_CATEGORY.id });
    });

    it('keeps the name field with an error when the name already exists', async () => {
      await createLoadedForm();
      await pick(CATEGORY_FIELD, ADD_OWN_CATEGORY);
      await typeInto(NEW_CATEGORY_NAME, 'Rozrywka');

      await clickButton('Dodaj');

      httpTesting
        .expectOne({ method: 'POST', url: CATEGORIES_URL })
        .flush({ message: 'Category already exists' }, { status: 409, statusText: 'Conflict' });
      await fixture.whenStable();

      httpTesting.expectNone({ method: 'GET', url: CATEGORIES_URL });
      expect(await fieldCount(NEW_CATEGORY_NAME)).toBe(1);
      expect(await (await field(NEW_CATEGORY_NAME)).hasErrors()).toBe(true);
      expect(report).not.toHaveBeenCalled();
    });

    it('shows an alert and reports the error when the category cannot be created', async () => {
      await createLoadedForm();
      await pick(CATEGORY_FIELD, ADD_OWN_CATEGORY);
      await typeInto(NEW_CATEGORY_NAME, 'Muzyka');

      await clickButton('Dodaj');

      httpTesting
        .expectOne({ method: 'POST', url: CATEGORIES_URL })
        .flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
      await fixture.whenStable();

      expect((fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]').length).toBe(
        1,
      );
      expect(report).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith('SubscriptionForm', expect.anything());
    });

    it('keeps the created category and reports the error when the list cannot be reloaded', async () => {
      await createLoadedForm();
      await pick(CATEGORY_FIELD, ADD_OWN_CATEGORY);
      await typeInto(NEW_CATEGORY_NAME, 'Muzyka');

      await clickButton('Dodaj');

      httpTesting.expectOne({ method: 'POST', url: CATEGORIES_URL }).flush(OWN_CATEGORY);
      httpTesting
        .expectOne({ method: 'GET', url: CATEGORIES_URL })
        .error(new ProgressEvent('error'));
      await fixture.whenStable();

      expect(await fieldCount(NEW_CATEGORY_NAME)).toBe(0);
      expect(report).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith('SubscriptionForm', expect.anything());
    });
  });

  it('shows an alert when the categories cannot be loaded', async () => {
    await createForm();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelectorAll('[role="alert"]').length).toBe(0);

    httpTesting
      .expectOne({ method: 'GET', url: CATEGORIES_URL })
      .flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    await fixture.whenStable();

    expect(host.querySelectorAll('[role="alert"]').length).toBe(1);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('SubscriptionForm', expect.anything());
  });

  it('shows an alert and reports the error when the save fails', async () => {
    await createLoadedForm();
    await fillValidForm();
    await save();

    httpTesting
      .expectOne({ method: 'POST', url: SUBSCRIPTIONS_URL })
      .flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    await fixture.whenStable();

    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]').length).toBe(
      1,
    );
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('SubscriptionForm', expect.anything());
  });

  // 400 unusable_category (backend UnusableCategoryResponse): the chosen category was deleted, e.g.
  // in another tab. The list is read again and the category field, now empty, has an error; the
  // general notice is not shown and nothing is reported (a recognised answer).
  it('reads the categories again and clears the category when the API says it is gone', async () => {
    await createLoadedForm();
    await fillValidForm();
    await save();

    httpTesting.expectOne({ method: 'POST', url: SUBSCRIPTIONS_URL }).flush(
      {
        statusCode: 400,
        code: 'unusable_category',
        message: 'categoryId does not name a usable category',
        error: 'Bad Request',
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await fixture.whenStable();
    httpTesting.expectOne({ method: 'GET', url: CATEGORIES_URL }).flush([OWN_CATEGORY]);
    await fixture.whenStable();

    const category = await field(CATEGORY_FIELD);
    expect(await category.hasErrors()).toBe(true);
    const select = await category.getControl(MatSelectHarness);
    expect(await select?.getValueText()).toBe('');
    await select?.open();
    expect((await select?.getOptions())?.length).toBe(2);
    await select?.close();
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]').length).toBe(
      0,
    );
    expect(report).not.toHaveBeenCalled();

    // A new pick clears the error and the form saves again.
    await pick(CATEGORY_FIELD, OWN_CATEGORY.name);
    expect(await (await field(CATEGORY_FIELD)).hasErrors()).toBe(false);
    await save();
    expect(expectSavedBody()).toEqual({ ...BODY, categoryId: OWN_CATEGORY.id });
  });

  it('keeps the general notice for another 400, without reading the categories again', async () => {
    await createLoadedForm();
    await fillValidForm();
    await save();

    httpTesting
      .expectOne({ method: 'POST', url: SUBSCRIPTIONS_URL })
      .flush(
        { statusCode: 400, message: ['amount must not be greater than 99999.99'] },
        { status: 400, statusText: 'Bad Request' },
      );
    await fixture.whenStable();

    httpTesting.expectNone({ method: 'GET', url: CATEGORIES_URL });
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]').length).toBe(
      1,
    );
    expect(await (await field(CATEGORY_FIELD)).hasErrors()).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });

  it('should create with its template rendered', async () => {
    await createLoadedForm();

    expect(fixture.componentInstance).toBeTruthy();
    expect(await fieldCount(NAME)).toBe(1);
  });
});

// The oracle is the API contract (amount as a number, dates as calendar days YYYY-MM-DD) and the
// calendar (2028 is a leap year, 2027 is not). These rows only prove that the form has the parsers
// and the Polish date adapter wired in and that their result reaches the request body; the other
// parsing cases are in subscription-request.spec.ts and the shared parser specs.
describe('SubscriptionForm typed text in the POST /subscriptions body', () => {
  // Values typed into the fields; a trial end also switches the status to a trial.
  interface TypedInput {
    amount?: string;
    nextBillingDate?: string;
    trialEndDate?: string;
  }

  it.each<[string, TypedInput, CreateSubscriptionRequest]>([
    ['an amount with a decimal comma', { amount: '12,99' }, { ...BODY, amount: 12.99 }],
    ['an amount with a space between thousands', { amount: '1 299,00' }, { ...BODY, amount: 1299 }],
    [
      'an amount with a no-break space between thousands',
      { amount: '1\u00A0299,00' },
      { ...BODY, amount: 1299 },
    ],
    // Day 5, month 1: without the Polish date adapter it would be read as 1 May.
    [
      'a billing date as day.month.year',
      { nextBillingDate: '05.01.2027' },
      { ...BODY, nextBillingDate: '2027-01-05' },
    ],
    [
      'a billing date on 29 February of a leap year',
      { nextBillingDate: '29.02.2028' },
      { ...BODY, nextBillingDate: '2028-02-29' },
    ],
    [
      'a trial ending on the billing day',
      { trialEndDate: '05.01.2027', nextBillingDate: '05.01.2027' },
      { ...BODY, status: 'trial', trialEndDate: '2027-01-05', nextBillingDate: '2027-01-05' },
    ],
  ])('sends %s as typed', async (_, typed, body) => {
    await createLoadedForm();
    if (typed.trialEndDate !== undefined) {
      await pick(STATUS, 'Trial');
      await typeDate(TRIAL_END, typed.trialEndDate);
    }
    await fillValidForm({
      amount: typed.amount ?? VALID_INPUT.amount,
      nextBillingDate: typed.nextBillingDate ?? VALID_INPUT.nextBillingDate,
    });

    await save();

    expect(expectSavedBody()).toEqual(body);
  });

  it.each<[string, string, Partial<FormInput>]>([
    ['an amount with three decimal places', AMOUNT, { amount: '12,999' }],
    ['29 February of a common year', NEXT_BILLING, { nextBillingDate: '29.02.2027' }],
    ['31 February', NEXT_BILLING, { nextBillingDate: '31.02.2027' }],
  ])('does not save %s and shows the field error', async (_, label, typed) => {
    await createLoadedForm();
    await fillValidForm(typed);

    await save();

    expectNothingSaved();
    expect(await (await field(label)).hasErrors()).toBe(true);
  });
});

// The oracle is the API contract of GET and PUT /subscriptions/:id (subscription.types.ts): the form
// shows what the API gave (the amount the Polish way, the days as dd.mm.rrrr) and saves the whole
// body of CreateSubscriptionRequest back with PUT, never with POST. A 404 means the subscription is
// gone, which is not a save.
describe('SubscriptionForm editing a subscription', () => {
  const SUBSCRIPTION_URL = `${SUBSCRIPTIONS_URL}/${SAVED.id}`;
  const SAVE_CHANGES = 'Zapisz zmiany';

  const TRIAL: Subscription = {
    ...SAVED,
    status: 'trial',
    trialEndDate: '2027-01-05',
    nextBillingDate: '2027-01-06',
  };

  async function inputValue(label: string): Promise<string> {
    const input = await (await field(label)).getControl(MatInputHarness);
    if (input === null) {
      throw new Error(`No text input in the field "${label}".`);
    }
    return input.getValue();
  }

  async function selectedText(label: string): Promise<string> {
    const select = await (await field(label)).getControl(MatSelectHarness);
    if (select === null) {
      throw new Error(`No select in the field "${label}".`);
    }
    return select.getValueText();
  }

  // The single PUT /subscriptions/:id the save sent, answered with `answer`.
  function expectUpdatedBody(answer: Subscription = SAVED): CreateSubscriptionRequest {
    const request = httpTesting.expectOne({ method: 'PUT', url: SUBSCRIPTION_URL });
    const body = request.request.body as CreateSubscriptionRequest;
    request.flush(answer);
    return body;
  }

  it('shows the data of the subscription', async () => {
    await createLoadedForm(SAVED);

    expect(await inputValue(NAME)).toBe('Netflix');
    expect(await selectedText(CATEGORY_FIELD)).toBe(CATEGORY.name);
    expect(await inputValue(AMOUNT)).toBe('43,00');
    expect(await selectedText(PAYMENT_METHOD)).toBe('BLIK');
    expect(await selectedText(STATUS)).toBe('Aktywna');
    expect(await inputValue(NEXT_BILLING)).toBe('05.01.2027');
    expect(await fieldCount(TRIAL_END)).toBe(0);
  });

  it('shows the end of a trial in its own field', async () => {
    await createLoadedForm(TRIAL);

    expect(await fieldCount(TRIAL_END)).toBe(1);
    expect(await inputValue(TRIAL_END)).toBe('05.01.2027');
    expect(await inputValue(NEXT_BILLING)).toBe('06.01.2027');
  });

  it('saves an untouched form with PUT and the whole body, and emits the saved subscription', async () => {
    await createLoadedForm(SAVED);
    const saved = vi.fn();
    fixture.componentInstance.saved.subscribe(saved);

    await clickButton(SAVE_CHANGES);

    expectNothingSaved();
    expect(expectUpdatedBody()).toEqual(BODY);
    expect(saved).toHaveBeenCalledWith(SAVED);
  });

  it('saves an untouched trial with its end', async () => {
    await createLoadedForm(TRIAL);

    await clickButton(SAVE_CHANGES);

    expect(expectUpdatedBody(TRIAL)).toEqual({
      ...BODY,
      status: 'trial',
      trialEndDate: '2027-01-05',
      nextBillingDate: '2027-01-06',
    });
  });

  it('saves a trial turned active without the end of the trial', async () => {
    await createLoadedForm(TRIAL);

    await pick(STATUS, 'Aktywna');
    await clickButton(SAVE_CHANGES);

    expect(expectUpdatedBody()).toEqual({ ...BODY, nextBillingDate: '2027-01-06' });
  });

  it('emits missing, not saved, when the subscription is gone', async () => {
    await createLoadedForm(SAVED);
    const saved = vi.fn();
    const missing = vi.fn();
    fixture.componentInstance.saved.subscribe(saved);
    fixture.componentInstance.missing.subscribe(missing);

    await clickButton(SAVE_CHANGES);
    httpTesting
      .expectOne({ method: 'PUT', url: SUBSCRIPTION_URL })
      .flush({ message: 'Not Found' }, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();

    expect(missing).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]').length).toBe(
      0,
    );
  });

  it('has no "Zapisz subskrypcję" button while editing', async () => {
    await createLoadedForm(SAVED);

    expect(await loader.getAllHarnesses(MatButtonHarness.with({ text: SAVE }))).toHaveLength(0);
  });

  it('emits cancelled on "Anuluj" and sends nothing, even with a changed field', async () => {
    await createLoadedForm(SAVED);
    const cancelled = vi.fn();
    const saved = vi.fn();
    fixture.componentInstance.cancelled.subscribe(cancelled);
    fixture.componentInstance.saved.subscribe(saved);

    await typeInto(NAME, 'Netflix Premium');
    await clickButton('Anuluj');

    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
    httpTesting.expectNone({ method: 'PUT', url: SUBSCRIPTION_URL });
    expectNothingSaved();
  });
});

describe('SubscriptionForm adding a subscription', () => {
  it('has no "Anuluj" button', async () => {
    await createLoadedForm();

    expect(await loader.getAllHarnesses(MatButtonHarness.with({ text: 'Anuluj' }))).toHaveLength(0);
  });
});

// The oracle is the S-19 plan (phase 4): with a category and a valid amount the form asks GET
// /subscriptions/forecast after a pause and shows the state of each limit after the save, orange
// from 80% up to exactly the limit, red above it; it never blocks the save.
describe('SubscriptionForm budget forecast', () => {
  const OVERALL_REACHED = {
    limit: '200.00',
    monthlyAfter: '200.00',
    alert: 'reached',
    overBy: '0.00',
  } as const;
  const CATEGORY_EXCEEDED = {
    limit: '40.00',
    monthlyAfter: '43.00',
    alert: 'exceeded',
    overBy: '3.00',
  } as const;

  // Lets the debounce timer fire and the form render what came back.
  async function settle(ms = 0): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await fixture.whenStable();
  }

  // The latest forecast read; earlier ones were cancelled by a newer value.
  function lastForecast() {
    const requests = httpTesting.match(isForecast);
    expect(requests.length).toBeGreaterThan(0);
    return requests[requests.length - 1];
  }

  function paramsOf(request: ReturnType<typeof lastForecast>): Record<string, string | null> {
    const params = request.request.params;
    return Object.fromEntries(params.keys().map((key) => [key, params.get(key)]));
  }

  function notes(): { level: string | null; text: string }[] {
    const host = fixture.nativeElement as HTMLElement;
    return Array.from(host.querySelectorAll('.form__forecast'), (note) => ({
      level: note.getAttribute('data-warning'),
      // Runs of spaces and line breaks become one space; the non-breaking space before "zł" stays.
      text: (note.textContent ?? '').replace(/[^\S ]+/g, ' ').trim(),
    }));
  }

  it('asks nothing without a category or with an amount that is not valid', async () => {
    await createLoadedForm(null, 0);

    await typeInto(AMOUNT, '43,00');
    await settle();
    httpTesting.expectNone(isForecast);

    await pick(CATEGORY_FIELD, CATEGORY.name);
    await typeInto(AMOUNT, 'abc');
    await settle();
    httpTesting.expectNone(isForecast);
  });

  it('asks once after the pause, with the fields of the form', async () => {
    await createLoadedForm(null, 50);
    await pick(CATEGORY_FIELD, CATEGORY.name);
    await typeInto(AMOUNT, '43,00');

    httpTesting.expectNone(isForecast);
    await settle(80);

    const request = httpTesting.expectOne(isForecast);
    expect(paramsOf(request)).toStrictEqual({
      categoryId: CATEGORY.id,
      amount: '43.00',
      billingCycle: 'monthly',
      status: 'active',
    });
    request.flush({ overall: null, category: null });
  });

  it('sends one read for several changes inside the pause, with the latest values', async () => {
    await createLoadedForm(null, 300);
    await pick(CATEGORY_FIELD, CATEGORY.name);
    await typeInto(AMOUNT, '43,00');
    await typeInto(AMOUNT, '44,00');
    await typeInto(AMOUNT, '45,00');
    await settle(400);

    const requests = httpTesting.match(isForecast);
    expect(requests).toHaveLength(1);
    expect(paramsOf(requests[0])['amount']).toBe('45.00');
    requests[0].flush({ overall: null, category: null });
  });

  it('shows the overall limit in orange and the category limit in red, in that order', async () => {
    await createLoadedForm(null, 0);
    await pick(CATEGORY_FIELD, CATEGORY.name);
    await typeInto(AMOUNT, '43,00');
    await settle();

    lastForecast().flush({ overall: OVERALL_REACHED, category: CATEGORY_EXCEEDED });
    await settle();

    expect(notes()).toEqual([
      {
        level: 'reached',
        text: 'Po zapisie wykorzystasz 100% limitu całościowego (200,00 z 200,00 zł).',
      },
      {
        level: 'exceeded',
        text: 'Po zapisie przekroczysz limit kategorii Rozrywka o 3,00 zł (43,00 z 40,00 zł).',
      },
    ]);
    const region = (fixture.nativeElement as HTMLElement).querySelector('[role="status"]');
    expect(region?.querySelectorAll('.form__forecast')).toHaveLength(2);
  });

  // S-20. The oracle is the plan: above the account's alarm threshold, yet within the limit, the
  // note is red and names the threshold of the answer.
  it('shows the alarm threshold of the answer in red', async () => {
    await createLoadedForm(null, 0);
    await pick(CATEGORY_FIELD, CATEGORY.name);
    await typeInto(AMOUNT, '43,00');
    await settle();

    lastForecast().flush({
      overall: { limit: '100.00', monthlyAfter: '95.00', alert: 'alarm', overBy: '0.00' },
      category: { limit: '200.00', monthlyAfter: '185.01', alert: 'alarm', overBy: '0.00' },
      budgetWarningPercent: '60.00',
      budgetAlarmPercent: '92.50',
    });
    await settle();

    expect(notes()).toEqual([
      {
        level: 'exceeded',
        text: 'Po zapisie przekroczysz próg alarmowy (92,5%) limitu całościowego: wykorzystasz 95% (95,00 z 100,00 zł).',
      },
      {
        level: 'exceeded',
        text: 'Po zapisie przekroczysz próg alarmowy (92,5%) limitu kategorii Rozrywka: wykorzystasz 92,51% (185,01 z 200,00 zł).',
      },
    ]);
  });

  it('shows nothing below the warning threshold of a limit', async () => {
    await createLoadedForm(null, 0);
    await pick(CATEGORY_FIELD, CATEGORY.name);
    await typeInto(AMOUNT, '43,00');
    await settle();

    lastForecast().flush({
      overall: { limit: '200.00', monthlyAfter: '43.00', alert: 'none', overBy: '0.00' },
      category: null,
    });
    await settle();

    expect(notes()).toEqual([]);
  });

  it('asks for the edited subscription right away, with its id', async () => {
    // A pause far longer than the test: the first forecast of an opened edit does not wait for it.
    await createLoadedForm(SAVED, 60_000);
    await settle();

    const request = lastForecast();
    expect(paramsOf(request)).toStrictEqual({
      categoryId: CATEGORY.id,
      amount: '43.00',
      billingCycle: 'monthly',
      status: 'active',
      subscriptionId: SAVED.id,
    });
    request.flush({ overall: null, category: CATEGORY_EXCEEDED });
    await settle();
    expect(notes().map((note) => note.level)).toEqual(['exceeded']);
  });

  it('drops an older read when a field changes and keeps the newer answer', async () => {
    await createLoadedForm(null, 0);
    await pick(CATEGORY_FIELD, CATEGORY.name);
    await typeInto(AMOUNT, '43,00');
    await settle();
    const older = lastForecast();

    await typeInto(AMOUNT, '50,00');
    await settle();

    expect(older.cancelled).toBe(true);
    const newer = lastForecast();
    expect(paramsOf(newer)['amount']).toBe('50.00');
    newer.flush({ overall: null, category: null });
  });

  it('reports a failed read, shows no forecast and still saves', async () => {
    await createLoadedForm(null, 0);
    await fillValidForm();
    await settle();

    lastForecast().flush(null, { status: 500, statusText: 'Server Error' });
    await settle();

    expect(notes()).toEqual([]);
    expect(report).toHaveBeenCalledWith('SubscriptionForm', expect.anything());
    await save();
    expect(expectSavedBody()).toEqual(BODY);
  });
});

import { HttpErrorResponse } from '@angular/common/http';
import {
  booleanAttribute,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  InjectionToken,
  input,
  LOCALE_ID,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE, MatOption } from '@angular/material/core';
import {
  MatDatepicker,
  MatDatepickerInput,
  MatDatepickerIntl,
  MatDatepickerToggle,
} from '@angular/material/datepicker';
import { MatError, MatFormField, MatLabel, MatSuffix } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect } from '@angular/material/select';
import {
  catchError,
  distinctUntilChanged,
  map,
  merge,
  of,
  startWith,
  switchMap,
  timer,
} from 'rxjs';
import { ErrorReporter } from '../../shared/error-reporter';
import { FORM_FIELD_DEFAULTS } from '../../shared/form-field-defaults';
import { PL_DATE_FORMATS, PlDateAdapter } from '../../shared/pl-date-adapter';
import { PlDatepickerIntl } from '../../shared/pl-datepicker-intl';
import { notBeforeDate } from '../../shared/validation/not-before-date';
import { trimmedRequired } from '../../shared/validation/trimmed-required';
import { DuplicateWarningIcon } from '../duplicate-warning-icon/duplicate-warning-icon';
import {
  BILLING_CYCLE_LABELS,
  forecastNote,
  PAYMENT_METHOD_LABELS,
  STATUS_LABELS,
} from '../subscription-labels';
import { toCreateSubscriptionRequest, toSubscriptionFormValue } from '../subscription-request';
import { amountValidator, parseAmount } from '../subscription-validators';
import {
  BillingCycle,
  BudgetForecast,
  BudgetForecastQuery,
  Category,
  CATEGORY_NAME_MAX_LENGTH,
  CreateSubscriptionRequest,
  PaymentMethod,
  Subscription,
  SUBSCRIPTION_NAME_MAX_LENGTH,
  SubscriptionStatus,
} from '../subscription.types';
import { SubscriptionsService } from '../subscriptions.service';
import { isUnusableCategory } from '../unusable-category';

type SaveState = 'idle' | 'sending' | 'invalid' | 'unavailable';

// The value of the "Dodaj własną…" option; category ids are UUIDs, so it cannot clash.
const NEW_CATEGORY = 'new';

// While “Dodaj własną…” is selected, no category is chosen yet.
const notNewCategory = (control: AbstractControl<string>): ValidationErrors | null =>
  control.value === NEW_CATEGORY ? { required: true } : null;

// S-19: the pause after the last change of a field before the budget forecast is asked for, so
// typing an amount sends one read, not one per key. A token, so tests can shorten it.
export const FORECAST_DEBOUNCE_MS = new InjectionToken<number>('FORECAST_DEBOUNCE_MS', {
  factory: () => 400,
});

// The forecast of a query, kept with the query so the note can name its category.
interface ForecastState {
  query: BudgetForecastQuery;
  forecast: BudgetForecast;
}

const sameQuery = (a: BudgetForecastQuery | null, b: BudgetForecastQuery | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const keysOf = <K extends string>(labels: Record<K, string>): K[] => Object.keys(labels) as K[];

// The FR-004 form, in the field order of F2-Lista: the panel on /subscriptions uses it at every
// width (a column, a drawer or the phone's full view). It saves the subscription itself (a new one,
// or the one in `subscription`) and emits it once the API has accepted it. The edited subscription
// is read once, on init: the panel creates a new form for every subscription it edits.
@Component({
  selector: 'app-subscription-form',
  imports: [
    MatButton,
    MatButtonToggle,
    MatButtonToggleGroup,
    DuplicateWarningIcon,
    MatDatepicker,
    MatDatepickerInput,
    MatDatepickerToggle,
    MatError,
    MatFormField,
    MatInput,
    MatLabel,
    MatOption,
    MatSelect,
    MatSuffix,
    ReactiveFormsModule,
  ],
  // Datepickers in Polish, typed as dd.mm.rrrr. Provided here, not in app.config.ts: the only
  // datepickers are in this form, and a root import of @angular/material/core would move about
  // 35 kB into the initial bundle. provideNativeDateAdapter() always provides NativeDateAdapter
  // itself, so the subclass is provided directly.
  providers: [
    FORM_FIELD_DEFAULTS,
    { provide: DateAdapter, useClass: PlDateAdapter },
    { provide: MAT_DATE_LOCALE, useValue: 'pl-PL' },
    { provide: MAT_DATE_FORMATS, useValue: PL_DATE_FORMATS },
    { provide: MatDatepickerIntl, useClass: PlDatepickerIntl },
  ],
  templateUrl: './subscription-form.html',
  styleUrl: './subscription-form.scss',
})
export class SubscriptionForm implements OnInit {
  // The save button sticks to the bottom of the screen (the phone add view, F2-Tel-Dodawanie).
  readonly stickyActions = input(false, { transform: booleanAttribute });
  // The subscription being edited; null adds a new one.
  readonly subscription = input<Subscription | null>(null);
  readonly saved = output<Subscription>();
  // The edited subscription is gone (404), e.g. deleted in another tab.
  readonly missing = output<void>();
  // "Anuluj" while editing: the panel closes without saving.
  readonly cancelled = output<void>();

  private readonly subscriptions = inject(SubscriptionsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly reporter = inject(ErrorReporter);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly locale = inject(LOCALE_ID);
  private readonly forecastDebounceMs = inject(FORECAST_DEBOUNCE_MS);
  private readonly categorySelect = viewChild.required<MatSelect>('categorySelect');

  // Declared before the group: the next-billing validator reads them while the group is built.
  private readonly status = this.fb.control<SubscriptionStatus>('active');
  private readonly trialEndDate = this.fb.control<Date | null>(
    { value: null, disabled: true },
    Validators.required,
  );

  protected readonly form = this.fb.group({
    name: ['', trimmedRequired],
    categoryId: ['', [Validators.required, notNewCategory]],
    amount: ['', amountValidator],
    billingCycle: this.fb.control<BillingCycle>('monthly'),
    paymentMethod: this.fb.control<PaymentMethod | ''>('', Validators.required),
    status: this.status,
    // Only a trial has it; the control is disabled (not validated, not sent) otherwise.
    trialEndDate: this.trialEndDate,
    // For a trial the first payment cannot come before the trial ends (as in the API).
    nextBillingDate: this.fb.control<Date | null>(null, [
      Validators.required,
      notBeforeDate(() => (this.status.value === 'trial' ? this.trialEndDate.value : null)),
    ]),
  });
  protected readonly categoryName = this.fb.control('', trimmedRequired);

  protected readonly categories = signal<Category[]>([]);
  protected readonly categoriesFailed = signal(false);
  protected readonly addingCategory = signal(false);
  protected readonly categoryFailed = signal(false);
  protected readonly state = signal<SaveState>('idle');
  // A save is in flight: the panel keeps the form open until it answers.
  readonly sending = computed(() => this.state() === 'sending');

  private readonly statusValue = toSignal(this.status.valueChanges, {
    initialValue: this.status.value,
  });
  protected readonly isTrial = computed(() => this.statusValue() === 'trial');
  private readonly categoryValue = toSignal(this.form.controls.categoryId.valueChanges, {
    initialValue: this.form.controls.categoryId.value,
  });
  protected readonly addingOwnCategory = computed(() => this.categoryValue() === NEW_CATEGORY);

  // S-19: the state of the limits after the save, null while the fields are incomplete, before
  // the first answer or after a failed read.
  private readonly forecastState = signal<ForecastState | null>(null);
  // The overall limit first, then the category limit; nothing below the account's warning
  // threshold of a limit. S-20: the alarm threshold of the answer names the threshold a save goes
  // over.
  protected readonly forecastNotes = computed(() => {
    const state = this.forecastState();
    if (state === null) {
      return [];
    }
    const { overall, category, budgetAlarmPercent } = state.forecast;
    const categoryName =
      this.categories().find((item) => item.id === state.query.categoryId)?.name ??
      this.subscription()?.category.name ??
      null;
    return [
      overall === null
        ? null
        : forecastNote('overall', overall, null, budgetAlarmPercent, this.locale),
      category === null
        ? null
        : forecastNote('category', category, categoryName, budgetAlarmPercent, this.locale),
    ].filter((note) => note !== null);
  });

  protected readonly newCategory = NEW_CATEGORY;
  protected readonly nameMaxLength = SUBSCRIPTION_NAME_MAX_LENGTH;
  protected readonly categoryNameMaxLength = CATEGORY_NAME_MAX_LENGTH;
  protected readonly cycles = keysOf(BILLING_CYCLE_LABELS);
  protected readonly cycleLabels = BILLING_CYCLE_LABELS;
  protected readonly paymentMethods = keysOf(PAYMENT_METHOD_LABELS);
  protected readonly paymentLabels = PAYMENT_METHOD_LABELS;
  protected readonly statuses = keysOf(STATUS_LABELS);
  protected readonly statusLabels = STATUS_LABELS;

  constructor() {
    this.status.valueChanges.pipe(takeUntilDestroyed()).subscribe((status) => {
      if (status === 'trial') {
        this.trialEndDate.enable();
      } else {
        this.trialEndDate.disable();
      }
    });
    // The billing date's rule depends on the status and the end of the trial.
    merge(this.status.valueChanges, this.trialEndDate.valueChanges)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.form.controls.nextBillingDate.updateValueAndValidity());
    // S-19: the budget forecast follows the fields that change the sums. Incomplete fields clear it
    // at once; otherwise one read after the pause, a newer value cancels an older read, and a
    // failure is reported and shows nothing (no retry). It never touches the save. The first
    // complete query of an edited subscription (its saved values, set in ngOnInit) goes at once:
    // nobody is typing yet.
    let asked = false;
    this.form.valueChanges
      .pipe(
        startWith(null),
        map(() => this.forecastQuery()),
        distinctUntilChanged(sameQuery),
        switchMap((query) => {
          if (query === null) {
            return of(null);
          }
          const pause = !asked && this.subscription() !== null ? 0 : this.forecastDebounceMs;
          asked = true;
          return timer(pause).pipe(
            switchMap(() => this.subscriptions.forecast(query)),
            map((forecast) => ({ query, forecast })),
            // Every failure is reported, a 400 too: the form only asks with fields its own
            // validators accept, so a 400 means they no longer match the API's.
            catchError((error: unknown) => {
              this.reporter.report('SubscriptionForm', error);
              return of(null);
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.forecastState.set(state));
  }

  ngOnInit(): void {
    const subscription = this.subscription();
    if (subscription !== null) {
      // Before the first render, and with valueChanges: a trial status enables its end date.
      this.form.setValue(toSubscriptionFormValue(subscription));
    }
    this.loadCategories();
  }

  protected loadCategories(): void {
    this.categoriesFailed.set(false);
    this.subscriptions
      .categories()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (categories) => this.categories.set(categories),
        error: (error: unknown) => {
          this.reporter.report('SubscriptionForm', error);
          this.categoriesFailed.set(true);
        },
      });
  }

  // Enter in the category name adds the category instead of submitting the whole form.
  protected onCategoryEnter(event: Event): void {
    event.preventDefault();
    this.addCategory();
  }

  protected addCategory(): void {
    this.categoryName.markAsTouched();
    if (this.categoryName.invalid || this.addingCategory()) {
      return;
    }

    this.addingCategory.set(true);
    this.categoryFailed.set(false);
    this.subscriptions
      .createCategory({ name: this.categoryName.value.trim() })
      .pipe(
        // The list is read again for the API's order; without it the new category goes last.
        switchMap((created) =>
          this.subscriptions.categories().pipe(
            catchError((error: unknown) => {
              this.reporter.report('SubscriptionForm', error);
              return of([...this.categories(), created]);
            }),
            map((categories) => ({ created, categories })),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ created, categories }) => {
          this.addingCategory.set(false);
          this.categories.set(categories);
          this.categoriesFailed.set(false);
          this.categoryName.reset();
          // Only if "Dodaj własną…" is still chosen: a category picked while the request was in
          // flight is the user's choice and stays.
          if (this.form.controls.categoryId.value === NEW_CATEGORY) {
            this.form.controls.categoryId.setValue(created.id);
            // The name field disappears with the option; focus stays on the category.
            this.categorySelect().focus();
          }
        },
        error: (error: HttpErrorResponse) => {
          this.addingCategory.set(false);
          if (error.status === 409) {
            this.categoryName.setErrors({ conflict: true });
          } else {
            this.reporter.report('SubscriptionForm', error);
            this.categoryFailed.set(true);
          }
        },
      });
  }

  protected submit(): void {
    if (this.state() === 'sending') {
      return;
    }
    this.form.markAllAsTouched();
    const request = this.request();
    if (request === null) {
      this.focusFirstInvalid();
      return;
    }

    const edited = this.subscription();
    this.state.set('sending');
    (edited === null
      ? this.subscriptions.create(request)
      : this.subscriptions.update(edited.id, request)
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (subscription) => {
          this.state.set('idle');
          this.saved.emit(subscription);
        },
        error: (error: HttpErrorResponse) => {
          if (edited !== null && error.status === 404) {
            this.state.set('idle');
            this.missing.emit();
            return;
          }
          if (isUnusableCategory(error)) {
            this.state.set('idle');
            this.refuseDeletedCategory();
            return;
          }
          if (error.status === 400) {
            this.state.set('invalid');
            return;
          }
          this.reporter.report('SubscriptionForm', error);
          this.state.set('unavailable');
        },
      });
  }

  // The chosen category is gone (e.g. deleted in another tab): the list is read again, the choice
  // is cleared and the field says why. Set after the value, which would otherwise validate the
  // field again and drop the error; the next pick validates it again and clears it.
  private refuseDeletedCategory(): void {
    this.loadCategories();
    const category = this.form.controls.categoryId;
    category.setValue('');
    category.setErrors({ deleted: true });
    category.markAsTouched();
    this.categorySelect().focus();
  }

  // The request body, or null while any field is invalid.
  private request(): CreateSubscriptionRequest | null {
    if (this.form.invalid) {
      return null;
    }
    return toCreateSubscriptionRequest(this.form.getRawValue());
  }

  // The forecast query of the form, or null without a usable category or a valid amount. While
  // editing it names the subscription, which the API leaves out of the sums.
  private forecastQuery(): BudgetForecastQuery | null {
    const { categoryId, amount, billingCycle, status } = this.form.getRawValue();
    const parsed = parseAmount(amount);
    if (categoryId === '' || categoryId === NEW_CATEGORY || parsed === null) {
      return null;
    }
    const edited = this.subscription();
    return {
      categoryId,
      amount: parsed.toFixed(2),
      billingCycle,
      status,
      ...(edited === null ? {} : { subscriptionId: edited.id }),
    };
  }

  private focusFirstInvalid(): void {
    this.host.nativeElement.querySelector<HTMLElement>('[formcontrolname].ng-invalid')?.focus();
  }
}

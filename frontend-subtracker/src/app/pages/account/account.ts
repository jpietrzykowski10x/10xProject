import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  OnInit,
  signal,
  type WritableSignal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatSlideToggle, type MatSlideToggleChange } from '@angular/material/slide-toggle';
import { Router } from '@angular/router';
import type { Subscription as RxSubscription } from 'rxjs';
import { AccountSettingsService } from '../../account/account-settings.service';
import type { AccountSettings } from '../../account/account-settings.types';
import { AccountPasswordService, type AccountPassword } from '../../auth/account-password.service';
import { AuthService } from '../../auth/auth.service';
import { AppShell } from '../../layout/app-shell/app-shell';
import { ErrorReporter } from '../../shared/error-reporter';
import { CostTotalsStore } from '../../subscriptions/cost-totals.store';
import { openDeleteAccountDialog } from './delete-account-dialog/delete-account-dialog';
import { openPasswordDialog } from './password-dialog/password-dialog';

type SettingsState =
  { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; settings: AccountSettings };

type PasswordState =
  { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; password: AccountPassword };

const SAVED_MESSAGE = 'Zapisano.';
const PASSWORD_SET_MESSAGE = 'Hasło zostało ustawione. Inne urządzenia zostały wylogowane.';
const PASSWORD_CHANGED_MESSAGE = 'Hasło zostało zmienione. Inne urządzenia zostały wylogowane.';
const SAVE_ERROR = 'Nie udało się zapisać ustawienia. Spróbuj ponownie.';

// S-10: the signed-in user's account: the address and the deletion of the account. The dialog
// deletes it; the page then drops the cost totals of the gone account and goes to the start page,
// whose notice comes from the navigation state (a reload loses it on purpose).
// S-21: above the deletion, the monthly alert summary mail as a switch saved at once.
// S-22: the password panel between them; the dialog saves the password, the page shows the result.
@Component({
  selector: 'app-account',
  imports: [AppShell, MatButton, MatSlideToggle],
  templateUrl: './account.html',
  styleUrl: './account.scss',
})
export class Account implements OnInit {
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly totals = inject(CostTotalsStore);
  private readonly settingsService = inject(AccountSettingsService);
  private readonly passwordService = inject(AccountPasswordService);
  private readonly reporter = inject(ErrorReporter);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  // Set by authGuard before the page is created.
  protected readonly user = inject(AuthService).currentUser;

  protected readonly settingsState = signal<SettingsState>({ kind: 'loading' });
  protected readonly saving = signal(false);
  protected readonly statusMessage = signal<string | null>(null);
  protected readonly saveError = signal<string | null>(null);
  // Off until the settings are read and while a save is in flight.
  protected readonly switchOff = computed(
    () => this.settingsState().kind !== 'ready' || this.saving(),
  );
  protected readonly alertSummaryEmails = computed(() => {
    const state = this.settingsState();
    return state.kind === 'ready' && state.settings.alertSummaryEmails;
  });

  protected readonly passwordState = signal<PasswordState>({ kind: 'loading' });
  protected readonly hasPassword = computed(() => {
    const state = this.passwordState();
    return state.kind === 'ready' && state.password.hasPassword;
  });
  protected readonly passwordMessage = signal<string | null>(null);

  private loadRequest?: RxSubscription;
  private passwordRequest?: RxSubscription;

  ngOnInit(): void {
    this.loadSettings();
    this.loadPassword();
  }

  // A newer load cancels the older request, so an older response can never overwrite a newer one.
  protected loadSettings(): void {
    this.settingsState.set({ kind: 'loading' });
    this.loadRequest?.unsubscribe();
    this.loadRequest = this.settingsService
      .get()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (settings) => this.settingsState.set({ kind: 'ready', settings }),
        error: (error: unknown) => {
          this.reporter.report('Account', error);
          this.settingsState.set({ kind: 'error' });
        },
      });
  }

  // The switch shows the new value at once and PUT saves it; a failed save puts the previous value
  // back (the binding changes twice, so the switch follows it).
  protected changeAlertSummaryEmails(change: MatSlideToggleChange): void {
    const state = this.settingsState();
    if (state.kind !== 'ready' || this.saving()) {
      return;
    }
    const previous = state.settings;
    const wanted: AccountSettings = { ...previous, alertSummaryEmails: change.checked };
    this.settingsState.set({ kind: 'ready', settings: wanted });
    this.saving.set(true);
    this.statusMessage.set(null);
    this.saveError.set(null);
    this.settingsService
      .update(wanted)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (settings) => {
          this.saving.set(false);
          this.settingsState.set({ kind: 'ready', settings });
          this.showStatus(this.statusMessage, SAVED_MESSAGE);
        },
        error: (error: unknown) => {
          // No answer of this route is a recognised refusal (the body is always valid; a 401 is
          // handled by the session-expired interceptor and skipped by the reporter).
          this.reporter.report('Account', error);
          this.saving.set(false);
          this.settingsState.set({ kind: 'ready', settings: previous });
          this.saveError.set(SAVE_ERROR);
        },
      });
  }

  protected loadPassword(): void {
    this.passwordState.set({ kind: 'loading' });
    this.readPassword();
  }

  // After the dialog the state is read again in the background: the button that opened it stays,
  // because the dialog gives the focus back to it, and a failed read keeps the last known state.
  protected openPassword(): void {
    const state = this.passwordState();
    if (state.kind !== 'ready') {
      return;
    }
    this.passwordMessage.set(null);
    openPasswordDialog(this.dialog, state.password)
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (result === 'signed-out') {
          return;
        }
        if (result !== undefined) {
          this.passwordState.set({
            kind: 'ready',
            password: { ...state.password, hasPassword: true },
          });
          this.showStatus(
            this.passwordMessage,
            result === 'set' ? PASSWORD_SET_MESSAGE : PASSWORD_CHANGED_MESSAGE,
          );
        }
        this.readPassword();
      });
  }

  protected confirmDelete(): void {
    const user = this.user();
    if (user === null) {
      return;
    }
    openDeleteAccountDialog(this.dialog, user.email)
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((deleted) => {
        if (deleted !== true) {
          return;
        }
        this.totals.clear();
        void this.router.navigate(['/'], { state: { accountDeleted: true } });
      });
  }

  // A newer read cancels the older one, like loadSettings().
  private readPassword(): void {
    this.passwordRequest?.unsubscribe();
    this.passwordRequest = this.passwordService
      .get()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (password) => this.passwordState.set({ kind: 'ready', password }),
        error: (error: unknown) => {
          this.reporter.report('Account', error);
          if (this.passwordState().kind !== 'ready') {
            this.passwordState.set({ kind: 'error' });
          }
        },
      });
  }

  // Cleared first, so the same message a second time (a second save) is announced again.
  private showStatus(target: WritableSignal<string | null>, message: string): void {
    target.set(null);
    afterNextRender(() => target.set(message), { injector: this.injector });
  }
}

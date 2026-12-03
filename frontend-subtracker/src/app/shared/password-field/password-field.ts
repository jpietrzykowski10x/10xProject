import { ChangeDetectionStrategy, Component, input, signal, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatIconButton } from '@angular/material/button';
import { MatError, MatFormField, MatHint, MatLabel, MatSuffix } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { FORM_FIELD_DEFAULTS } from '../form-field-defaults';

// One password field with a show/hide button. The control belongs to the form around it; the
// messages of its validators are here, so every form says the same.
// Eager: the errors depend on the control and on the submit of the form around, which are not
// signals, so the field has to be checked together with its parent.
@Component({
  selector: 'app-password-field',
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [FORM_FIELD_DEFAULTS],
  imports: [
    MatError,
    MatFormField,
    MatHint,
    MatIconButton,
    MatInput,
    MatLabel,
    MatSuffix,
    ReactiveFormsModule,
  ],
  templateUrl: './password-field.html',
  styleUrl: './password-field.scss',
})
export class PasswordField {
  readonly control = input.required<FormControl<string>>();
  readonly label = input.required<string>();
  readonly autocomplete = input.required<'current-password' | 'new-password'>();
  readonly hint = input('');
  // While the form is being sent.
  readonly readonly = input(false);

  private readonly textInput = viewChild.required(MatInput);

  protected readonly visible = signal(false);

  focus(): void {
    this.textInput().focus();
  }

  protected lengthMessage(): string {
    const { min, max } = this.control().getError('passwordLength') as { min: number; max: number };
    return min > 1
      ? `Hasło musi mieć od ${min} do ${max} znaków.`
      : `Hasło ma najwyżej ${max} znaków.`;
  }
}

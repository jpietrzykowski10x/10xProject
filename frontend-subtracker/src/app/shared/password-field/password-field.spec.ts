import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { PasswordField } from './password-field';

@Component({
  imports: [PasswordField, ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="submits = submits + 1">
      <app-password-field
        label="Hasło"
        autocomplete="current-password"
        [control]="form.controls.password"
      />
      <button type="submit">Wyślij</button>
    </form>
  `,
})
class Host {
  readonly form = new FormGroup({
    password: new FormControl('', { nonNullable: true, validators: Validators.required }),
  });
  submits = 0;
}

async function create() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const host = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    input: host.querySelector('input') as HTMLInputElement,
    toggle: host.querySelector('app-password-field button') as HTMLButtonElement,
    submit: host.querySelector('[type="submit"]') as HTMLButtonElement,
  };
}

// The oracle is the plan of S-22: an icon button shows and hides the password, with an accessible
// name and aria-pressed, and never submits the form around the field.
describe('PasswordField', () => {
  it('shows and hides the password without a submit', async () => {
    const { fixture, input, toggle } = await create();
    fixture.componentInstance.form.setValue({ password: 'sekret' });

    expect([input.type, toggle.getAttribute('aria-pressed')]).toEqual(['password', 'false']);
    expect(toggle.getAttribute('aria-label')).toBe('Pokaż: Hasło');
    expect(toggle.type).toBe('button');
    expect(input.getAttribute('autocomplete')).toBe('current-password');

    toggle.click();
    await fixture.whenStable();
    expect([input.type, toggle.getAttribute('aria-pressed')]).toEqual(['text', 'true']);
    expect(input.value).toBe('sekret');

    toggle.click();
    await fixture.whenStable();
    expect([input.type, toggle.getAttribute('aria-pressed')]).toEqual(['password', 'false']);
    expect(fixture.componentInstance.submits).toBe(0);
  });

  it('shows the error after the form around it is submitted', async () => {
    const { fixture, submit } = await create();
    const field = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatFormFieldHarness);
    expect(await field.hasErrors()).toBe(false);

    submit.click();
    await fixture.whenStable();

    expect(await field.hasErrors()).toBe(true);
  });
});

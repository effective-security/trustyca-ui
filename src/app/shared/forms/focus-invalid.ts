import { Directive, ElementRef, Injector, afterNextRender, inject } from '@angular/core';
import { FormGroupDirective } from '@angular/forms';

/** After validation renders the error descriptions, return to the first field in error. */
@Directive({
  selector: 'form[appFocusInvalid]',
  host: { '(submit)': 'onSubmit()' },
})
export class FocusInvalid {
  private readonly form = inject(FormGroupDirective);
  private readonly element = inject<ElementRef<HTMLFormElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected onSubmit(): void {
    afterNextRender(
      () => {
        if (!this.form.invalid) return;
        const form = this.element.nativeElement;
        const field = form.querySelector<HTMLElement>(
          'input.ng-invalid:not(:disabled), textarea.ng-invalid:not(:disabled), mat-select.ng-invalid',
        );
        // A group validator (e.g. the issuer subject) may have no invalid child.
        (field ?? form.querySelector<HTMLElement>('[data-group-error-target]'))?.focus();
      },
      { injector: this.injector },
    );
  }
}

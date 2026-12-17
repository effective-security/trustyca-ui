import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { isSha256 } from '../../shared/pki/digest';

/** Valid when empty or a SHA-256 in hex, with or without colons and spaces; error `sha256` */
export function sha256Digest(): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const v: unknown = control.value;
    return typeof v !== 'string' || v.trim() === '' || isSha256(v) ? null : { sha256: true };
  };
}

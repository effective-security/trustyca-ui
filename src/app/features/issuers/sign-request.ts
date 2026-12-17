import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  resource,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { Router, RouterLink } from '@angular/router';
import { merge } from 'rxjs';
import { IssuerStatus_Enum } from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { CA_SERVICE } from '../../core/api/tokens';
import { Operation } from '../../shared/ca-state/operation';
import { RequestError } from '../../shared/ca-state/request-error';
import { textControl } from '../../shared/forms/controls';
import { PemInput } from '../../shared/forms/pem-input';
import { maxBytes, pem } from '../../shared/forms/validators';
import { digestProblem, groupDigest, pemSha256 } from '../../shared/pki/digest';
import { ceremonyLink } from '../ceremonies/ceremony.model';
import { ANY_ISSUER, loadProfiles, profilesInScope } from '../profiles/profile.model';
import { sha256Digest } from './digest-validator';
import { IssuerPage } from './issuer-page';
import { MAX_CEREMONY_NOTE } from './register-issuer.model';
import { buildSigningCeremony } from './sign-request.model';

/** The PEM block of a PKCS #10 request */
const REQUEST_BLOCK = 'CERTIFICATE REQUEST';
/** The longest label of a certificate */
const MAX_LABEL = 260;

/**
 * The signing step of a tier (DESIGN.md section 8.9): an Active issuer of
 * the organization signs the request of a CA below it, which another tier
 * made with its key. The page takes the request, shows its SHA-256 and
 * compares it with the one the requesting tier showed, and offers the CA
 * profiles the issuer signs with. It asks for a ceremony of the scope of
 * the issuer, where the server shows the certificate it would sign, and
 * opens it; the signed certificate, the chain and the root are on the page
 * of the ceremony once it ran.
 */
@Component({
  selector: 'app-sign-request',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    RouterLink,
    PemInput,
    RequestError,
  ],
  templateUrl: './sign-request.html',
  styleUrl: '../ca/ca-pages.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignRequest {
  private readonly ca = inject(CA_SERVICE);
  private readonly router = inject(Router);
  protected readonly page = inject(IssuerPage);
  protected readonly op = new Operation();
  protected readonly group = groupDigest;
  protected readonly block = REQUEST_BLOCK;
  protected readonly maxNote = MAX_CEREMONY_NOTE;
  protected readonly maxLabel = MAX_LABEL;
  protected readonly ACTIVE = IssuerStatus_Enum.Active;

  protected readonly form = new FormGroup({
    request: textControl('', [Validators.required, pem({ type: REQUEST_BLOCK })]),
    sha256: textControl('', [sha256Digest()]),
    profile: textControl('', [Validators.required]),
    notAfter: textControl(''),
    label: textControl('', [maxBytes(MAX_LABEL)]),
    note: textControl('', [maxBytes(MAX_CEREMONY_NOTE)]),
  });
  private readonly request = toSignal(this.form.controls.request.valueChanges, {
    initialValue: '',
  });
  /** The SHA-256 of the pasted request, '' until it is one PEM block */
  protected readonly digest = signal('');
  /** Why the request is not the one the requesting tier showed; '' when it is, or none was given */
  protected readonly mismatch = signal('');

  /**
   * The CA profiles the issuer signs with: bound to it by their issuer
   * label, or of any issuer and allowed by its settings. The server
   * resolves a profile in the scope of the signing issuer, its project and
   * then the org, and takes an active one: the others are not offered.
   */
  protected readonly profiles = resource({
    params: () => this.page.current(),
    loader: () => loadProfiles(this.ca, { ProjectID: '' }),
  });
  protected readonly profileOptions = computed(() => {
    const issuer = this.page.current();
    if (!issuer || !this.profiles.hasValue()) return [];
    const scoped = profilesInScope(this.profiles.value(), issuer.ProjectID);
    return [...scoped.values()]
      .filter(
        (p) =>
          p.CAConstraint?.IsCA &&
          p.Status !== ItemStatus_Enum.Inactive &&
          (p.IssuerLabel === issuer.Label ||
            (p.IssuerLabel === ANY_ISSUER && issuer.Config?.AllowedProfiles.includes(p.Label))),
      )
      .sort((a, b) => a.Label.localeCompare(b.Label));
  });

  constructor() {
    effect((onCleanup) => {
      const text = this.request();
      let current = true;
      onCleanup(() => (current = false));
      void pemSha256(text).then((d) => current && this.digest.set(d));
    });
    // a comparison that failed is of the texts as they were: either one changed
    merge(this.form.controls.request.valueChanges, this.form.controls.sha256.valueChanges)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.mismatch.set(''));
    // one CA profile: it is the one
    effect(() => {
      const options = this.profileOptions();
      const control = this.form.controls.profile;
      if (control.value && !options.some((p) => p.Label === control.value)) control.reset();
      if (options.length === 1 && !control.value) {
        control.setValue(options[0].Label);
      }
    });
  }

  protected async sign(): Promise<void> {
    const issuer = this.page.current();
    if (
      !issuer ||
      this.form.invalid ||
      !this.profileOptions().some((p) => p.Label === this.form.controls.profile.value)
    ) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    // the digest is computed inside the run: a second submit while it is computed does nothing
    const ceremony = await this.op.run(async () => {
      const digest = await pemSha256(v.request);
      this.digest.set(digest);
      const problem = digestProblem('request', 'requesting', digest, v.sha256);
      this.mismatch.set(problem);
      if (problem) {
        return undefined;
      }
      return this.ca.createCeremony(buildSigningCeremony(issuer, v));
    });
    if (ceremony) {
      const link = ceremonyLink(ceremony);
      await this.router.navigate([...link.commands], { queryParams: link.queryParams });
    }
  }
}

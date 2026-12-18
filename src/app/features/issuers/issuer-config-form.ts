import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { IssuerConfig } from 'src/services/trustyca/protogen/pkix';
import { ItemStatus_Enum } from 'src/services/trustyca/protogen/types';
import { RequestError } from '../../shared/ca-state/request-error';
import { ANY_ISSUER, byLabelInScope } from '../profiles/profile.model';
import { IssuerProfileOptions } from './issuer-profile-options';
import { ISSUER_ID_PLACEHOLDER, IssuerConfigForm } from './issuer-config.model';
import { IssuerUrlField } from './issuer-url-field';
import { IssuerUrlOptions } from './issuer-url-options';

/**
 * The fields of an IssuerConfig (DESIGN.md section 8.1): the URL templates
 * of AIA, OCSP and CRL under what the server offers and accepts for them,
 * the CRL and OCSP timings, the delegated OCSP profile, the allowed profiles
 * and the extension policy. The register stepper, the import form and the
 * Configuration tab share it; each provides IssuerProfileOptions and
 * IssuerUrlOptions and attaches its form to the latter.
 */
@Component({
  selector: 'app-issuer-config-form',
  imports: [
    ReactiveFormsModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    IssuerUrlField,
    RequestError,
  ],
  template: `<div class="config-form" [formGroup]="form()">
    <p class="config-note">
      The certificates the issuer signs carry these public URLs, which their verifiers must reach.
      The server names the addresses its operator configured; <code>{{ placeholder }}</code> stands
      for the issuer key identifier. An OCSP URL needs a responder: copy the ocsp profile from the
      catalog, enter its label in Delegated OCSP profile and select it in Allowed profiles, or leave
      the OCSP URL empty.
    </p>
    <app-issuer-url-field
      class="wide aia-url"
      label="AIA issuer URL"
      example="https://ca.example.com/v1/cert/:ISSUER_ID"
      [control]="form().controls.AiaURL"
      [policy]="urls.policies()?.AiaURL"
      [kept]="kept()?.AiaURL ?? ''"
    />
    <app-issuer-url-field
      class="wide ocsp-url"
      label="OCSP URL"
      example="https://ca.example.com/v1/ocspi/:ISSUER_ID"
      [control]="form().controls.OcspURL"
      [policy]="urls.policies()?.OcspURL"
      [kept]="kept()?.OcspURL ?? ''"
    />
    <app-issuer-url-field
      class="wide crl-url"
      label="CRL distribution point URL"
      example="https://ca.example.com/v1/crl/:ISSUER_ID"
      [control]="form().controls.CrlURL"
      [policy]="urls.policies()?.CrlURL"
      [kept]="kept()?.CrlURL ?? ''"
    />
    @if (urls.error(); as error) {
      <app-request-error
        class="wide urls-error"
        [error]="error"
        context="Could not ask the server for its public addresses"
        [allowRetry]="true"
        (retry)="urls.reload()"
      />
    }
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>CRL expiry</mat-label>
      <input matInput formControlName="CrlExpiry" placeholder="48h" autocomplete="off" />
      <mat-hint>How long a CRL is valid.</mat-hint>
      @if (form().controls.CrlExpiry.hasError('goDuration')) {
        <mat-error>A duration such as 48h or 30m.</mat-error>
      }
    </mat-form-field>
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>CRL renewal</mat-label>
      <input matInput formControlName="CrlRenewal" placeholder="12h" autocomplete="off" />
      <mat-hint>How long before its next update a CRL is renewed.</mat-hint>
      @if (form().controls.CrlRenewal.hasError('goDuration')) {
        <mat-error>A duration such as 12h.</mat-error>
      }
    </mat-form-field>
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>OCSP expiry</mat-label>
      <input matInput formControlName="OcspExpiry" placeholder="1h" autocomplete="off" />
      <mat-hint>How long an OCSP response is valid.</mat-hint>
      @if (form().controls.OcspExpiry.hasError('goDuration')) {
        <mat-error>A duration such as 1h.</mat-error>
      }
    </mat-form-field>
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>Delegated OCSP profile</mat-label>
      <input
        matInput
        formControlName="DelegatedOcspProfile"
        autocomplete="off"
        spellcheck="false"
      />
      <mat-hint>The profile of the responder that signs OCSP; the issuer key does not.</mat-hint>
      @if (form().controls.DelegatedOcspProfile.hasError('ocspResponder')) {
        <mat-error>Required with an OCSP URL.</mat-error>
      }
    </mat-form-field>
    <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
      <mat-label>Allowed profiles</mat-label>
      <mat-select formControlName="AllowedProfiles" multiple class="allowed-select">
        @for (label of allowed(); track label) {
          <mat-option [value]="label">{{ label }}</mat-option>
        }
        @for (label of retained(); track label) {
          <mat-option [value]="label">{{ label }} (previously configured)</mat-option>
        }
        @if (!allowed().length && !retained().length) {
          <mat-option disabled>{{
            profiles.isLoading() ? 'Loading profiles…' : 'No wildcard profiles in this scope'
          }}</mat-option>
        }
      </mat-select>
      <mat-hint
        >Choose profiles with issuer label *. Profiles bound directly to this issuer need no
        selection.</mat-hint
      >
    </mat-form-field>
    @if (profiles.error(); as error) {
      <app-request-error
        class="wide"
        [error]="error"
        context="Could not load allowed profiles"
        [allowRetry]="true"
        (retry)="profiles.reload()"
      />
    }
    <mat-checkbox formControlName="OmitDisabledExtensions" class="wide"
      >Drop the extensions a profile does not allow instead of refusing the request</mat-checkbox
    >
  </div>`,
  styles: `
    .config-form {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4px 16px;
    }
    .wide {
      grid-column: 1 / -1;
    }
    .config-note {
      grid-column: 1 / -1;
      margin: 0 0 12px;
      font-size: 12px;
      line-height: 1.7;
      color: var(--muted);
    }
    .config-note code {
      font-family: var(--mono);
      background: #f1f4ee;
      padding: 1px 6px;
      border-radius: 4px;
    }
    mat-checkbox {
      margin-top: 4px;
      font-size: 12px;
    }
    @media (max-width: 700px) {
      .config-form {
        grid-template-columns: 1fr;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerConfigFormFields {
  readonly form = input.required<IssuerConfigForm>();
  readonly projectId = input.required<string>();
  /** The configuration the issuer has, for an update: its addresses may stay */
  readonly kept = input<IssuerConfig>();
  protected readonly urls = inject(IssuerUrlOptions);
  private readonly catalog = inject(IssuerProfileOptions);
  protected readonly profiles = this.catalog.profiles;
  protected readonly allowed = computed(() =>
    [...byLabelInScope(this.catalog.rows(), this.projectId()).values()]
      .filter((p) => p.Status === ItemStatus_Enum.Active && p.IssuerLabel === ANY_ISSUER)
      .map((p) => p.Label)
      .sort(),
  );

  // Material drops selected values without a matching option on the next change.
  protected retained(): string[] {
    return this.form().controls.AllowedProfiles.value.filter(
      (label) => !this.allowed().includes(label),
    );
  }

  protected readonly placeholder = ISSUER_ID_PLACEHOLDER;
}

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { EmptyState } from '../../shared/empty-state/empty-state';
import { Icon } from '../../shared/icon/icon';
import { PageHeading } from '../../shared/page-heading/page-heading';

@Component({
  selector: 'app-certificates',
  imports: [MatButtonModule, RouterLink, EmptyState, Icon, PageHeading],
  template: ` <app-page-heading
      title="Certificates"
      description="A home for every certificate in your infrastructure."
    >
      @if (canIssue()) {
        <a mat-flat-button routerLink="/certificates/issue" class="issue-link">
          <app-icon name="plus" />Issue certificate
        </a>
      }
    </app-page-heading>
    <section class="panel" aria-labelledby="certificates-title">
      <header class="panel-header">
        <div>
          <h2 id="certificates-title">Certificate inventory</h2>
          <p>Visibility across your certificate lifecycle.</p>
        </div>
        <span class="subtle-tag">Coming soon</span>
      </header>
      <app-empty-state
        icon="certificate"
        title="Your certificate inventory starts here"
        description="The list, the details and the revocation of certificates arrive in a later step. A certificate can be issued from a request already."
      >
        <a mat-stroked-button routerLink="/issuers">Explore issuers <app-icon name="arrow" /></a>
      </app-empty-state>
    </section>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Certificates {
  private readonly session = inject(AuthStore);
  protected readonly canIssue = computed(() => this.session.can('/pb.CA/SignCertificate'));
}

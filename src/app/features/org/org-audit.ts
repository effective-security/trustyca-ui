import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import { Event, EventType_Enum } from 'src/services/trustyca/protogen/types';
import { pagedResource } from '../../core/api/paged-resource';
import { ORGS_SERVICE } from '../../core/api/tokens';
import { AuthStore } from '../../core/auth/auth.store';
import { PreferencesStore } from '../../core/preferences/preferences.store';
import { TenantStore } from '../../core/tenant/tenant.store';
import { ColumnDef } from '../../shared/data-table/column';
import { DataTable } from '../../shared/data-table/data-table';
import { RelativeTimePipe, Rfc3339DatePipe } from '../../shared/pipes/date.pipes';
import { EnumNamePipe, enumName } from '../../shared/pipes/enum-name.pipe';
import { ScopeNamePipe } from '../../shared/pipes/scope-name.pipe';
import {
  EVENT_GROUPS,
  EventFilters,
  eventActor,
  eventListRequest,
  eventTarget,
  rangeError,
} from './events.model';
import { OrgListScope } from './org-list-scope';

const TYPE_GROUPS = EVENT_GROUPS.map((group) => ({
  label: group.label,
  options: group.types.map((value) => ({ value, label: enumName('EventType', value) })),
}));

interface EventListParams extends EventFilters {
  readonly orgId: string;
  readonly pageSize: number;
}

/**
 * The Audit tab of the organization (DESIGN.md section 8.7): the events
 * of `Orgs.ListEvents`, newest first, for the organization or the project
 * of the toolbar, with the type and the day filters and cursor paging. An
 * event links to the page of what it is about.
 */
@Component({
  selector: 'app-org-audit',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    RouterLink,
    ColumnDef,
    DataTable,
    EnumNamePipe,
    RelativeTimePipe,
    Rfc3339DatePipe,
    ScopeNamePipe,
  ],
  templateUrl: './org-audit.html',
  styleUrls: ['../ca/ca-pages.scss', './org.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgAudit {
  private readonly orgs = inject(ORGS_SERVICE);
  protected readonly session = inject(AuthStore);
  protected readonly tenant = inject(TenantStore);
  protected readonly scope = new OrgListScope();
  protected readonly typeGroups = TYPE_GROUPS;
  protected readonly anyType = EventType_Enum.Unknown;

  protected readonly canRead = computed(() => this.session.can('/pb.Orgs/ListEvents'));
  protected readonly type = signal(EventType_Enum.Unknown);
  /** The first and the last day of the filter, 'YYYY-MM-DD'; '' for no bound */
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly rangeError = computed(() => rangeError(this.from(), this.to()));
  /** Starts at the preference of the person (Settings); the footer changes it for this visit */
  protected readonly pageSize = signal(inject(PreferencesStore).pageSize());

  protected readonly events = pagedResource<EventListParams, Event>({
    params: () => {
      const orgId = this.session.orgId();
      // days the server would refuse are not sent: the field says what is wrong
      return orgId && this.canRead() && !this.rangeError()
        ? {
            orgId,
            projectId: this.scope.projectId(),
            type: this.type(),
            from: this.from(),
            to: this.to(),
            pageSize: this.pageSize(),
          }
        : undefined;
    },
    loader: async (p, cursor) => {
      const res = await this.orgs.listEvents(eventListRequest(p, p.pageSize, cursor));
      return { items: res.Events, next: res.NextPage?.Cursor ?? '' };
    },
  });

  protected readonly filtered = computed(
    () =>
      this.scope.filtered() ||
      this.type() !== EventType_Enum.Unknown ||
      this.from() !== '' ||
      this.to() !== '',
  );
  protected readonly rowId = (e: Event): string => e.ID;
  protected readonly actor = eventActor;
  protected readonly target = eventTarget;

  protected clearFilters(): void {
    this.scope.projectOnly.set(false);
    this.type.set(EventType_Enum.Unknown);
    this.from.set('');
    this.to.set('');
  }
}

import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  contentChildren,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatTableModule } from '@angular/material/table';
import { toUiError } from '../../core/api/errors';
import type { PagedResource } from '../../core/api/paged-resource';
import { PAGE_SIZES } from '../../core/preferences/preferences.model';
import { EmptyState } from '../empty-state/empty-state';
import { Icon, IconName } from '../icon/icon';
import { ColumnDef } from './column';

export type TableState = 'rows' | 'loading' | 'error' | 'empty';

export { PAGE_SIZES };

/**
 * The list table of the console (DESIGN.md section 11): the columns come
 * from the projected `*appColumn` templates, the rows from `rows` or from a
 * `PagedResource` (which also drives loading, failure and "Load more"),
 * with the loading, empty and error states of every list page.
 */
@Component({
  selector: 'app-data-table',
  imports: [NgTemplateOutlet, MatButtonModule, MatTableModule, EmptyState, Icon],
  templateUrl: './data-table.html',
  styleUrl: './data-table.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DataTable<T> {
  /** The rows, when the page drives the table itself */
  readonly rows = input<readonly T[]>();
  /** The paged list, when the table follows a cursor-paged RPC */
  readonly paged = input<PagedResource<T>>();
  readonly loading = input(false);
  readonly error = input<unknown>(undefined);
  readonly hasMore = input(false);
  /** The identity of a row, for the rendering of a changed page */
  readonly rowId = input<(row: T) => string>();
  /** True when a row opens something: hover, focus and `rowClick` */
  readonly clickable = input(false);
  /** The accessible name of the table */
  readonly label = input('');
  readonly emptyIcon = input<IconName>('layers');
  readonly emptyTitle = input('Nothing here yet');
  readonly emptyDescription = input('');
  /** The page size, when the footer offers one */
  readonly pageSize = model<number | undefined>(undefined);
  readonly pageSizes = input<readonly number[]>(PAGE_SIZES);

  readonly loadMore = output<void>();
  readonly retry = output<void>();
  readonly rowClick = output<T>();

  private readonly columnDefs = contentChildren(ColumnDef);
  protected readonly columns = computed(() => this.columnDefs());
  protected readonly columnNames = computed(() => this.columns().map((c) => c.name()));
  protected readonly items = computed<readonly T[]>(
    () => this.paged()?.items() ?? this.rows() ?? [],
  );
  protected readonly isLoading = computed(() => this.paged()?.isLoading() ?? this.loading());
  protected readonly more = computed(() => this.paged()?.hasMore() ?? this.hasMore());
  protected readonly uiError = computed(() => {
    const err = this.paged()?.error() ?? this.error();
    return err === undefined || err === null ? undefined : toUiError(err);
  });
  protected readonly state = computed<TableState>(() => {
    if (this.items().length > 0) {
      return 'rows';
    }
    if (this.uiError()) {
      return 'error';
    }
    return this.isLoading() ? 'loading' : 'empty';
  });
  protected readonly skeletonRows = [0, 1, 2];

  protected readonly trackBy = (_index: number, row: T): unknown => this.rowId()?.(row) ?? row;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private pendingFocus?: { from: HTMLElement; previousCount: number; target: number };

  constructor() {
    afterRenderEffect(() => {
      const count = this.items().length;
      if (!count) this.pendingFocus = undefined;
      if (this.isLoading() || !this.pendingFocus) return;
      const { from, previousCount, target } = this.pendingFocus;
      this.pendingFocus = undefined;
      if (count <= previousCount) return;
      const doc = from.ownerDocument;
      // On the last page the button disappears. Never pull focus back
      // from a different control the user reached during the request.
      const removed = !from.isConnected && doc.activeElement === doc.body;
      if (doc.activeElement !== from && !removed) return;
      this.focusRow(Math.min(target, count - 1));
    });
  }

  private focusRow(index: number): void {
    this.host.nativeElement.querySelectorAll<HTMLElement>('tbody tr')[index]?.focus();
  }

  /** Load more targets the first appended row. PageDown keeps the offset within the page. */
  protected next(event: MouseEvent | KeyboardEvent, target?: number): void {
    if (this.isLoading()) return;
    const from = event.currentTarget as HTMLElement;
    if (event.detail === 0 && from === from.ownerDocument.activeElement) {
      const previousCount = this.items().length;
      this.pendingFocus = { from, previousCount, target: target ?? previousCount };
    }
    if (this.uiError()) return this.tryAgain();
    this.paged()?.loadMore();
    this.loadMore.emit();
  }

  /** Tries the failed request again: the first page, or the next one */
  protected tryAgain(): void {
    const paged = this.paged();
    if (paged) {
      if (this.items().length > 0) {
        paged.loadMore();
      } else {
        paged.reload();
      }
    }
    this.retry.emit();
  }

  protected onRow(row: T): void {
    if (this.clickable()) {
      this.rowClick.emit(row);
    }
  }

  protected onRowKey(event: KeyboardEvent, row: T): void {
    if (
      event.target !== event.currentTarget ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    const size = this.pageSize();
    if (size && (event.key === 'PageUp' || event.key === 'PageDown')) {
      const index = (event.currentTarget as HTMLTableRowElement).sectionRowIndex;
      const target = event.key === 'PageUp' ? index - size : index + size;
      event.preventDefault();
      if (target >= this.items().length && this.more()) {
        this.next(event, target);
      } else {
        this.focusRow(Math.max(0, Math.min(target, this.items().length - 1)));
      }
      return;
    }
    if (this.clickable() && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      this.rowClick.emit(row);
    }
  }

  protected setPageSize(event: Event): void {
    this.pageSize.set(Number((event.target as HTMLSelectElement).value));
  }
}

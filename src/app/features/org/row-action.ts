import { signal } from '@angular/core';
import { NotifyService } from '../../shared/notify/notify';

/**
 * The action of a row that the person confirmed (remove a member, delete a
 * key): one request at a time, and the list is read again whatever the
 * answer, since a refusal may mean it changed. A failure that may pass (the
 * server did not answer) is shown with Retry, which sends the same request
 * again without another confirmation. The notice stays for seconds, so the
 * list and the other rows do not wait for it.
 */
export class RowAction {
  private readonly running = signal(false);
  /** True while a request is in flight: the actions of every row wait */
  readonly busy = this.running.asReadonly();

  constructor(
    private readonly notify: NotifyService,
    /** Reads the list again */
    private readonly reload: () => void,
  ) {}

  async run(request: () => Promise<unknown>, done: string, failed: string): Promise<void> {
    if (this.running()) {
      return;
    }
    this.running.set(true);
    let failure: { readonly error: unknown } | undefined;
    try {
      await request();
      this.notify.info(done);
    } catch (error) {
      failure = { error };
    } finally {
      this.running.set(false);
      this.reload();
    }
    if (failure && (await this.notify.error(failure.error, failed))) {
      await this.run(request, done, failed);
    }
  }
}

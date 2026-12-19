import { signal } from '@angular/core';
import { NotifyService } from '../notify/notify';

/**
 * The action of a row that the person asked for (remove a member, delete a
 * key, publish a CRL): one request at a time, and the list is read again
 * whatever the answer, since a refusal may mean it changed. A failure that
 * may pass (the server did not answer) is shown with Retry, which sends
 * the same request again without another confirmation. The notice stays
 * for seconds, so the list and the other rows do not wait for it: another
 * action may start meanwhile, and a Retry chosen while it runs is sent
 * once it has ended.
 */
export class RowAction {
  private readonly running = signal(false);
  /** True while a request is in flight: the actions of every row wait */
  readonly busy = this.running.asReadonly();
  /** Resolves when the request in flight has ended; undefined when there is none */
  private ended: Promise<void> | undefined;

  constructor(
    private readonly notify: NotifyService,
    /** Reads the list again */
    private readonly reload: () => void,
  ) {}

  /**
   * Sends the request unless one is in flight: the controls are disabled
   * meanwhile. `done` is the notice of a success, or makes it from the
   * answer.
   */
  run<T>(
    request: () => Promise<T>,
    done: string | ((result: T) => string),
    failed: string,
  ): Promise<void> {
    return this.running() ? Promise.resolve() : this.attempt(request, done, failed);
  }

  private async attempt<T>(
    request: () => Promise<T>,
    done: string | ((result: T) => string),
    failed: string,
  ): Promise<void> {
    // a Retry chosen while another request runs takes its turn after it
    while (this.ended) {
      await this.ended;
    }
    let end: () => void = () => undefined;
    this.ended = new Promise<void>((resolve) => (end = resolve));
    this.running.set(true);
    let failure: { readonly error: unknown } | undefined;
    try {
      const result = await request();
      this.notify.info(typeof done === 'string' ? done : done(result));
    } catch (error) {
      failure = { error };
    } finally {
      this.running.set(false);
      this.ended = undefined;
      end();
      this.reload();
    }
    if (failure && (await this.notify.error(failure.error, failed))) {
      await this.attempt(request, done, failed);
    }
  }
}

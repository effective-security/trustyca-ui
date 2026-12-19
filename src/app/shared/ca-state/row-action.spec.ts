import { NotifyService } from '../notify/notify';
import { RowAction } from './row-action';

/** A promise the test settles */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('RowAction', () => {
  const setup = () => {
    const notify = { info: vi.fn(), error: vi.fn(async () => false) };
    const reload = vi.fn();
    const action = new RowAction(notify as unknown as NotifyService, reload);
    return { notify, reload, action };
  };

  it('sends the request, says that it is done and reads the list again', async () => {
    const { notify, reload, action } = setup();
    const request = vi.fn(async () => 'answer');
    await action.run(request, 'Done', 'Failed');
    expect(request).toHaveBeenCalledTimes(1);
    expect(notify.info).toHaveBeenCalledWith('Done');
    expect(notify.error).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(action.busy()).toBe(false);
  });

  it('makes the notice from the answer', async () => {
    const { notify, action } = setup();
    await action.run(
      async () => ({ count: 2 }),
      (res) => `${res.count} published`,
      'Failed',
    );
    expect(notify.info).toHaveBeenCalledWith('2 published');
  });

  it('is busy while the request is in flight and ignores another one', async () => {
    const { action } = setup();
    const first = deferred<void>();
    const running = action.run(() => first.promise, 'Done', 'Failed');
    expect(action.busy()).toBe(true);
    const second = vi.fn(async () => undefined);
    await action.run(second, 'Done', 'Failed');
    expect(second).not.toHaveBeenCalled();
    first.resolve();
    await running;
    expect(action.busy()).toBe(false);
  });

  it('shows a failure, reads the list again and is free for the next action', async () => {
    const { notify, reload, action } = setup();
    const error = new Error('refused');
    await action.run(() => Promise.reject(error), 'Done', 'Failed');
    expect(notify.info).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith(error, 'Failed');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(action.busy()).toBe(false);
  });

  it('sends the same request again on Retry', async () => {
    const { notify, reload, action } = setup();
    notify.error.mockResolvedValueOnce(true);
    const request = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('no answer'))
      .mockResolvedValueOnce('answer');
    await action.run(request, 'Done', 'Failed');
    expect(request).toHaveBeenCalledTimes(2);
    expect(notify.info).toHaveBeenCalledWith('Done');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('is not busy while the notice of a failure offers Retry', async () => {
    const { notify, action } = setup();
    const decision = deferred<boolean>();
    notify.error.mockReturnValueOnce(decision.promise);
    const running = action.run(() => Promise.reject(new Error('no answer')), 'Done', 'Failed');
    await settle();
    expect(action.busy()).toBe(false);
    decision.resolve(false);
    await running;
  });

  it('sends a Retry chosen while another request runs once that one has ended', async () => {
    const { notify, action } = setup();
    const decision = deferred<boolean>();
    notify.error.mockReturnValueOnce(decision.promise);
    const order: string[] = [];
    const failing = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('no answer'))
      .mockImplementationOnce(async () => {
        order.push('retry sent');
        return 'first';
      });
    const first = action.run(failing, 'First done', 'First failed');
    await settle();
    // the notice offers Retry; another action starts meanwhile
    const other = deferred<string>();
    const second = action.run(
      () => other.promise.finally(() => order.push('second ended')),
      'Second done',
      'Second failed',
    );
    expect(action.busy()).toBe(true);
    decision.resolve(true);
    await settle();
    // one request at a time: the retry is not sent yet, and not lost
    expect(failing).toHaveBeenCalledTimes(1);
    other.resolve('second');
    await Promise.all([first, second]);
    expect(failing).toHaveBeenCalledTimes(2);
    expect(order).toEqual(['second ended', 'retry sent']);
    expect(notify.info.mock.calls.map(([text]) => text)).toEqual(['Second done', 'First done']);
    expect(action.busy()).toBe(false);
  });
});

// A sign of life a device expects more often than a long tick comes (the control node's pulse: its firmware
// raises the alarm after 2 s of silence). The process sends it in its turn; between the turns the platform
// repeats it. It still means "the tick is alive": with no new turn for two ticks the repeats stop.

const timers = new Map<string, ReturnType<typeof setInterval>>();

/**
 * Sends now and then every `everyMs` until the next call with the same `key`, for `tickMs` * 2 at most.
 * The first send's error is the caller's; a repeat's goes to `onError`.
 */
export async function repeatUntilNextTurn(
  key: string,
  everyMs: number,
  send: () => Promise<unknown>,
  tickMs: number,
  onError: (err: unknown) => void = () => undefined,
): Promise<void> {
  clearInterval(timers.get(key));
  timers.delete(key);
  // the next turn comes soon enough by itself
  if (tickMs > everyMs) {
    let left = Math.floor((tickMs * 2) / everyMs);
    const timer = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(timer);
        if (timers.get(key) === timer) timers.delete(key);
      }
      send().catch(onError);
    }, everyMs);
    timer.unref();
    timers.set(key, timer);
  }
  await send();
}

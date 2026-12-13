// Sign-in attempts limited (2026-12-01, the security review: POST /auth/login took any number of guesses). The
// API sits behind two proxies (Caddy -> the UI's nginx) and does not see a visitor's address, so the limits are by
// the username and over all: LOGIN_MAX_FAILURES wrong passwords for one username within LOGIN_WINDOW_MINUTES - its
// next attempts refused (429) till the window passes since the last failure; LOGIN_MAX_FAILURES_PER_MINUTE wrong
// ones over all - every attempt refused for that minute (a mass guessing). In memory - a restart clears it.

// the limits - set from the config by the sign-in route (routes/auth.ts); the defaults the config's own
export interface LoginLimits {
  maxFailures: number;
  windowMinutes: number;
  maxFailuresPerMinute: number;
}
let limits: LoginLimits = {
  maxFailures: 5,
  windowMinutes: 15,
  maxFailuresPerMinute: 30,
};
export function setLoginLimits(next: LoginLimits): void {
  limits = next;
}

const failures = new Map<string, number[]>();
let recent: number[] = [];

const windowMs = () => limits.windowMinutes * 60_000;

/** Whether the username may try now (a refusal - the seconds to wait). */
export function loginAllowed(
  username: string,
  now = Date.now(),
): { ok: true } | { ok: false; retryAfterS: number } {
  recent = recent.filter((t) => now - t < 60_000);
  if (
    limits.maxFailuresPerMinute > 0 &&
    recent.length >= limits.maxFailuresPerMinute
  )
    return {
      ok: false,
      retryAfterS: Math.ceil((60_000 - (now - recent[0])) / 1000),
    };
  const list = (failures.get(username) ?? []).filter(
    (t) => now - t < windowMs(),
  );
  failures.set(username, list);
  if (limits.maxFailures > 0 && list.length >= limits.maxFailures)
    return {
      ok: false,
      retryAfterS: Math.ceil(
        (windowMs() - (now - list[list.length - 1])) / 1000,
      ),
    };
  return { ok: true };
}

/** A wrong password (or an unknown username) noted. */
export function loginFailed(username: string, now = Date.now()): void {
  const list = (failures.get(username) ?? []).filter(
    (t) => now - t < windowMs(),
  );
  list.push(now);
  failures.set(username, list);
  recent.push(now);
  // the map kept small - the usernames tried long ago dropped
  if (failures.size > 10_000)
    for (const [k, v] of failures)
      if (!v.some((t) => now - t < windowMs())) failures.delete(k);
}

/** A successful sign-in - its username's failures forgotten. */
export function loginSucceeded(username: string): void {
  failures.delete(username);
}

/** For the tests. */
export function resetLoginGuard(): void {
  failures.clear();
  recent = [];
}

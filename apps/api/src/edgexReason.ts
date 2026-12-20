// Kept apart from edgex.ts (which reads the config on import) - a pure function, tested alone.

/**
 * The innermost reason of an EdgeX error answer: core-command wraps the
 * device-service's answer ("request failed, status code: 500, err:
 * {..."message":"error reading ... -> resource Power: tcp://...: dial tcp
 * ...: connection refused"}") - the last "->" step of the innermost message.
 */
export function edgexReason(text: string): string {
  let reason = text;
  for (let depth = 0; depth < 3; depth++) {
    let message: string | undefined;
    try {
      message = (JSON.parse(reason) as { message?: string }).message;
    } catch {
      const inner = reason.indexOf("{");
      if (inner < 0) break;
      try {
        message = (JSON.parse(reason.slice(inner)) as { message?: string }).message;
      } catch {
        break;
      }
    }
    if (!message || message === reason) break;
    reason = message;
  }
  const steps = reason.split(" -> ");
  return steps[steps.length - 1].trim();
}

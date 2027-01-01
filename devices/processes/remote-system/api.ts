/** "remote-system" process kind - API side: its settings' schema; the reports and the queue are the core's (apps/api/src/link/). */
const CONFIG_SCHEMA = {
  title: "Remote System config",
  description: "A system at another site: where it is, its own interface's address, when a silence counts as a lost connection",
  type: "object",
  properties: {
    place: { type: "string", maxLength: 120, description: "Where it is - shown in the park's panel instead of the place it reports" },
    url: { type: "string", maxLength: 300, pattern: "^(https?://.+)?$", description: "Its own interface's address, if it can be opened from here" },
    offlineAfterMin: { type: "integer", minimum: 1, maximum: 10080, description: "No report for this long, minutes - a warning (a satellite link needs more)" },
    lostAfterHours: { type: "integer", minimum: 1, maximum: 720, description: "No report for this long, hours - an error" },
  },
  additionalProperties: false,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a Library package is loaded at run time by the API and imports nothing from it
export default async function remoteSystemApi(_app: any, { registerConfigSchema }: any): Promise<void> {
  registerConfigSchema?.("remote-system", CONFIG_SCHEMA);
}

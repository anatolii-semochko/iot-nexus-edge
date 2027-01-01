/**
 * The link's interface, version 1 (docs/LINK.md): what one system tells another about its objects. The same shape serves
 * the local ones (objects.ts), so a panel over a park draws both alike. A package says what its objects are
 * (`registerLinkKind`); the core carries, queues and checks.
 */

export const LINK_VERSION = 1;

/** A text and its template for the interface's language (as a message's - devices/lib/wem.ts). */
export interface LinkText {
  text: string;
  i18n?: { ns?: string; template: string; params?: Record<string, string | number | null> } | null;
}

export type Zone = "ok" | "warning" | "error";

export interface LinkValue {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  decimals: number;
  zone: Zone | null;
  // measured by hand then (no probe for it); absent - live
  testedAt?: string;
}

export interface LinkIssue extends LinkText {
  code: string;
  type: "warning" | "error";
  since: string | null;
  // the process that says it, in its own system
  processId?: number;
}

export interface LinkTask {
  id: string;
  title: LinkText;
  detail: LinkText;
  // until it is due (0 - now, null - not known)
  days: number | null;
  zone: "warning" | "error" | null;
  // the codes of the issues that say the same - a list of both shows one
  codes?: string[];
}

/** What is going to be a problem - only from a measured trend. */
export interface LinkForecast {
  id: string;
  title: LinkText;
  detail: LinkText;
  days: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- the processes' configs and metrics are loose JSON */
/**
 * The state of an object's processes, as this system keeps it - what the package's own panels and forms draw from, so a
 * remote object is looked at and configured with the same ones as a local.
 */
export interface LinkData {
  nodes: { id: number; type: string; name: string; parent_id: number | null; location: string | null }[];
  processes: { id: number; name: string; kind: string; node_id: number | null; config: any; config_stamps: any; metrics: any }[];
}

/** What a package's `describe` gives of one object. */
export interface LinkDescription {
  name: string;
  detail: string | null;
  values: LinkValue[];
  tasks: LinkTask[];
  forecasts: LinkForecast[];
  // the object's processes: their messages are its issues, their state goes with it (LinkData)
  processIds: number[];
}

export interface LinkObject extends Omit<LinkDescription, "processIds"> {
  key: string;
  kind: string;
  place: string | null;
  state: Zone;
  issues: LinkIssue[];
  // absent - a system of another kind that reports values and works only: shown, not configured
  data?: LinkData | null;
}

/** A change made on the other side: sections of a process's config (`seen` - their stamps the person saw) or a command. */
export interface LinkChange {
  id: string;
  processId: number;
  operation: "config" | "command";
  payload: { sections?: Record<string, unknown>; seen?: Record<string, string | null>; action?: string; params?: Record<string, unknown> };
  by: string | null;
}

export interface LinkReport {
  version: number;
  system: { name: string };
  sentAt: string;
  objects: LinkObject[];
  results: { id: string; ok: boolean; error?: string | null }[];
}


/** A package's objects for a park's panel and for the link. */
export interface LinkKind {
  kind: string;
  // one object per process of this kind
  processKind: string;
  describe(process: LinkData["processes"][number], system: LinkData): Promise<LinkDescription | null> | LinkDescription | null;
}

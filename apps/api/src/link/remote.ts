import { createHash, randomBytes } from "node:crypto";

import { pool } from "../db.js";
import type { LinkChange, LinkReport } from "./types.js";

// The receiving side of the link: a remote system's report in, the changes waiting for it out. The remote one always
// calls (no port open at its site); a change goes out with every answer until its result comes back, so a lost
// connection loses nothing.

// changes given with one answer - a slow channel takes them in parts
const MAX_CHANGES = 20;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export interface RemoteSystem {
  process_id: number;
  received_at: Date | null;
  report: LinkReport | null;
}

/** A new key for a remote system - shown once, only its hash is kept; the old one stops working. */
export async function newLinkToken(processId: number): Promise<string> {
  const token = `rbl_${randomBytes(32).toString("base64url")}`;
  await pool.query(
    `INSERT INTO remote_systems (process_id, token_hash, token_created_at) VALUES ($1, $2, now())
     ON CONFLICT (process_id) DO UPDATE SET token_hash = $2, token_created_at = now()`,
    [processId, hash(token)],
  );
  return token;
}

/** The remote system a key belongs to (null - no such key). */
export async function systemOfToken(token: string): Promise<number | null> {
  const { rows } = await pool.query<{ process_id: number }>("SELECT process_id FROM remote_systems WHERE token_hash = $1", [hash(token)]);
  return rows[0]?.process_id ?? null;
}

/** Keeps a report, closes the changes it answers, gives the ones still waiting. */
export async function takeReport(processId: number, report: LinkReport): Promise<LinkChange[]> {
  await pool.query("UPDATE remote_systems SET report = $2, received_at = now() WHERE process_id = $1", [processId, JSON.stringify({ ...report, results: [] })]);
  for (const r of report.results.slice(0, 200)) {
    if (!/^\d{1,9}$/.test(String(r.id))) continue;
    await pool.query(
      `UPDATE remote_changes SET status = $3, error = $4, done_at = now() WHERE id = $2 AND process_id = $1 AND status IN ('waiting', 'sent')`,
      [processId, Number(r.id), r.ok ? "applied" : "refused", r.ok ? null : String(r.error ?? "refused").slice(0, 500)],
    );
  }
  const { rows } = await pool.query<{ id: number; remote_process: number; operation: LinkChange["operation"]; payload: LinkChange["payload"]; by: string | null }>(
    `UPDATE remote_changes c SET status = 'sent', sent_at = COALESCE(c.sent_at, now())
     FROM (SELECT id FROM remote_changes WHERE process_id = $1 AND status IN ('waiting', 'sent') ORDER BY id LIMIT ${MAX_CHANGES}) w
     WHERE c.id = w.id
     RETURNING c.id, c.remote_process, c.operation, c.payload, (SELECT COALESCE(u.display_name, u.username) FROM users u WHERE u.id = c.created_by) AS by`,
    [processId],
  );
  return rows.sort((a, b) => a.id - b.id).map((c) => ({ id: String(c.id), processId: c.remote_process, operation: c.operation, payload: c.payload, by: c.by }));
}

export async function remoteSystems(): Promise<Map<number, RemoteSystem>> {
  const { rows } = await pool.query<RemoteSystem>("SELECT process_id, received_at, report FROM remote_systems");
  return new Map(rows.map((r) => [r.process_id, r]));
}

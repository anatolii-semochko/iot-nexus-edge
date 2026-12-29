// The nodes that number their samples (iot AGENTS_TO_DO.md 2026-12-29; AGENTS.md "Sample numbers"): a boot ID and a
// sample number in one TPDO (node.yaml bus.samples). The device-service sees the breaks in the numbers
// (/api/v3/nexus/samples); this reads them every NODE_SAMPLES_POLL_MS and keeps them - so a hole in a chart has its
// answer: how many samples were taken and not received, and whether the node restarted.

import { config } from "./config.js";
import { pool } from "./db.js";
import { logger } from "./logger.js";
import { newGaps, type NodeSamples, type SampleGap, type SampleState } from "./nodeSampleGaps.js";
import { fromDeviceService } from "./routes/buses.js";
import { republishNodes } from "./routes/nodes.js";

export interface NodeSamplesSummary {
  /** Samples taken and not received, and restarts, in the last 24 hours. */
  missed: number;
  restarts: number;
  /** When the last number came. */
  lastAt: string;
}

let summaries = new Map<number, NodeSamplesSummary>();

/** A node's summary, as of the last read; null - its samples aren't numbered. */
export function nodeSamplesOf(nodeId: number): NodeSamplesSummary | null {
  return summaries.get(nodeId) ?? null;
}

async function loadSummaries(): Promise<void> {
  const { rows } = await pool.query<{ node_id: number; at: Date; missed: string; restarts: string }>(
    `SELECT s.node_id, s.at, COALESCE(sum(g.missed), 0) AS missed, count(g.id) FILTER (WHERE g.kind = 'restart') AS restarts
       FROM node_sample_state s
       LEFT JOIN node_sample_gaps g ON g.node_id = s.node_id AND g.to_at > now() - interval '24 hours'
      GROUP BY s.node_id, s.at`,
  );
  summaries = new Map(rows.map((r) => [r.node_id, { missed: Number(r.missed), restarts: Number(r.restarts), lastAt: r.at.toISOString() }]));
}

async function keep(nodeId: number, session: string, now: NodeSamples): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ session: string; gap_id: string; boot_id: string; seq: string; at: Date }>(
      "SELECT session, gap_id, boot_id, seq, at FROM node_sample_state WHERE node_id = $1 FOR UPDATE",
      [nodeId],
    );
    const r = rows[0];
    const kept: SampleState | undefined = r && {
      session: r.session,
      gapId: Number(r.gap_id),
      bootId: Number(r.boot_id),
      seq: Number(r.seq),
      at: r.at.toISOString(),
    };
    const { gaps, state } = newGaps(kept, session, now);
    for (const g of gaps) {
      await client.query("INSERT INTO node_sample_gaps (node_id, kind, from_at, to_at, missed) VALUES ($1, $2, $3, $4, $5)", [
        nodeId,
        g.kind,
        g.from,
        g.to,
        g.missed,
      ]);
    }
    await client.query(
      `INSERT INTO node_sample_state (node_id, session, gap_id, boot_id, seq, at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (node_id) DO UPDATE SET session = $2, gap_id = $3, boot_id = $4, seq = $5, at = $6`,
      [nodeId, state.session, state.gapId, state.bootId, state.seq, state.at],
    );
    await client.query("COMMIT");
    return gaps.length;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function poll(): Promise<void> {
  const { session, nodes } = await fromDeviceService<{ session: string; nodes: NodeSamples[] }>("/api/v3/nexus/samples");
  const changed: number[] = [];
  for (const n of nodes) {
    const { rows } = await pool.query<{ node_id: number }>(
      "SELECT node_id FROM devices WHERE edgex_device_name = ANY($1::text[]) AND node_id IS NOT NULL ORDER BY id LIMIT 1",
      [n.devices],
    );
    const nodeId = rows[0]?.node_id;
    if (nodeId !== undefined && (await keep(nodeId, session, n))) changed.push(nodeId);
  }
  await loadSummaries();
  if (changed.length) await republishNodes(changed, "node-samples");
}

export async function sampleGapsOf(nodeId: number, limit: number): Promise<SampleGap[]> {
  const { rows } = await pool.query<{ kind: SampleGap["kind"]; from_at: Date; to_at: Date; missed: string }>(
    "SELECT kind, from_at, to_at, missed FROM node_sample_gaps WHERE node_id = $1 ORDER BY to_at DESC, id DESC LIMIT $2",
    [nodeId, limit],
  );
  return rows.map((r) => ({ kind: r.kind, from: r.from_at.toISOString(), to: r.to_at.toISOString(), missed: Number(r.missed) }));
}

/** The nightly job (maintenance.ts): the breaks older than NODE_SAMPLE_GAPS_RETENTION_DAYS. */
export async function removeOldSampleGaps(): Promise<number> {
  const { rowCount } = await pool.query("DELETE FROM node_sample_gaps WHERE to_at < now() - make_interval(days => $1)", [
    config.nodeSampleGapsRetentionDays,
  ]);
  return rowCount ?? 0;
}

export function startNodeSamples(): void {
  if (!config.edgex.deviceServiceUrl || config.nodeSamplesPollMs <= 0) return;
  let running = false;
  let failing = false;
  setInterval(() => {
    if (running) return;
    running = true;
    poll()
      .then(() => {
        failing = false;
      })
      .catch((err: unknown) => {
        // once per outage - the next read that works catches up
        if (!failing) logger.warn({ err }, "the nodes' sample numbers not read");
        failing = true;
      })
      .finally(() => {
        running = false;
      });
  }, config.nodeSamplesPollMs);
}

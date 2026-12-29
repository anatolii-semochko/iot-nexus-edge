import type { MigrationBuilder } from "node-pg-migrate";

// An AI proposal lives for a limited time, and is checked against the present before it is applied
// (iot AGENTS_TO_DO.md 2026-12-28; ai/proposals.ts, ai/proposalBasis.ts):
// - `expires_at` - after it a pending proposal is `expired`, nobody can accept it;
// - `basis` - what it stood on as the system read it then: the process's state and alarms, the readings the
//   agent named;
// - `accepted_over` - what had changed since, when a person accepted it regardless.
export const up = (pgm: MigrationBuilder): void => {
  pgm.addColumns("ai_proposals", {
    expires_at: { type: "timestamptz" },
    basis: { type: "jsonb" },
    accepted_over: { type: "jsonb" },
  });
  pgm.dropConstraint("ai_proposals", "ai_proposals_status_check");
  pgm.addConstraint("ai_proposals", "ai_proposals_status_check", "CHECK (status IN ('pending', 'applied', 'rejected', 'failed', 'expired'))");
  // the ones waiting now - a day from when they were made
  pgm.sql("UPDATE ai_proposals SET expires_at = created_at + interval '1 day' WHERE status = 'pending'");
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.sql("UPDATE ai_proposals SET status = 'rejected' WHERE status = 'expired'");
  pgm.dropConstraint("ai_proposals", "ai_proposals_status_check");
  pgm.addConstraint("ai_proposals", "ai_proposals_status_check", "CHECK (status IN ('pending', 'applied', 'rejected', 'failed'))");
  pgm.dropColumns("ai_proposals", ["expires_at", "basis", "accepted_over"]);
};

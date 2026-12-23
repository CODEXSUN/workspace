import type { Database, MigrationDb } from "./connection.ts";

/** MariaDB codes that mean "another transaction got in the way; the same work will succeed if run again". */
const RETRYABLE = new Set(["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]);
const ATTEMPTS = 4;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `work` in one short transaction, the safe way for a busy system:
 * - READ COMMITTED: no gap locks, so inserts and reads of different rows never block each other
 *   (the usual setting for ERP-style workloads; REPEATABLE READ's gap locks are the common deadlock cause).
 * - Deadlock or lock-wait timeout → the whole transaction is run again (up to 4 times, short random pause),
 *   so a user never sees it. `work` must therefore only touch the database (no emails or HTTP calls inside).
 * - Already inside a transaction (a seed in its migration, a hook calling another service): joins it.
 * Keep work short: lock rows first (Repository.lock), always in the same order, then write.
 */
export async function inTransaction<R>(
  db: MigrationDb,
  work: (trx: MigrationDb) => Promise<R>,
): Promise<R> {
  if (db.isTransaction) return work(db);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await (db as Database).transaction().setIsolationLevel("read committed").execute(work);
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (!RETRYABLE.has(code) || attempt >= ATTEMPTS) throw error;
      await pause(15 * attempt + Math.floor(Math.random() * 30));
    }
  }
}

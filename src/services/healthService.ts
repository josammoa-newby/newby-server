import { summarizeDbOutage } from '../lib/dbError.js';
import { pingDb } from '../repositories/healthRepository.js';

const DB_TIMEOUT_MS = 10_000;

export interface HealthStatus {
  ok: boolean;
  db: boolean;
}

export async function checkHealth(ping: (timeoutMs: number) => Promise<void> = pingDb): Promise<HealthStatus> {
  try {
    await ping(DB_TIMEOUT_MS);
    return { ok: true, db: true };
  } catch (err) {
    console.error(summarizeDbOutage(err));
    return { ok: false, db: false };
  }
}

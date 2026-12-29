export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 1000;

type FailureEntry = { attempts: number[] };

/** Bounded, process-local failed-login counts. Keys should include their kind and a normalized value. */
export class LoginFailureLimiter {
  private readonly entries = new Map<string, FailureEntry>();
  private nextCleanup = 0;
  private readonly options: { now?: () => number; maxEntries?: number; windowMs?: number };

  constructor(
    options: {
      now?: () => number;
      maxEntries?: number;
      windowMs?: number;
    } = {},
  ) {
    this.options = options;
  }

  get size(): number {
    return this.entries.size;
  }

  retryAfter(key: string, limit: number): number | null {
    const now = this.now();
    this.cleanup(now);
    const attempts = this.activeAttempts(key, now);
    if (attempts.length < limit) return null;
    return this.secondsUntilExpired(attempts[0]!, now);
  }

  recordFailure(key: string, limit: number): number | null {
    const now = this.now();
    this.cleanup(now);
    let attempts = this.activeAttempts(key, now);
    if (!attempts.length) {
      const maxEntries = this.options.maxEntries ?? 10_000;
      if (this.entries.size >= maxEntries) {
        const oldestKey = this.entries.keys().next().value as string | undefined;
        if (oldestKey !== undefined) this.entries.delete(oldestKey);
      }
      attempts = [];
    }
    attempts.push(now);
    this.entries.delete(key);
    this.entries.set(key, { attempts });
    if (attempts.length < limit) return null;
    return this.secondsUntilExpired(attempts[0]!, now);
  }

  clear(key: string): void {
    this.entries.delete(key);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private activeAttempts(key: string, now: number): number[] {
    const entry = this.entries.get(key);
    if (!entry) return [];
    const windowMs = this.options.windowMs ?? LOGIN_FAILURE_WINDOW_MS;
    const attempts = entry.attempts.filter((time) => time > now - windowMs);
    if (!attempts.length) this.entries.delete(key);
    else {
      this.entries.delete(key);
      this.entries.set(key, { attempts });
    }
    return attempts;
  }

  private cleanup(now: number): void {
    const maxEntries = this.options.maxEntries ?? 10_000;
    if (now < this.nextCleanup && this.entries.size < maxEntries) return;
    const cutoff = now - (this.options.windowMs ?? LOGIN_FAILURE_WINDOW_MS);
    for (const [key, entry] of this.entries) {
      const attempts = entry.attempts.filter((time) => time > cutoff);
      if (!attempts.length) this.entries.delete(key);
      else if (attempts.length !== entry.attempts.length) this.entries.set(key, { attempts });
    }
    this.nextCleanup = now + CLEANUP_INTERVAL_MS;
  }

  private secondsUntilExpired(oldest: number, now: number): number {
    const remaining = oldest + (this.options.windowMs ?? LOGIN_FAILURE_WINDOW_MS) - now;
    return Math.max(1, Math.ceil(remaining / 1000));
  }
}

function normalizeAddress(value: string): string {
  return value.trim().toLowerCase().replace(/^::ffff:/u, "");
}

/** Trust X-Forwarded-For only when the socket peer is explicitly listed in TRUST_PROXY. */
export function clientAddress(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trustProxy: string | undefined,
): string {
  const remote = normalizeAddress(remoteAddress ?? "unknown");
  const trusted = new Set(
    (trustProxy ?? "")
      .split(",")
      .map(normalizeAddress)
      .filter(Boolean),
  );
  if (!remoteAddress || !trusted.has(remote)) return remote;
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor ?? "";
  const forwardedClient = header
    .split(",")
    .map(normalizeAddress)
    .reverse()
    .find((address) => address && !trusted.has(address));
  return forwardedClient ?? remote;
}

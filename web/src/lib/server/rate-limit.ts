interface Bucket {
	count: number;
	resetAt: number;
}

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;

/**
 * Naive in-memory login rate limiter (per identifier, shared across the app
 * instance). Not a global anti-brute-force measure — it only slows down
 * password guessing on a single deployment.
 */
const buckets = new Map<string, Bucket>();

export function checkLoginLimit(identifier: string): boolean {
	const key = identifier.trim().toLowerCase();
	const now = Date.now();
	const bucket = buckets.get(key);
	if (!bucket || bucket.resetAt <= now) {
		buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
		return true;
	}
	if (bucket.count >= MAX_ATTEMPTS) return false;
	bucket.count += 1;
	return true;
}

export function resetLoginLimit(identifier: string): void {
	buckets.delete(identifier.trim().toLowerCase());
}

/** Keeps the map from growing forever between restarts. */
export function pruneLoginLimits(): void {
	const now = Date.now();
	for (const [key, bucket] of buckets) {
		if (bucket.resetAt <= now) buckets.delete(key);
	}
}

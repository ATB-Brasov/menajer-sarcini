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

/** Slower window for password-reset codes: 3 per hour per identifier. */
const RESET_WINDOW_MS = 60 * 60 * 1000;
const RESET_MAX_REQUESTS = 3;
const resetBuckets = new Map<string, Bucket>();

function hit(map: Map<string, Bucket>, key: string, windowMs: number, max: number): boolean {
	const now = Date.now();
	const bucket = map.get(key);
	if (!bucket || bucket.resetAt <= now) {
		map.set(key, { count: 1, resetAt: now + windowMs });
		return true;
	}
	if (bucket.count >= max) return false;
	bucket.count += 1;
	return true;
}

function prune(map: Map<string, Bucket>): void {
	const now = Date.now();
	for (const [key, bucket] of map) {
		if (bucket.resetAt <= now) map.delete(key);
	}
}

export function checkLoginLimit(identifier: string): boolean {
	return hit(buckets, identifier.trim().toLowerCase(), WINDOW_MS, MAX_ATTEMPTS);
}

export function checkResetRequestLimit(identifier: string): boolean {
	return hit(resetBuckets, identifier.trim().toLowerCase(), RESET_WINDOW_MS, RESET_MAX_REQUESTS);
}

export function resetLoginLimit(identifier: string): void {
	buckets.delete(identifier.trim().toLowerCase());
}

/** Keeps the maps from growing forever between restarts. */
export function pruneLoginLimits(): void {
	prune(buckets);
	prune(resetBuckets);
}

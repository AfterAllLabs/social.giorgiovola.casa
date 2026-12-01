/** Tiny LRU cache for rendered images, so repeated requests don't re-run canvas. */
export class LRU<V> {
	private map = new Map<string, V>();
	constructor(private max: number) {}

	get(key: string) {
		const value = this.map.get(key);
		if (value !== undefined) {
			this.map.delete(key);
			this.map.set(key, value);
		}
		return value;
	}

	set(key: string, value: V) {
		this.map.delete(key);
		this.map.set(key, value);
		if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
	}
}

/** An LRU whose entries also expire: the oldest go when it is full, the rest after `ttlMs`. */
export class TtlCache<V> {
	private map = new Map<string, { value: V; until: number }>();
	constructor(private max: number) {}

	get(key: string) {
		const entry = this.map.get(key);
		if (!entry) return undefined;
		if (entry.until <= Date.now()) {
			this.map.delete(key);
			return undefined;
		}
		// most recently used last
		this.map.delete(key);
		this.map.set(key, entry);
		return entry.value;
	}

	set(key: string, value: V, ttlMs: number) {
		this.map.delete(key);
		this.map.set(key, { value, until: Date.now() + ttlMs });
		if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
	}
}

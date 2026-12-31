const lifetime = 3 * 60 * 60 * 1000;
export class MemoryCache<T> {
  private readonly values = new Map<string, { value: T; expires: number }>();
  private readonly limit: number;
  constructor(limit: number) {
    this.limit = limit;
  }
  get(key: string) {
    const entry = this.values.get(key);
    if (!entry) return;
    this.values.delete(key);
    if (entry.expires <= Date.now()) return;
    this.values.set(key, entry);
    return entry.value;
  }
  set(key: string, value: T, expires = Infinity) {
    const now = Date.now();
    this.values.delete(key);
    if (expires <= now) return;
    this.values.set(key, { value, expires: Math.min(expires, now + lifetime) });
    if (this.values.size > this.limit)
      this.values.delete(this.values.keys().next().value!);
  }
  delete(key: string) {
    this.values.delete(key);
  }
}

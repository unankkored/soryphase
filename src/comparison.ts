/** Attenuate the louder audio only. Silent or unmeasured sources cannot be matched. */
export function matchGains(a: number | null, b: number | null): [number, number] | null {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b) || a <= -70 || b <= -70) return null;
  const target = Math.min(a, b);
  return [10 ** ((target - a) / 20), 10 ** ((target - b) / 20)];
}

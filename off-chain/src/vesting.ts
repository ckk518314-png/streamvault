// Pure StreamVault linear-vesting arithmetic, mirroring the on-chain
// validator in `../../on-chain/validators/vesting.ak` exactly:
//   vested = total * min(elapsed, duration) / duration
//   claimable = max(0, vested - claimed)
// Amounts/times may be number or bigint; arithmetic is bigint internally
// and the result mirrors the type of `total`. No I/O, browser-safe.

export type VestingInt = number | bigint;

export type VestingDatum = {
  beneficiary: string;
  total_amount: VestingInt;
  start_time: VestingInt;
  end_time: VestingInt;
  claimed_amount: VestingInt;
};

export type VestingDatumLike = {
  beneficiary?: string;
  total_amount?: VestingInt;
  totalAmount?: VestingInt;
  start_time?: VestingInt;
  startTime?: VestingInt;
  end_time?: VestingInt;
  endTime?: VestingInt;
  claimed_amount?: VestingInt;
  claimedAmount?: VestingInt;
};

function toBigInt(value: VestingInt, name: string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isInteger(value)) return BigInt(value);
  throw new TypeError(`${name} must be an integer (number or bigint), got ${String(value)}`);
}

function pick(datum: VestingDatumLike, snake: keyof VestingDatumLike, camel: keyof VestingDatumLike): VestingInt {
  const value = datum[snake] ?? datum[camel];
  if (value === undefined) throw new TypeError(`vesting datum is missing ${snake}`);
  return value as VestingInt;
}

function vestedBigInt(total: VestingInt, start: VestingInt, end: VestingInt, now: VestingInt): bigint {
  const totalBig = toBigInt(total, "total");
  const startBig = toBigInt(start, "start_time");
  const endBig = toBigInt(end, "end_time");
  const nowBig = toBigInt(now, "now");
  if (totalBig < 0n) throw new RangeError(`total must be non-negative, got ${totalBig}`);
  const duration = endBig - startBig;
  if (duration <= 0n) throw new RangeError(`end_time must be after start_time, got start=${startBig}, end=${endBig}`);
  if (nowBig <= startBig) return 0n;
  if (nowBig >= endBig) return totalBig;
  const elapsed = nowBig - startBig;
  const capped = elapsed > duration ? duration : elapsed;
  return (totalBig * capped) / duration;
}

export function vestedAmount(total: bigint, start: VestingInt, end: VestingInt, now: VestingInt): bigint;
export function vestedAmount(total: number, start: VestingInt, end: VestingInt, now: VestingInt): number;
export function vestedAmount(total: VestingInt, start: VestingInt, end: VestingInt, now: VestingInt): bigint | number {
  const vested = vestedBigInt(total, start, end, now);
  return typeof total === "number" ? Number(vested) : vested;
}

export function claimableAmount(datum: VestingDatumLike, now: VestingInt): bigint | number {
  const total = pick(datum, "total_amount", "totalAmount");
  const claimed = pick(datum, "claimed_amount", "claimedAmount");
  const claimedBig = toBigInt(claimed, "claimed_amount");
  if (claimedBig < 0n) throw new RangeError(`claimed_amount must be non-negative, got ${claimedBig}`);
  const vested = vestedBigInt(total, pick(datum, "start_time", "startTime"), pick(datum, "end_time", "endTime"), now);
  const claimable = vested - claimedBig;
  const clamped = claimable > 0n ? claimable : 0n;
  return typeof total === "number" ? Number(clamped) : clamped;
}

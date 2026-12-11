// Mirrors off-chain/src/vesting.ts vestedAmount / ContractsLibrary
// vestedQuantity: POSIX milliseconds, floor division, zero before start,
// and cap at the full amount at/after end.
export function vestedAmount(total, start, end, now) {
  if (total < 0n) throw new RangeError("total must be non-negative");
  if (![start, end, now].every(Number.isSafeInteger)) {
    throw new TypeError("vesting times must be safe integer POSIX milliseconds");
  }
  if (end <= start) throw new RangeError("end must be after start");
  if (now <= start) return 0n;
  if (now >= end) return total;
  return (total * BigInt(now - start)) / BigInt(end - start);
}

export function claimableAmount(total, claimed, start, end, now) {
  if (claimed < 0n || claimed > total) {
    throw new RangeError("claimed must be between zero and total");
  }
  const vested = vestedAmount(total, start, end, now);
  const locked = total - claimed;
  const requiredRemainder =
    now >= end
      ? 0n
      : total - vested > 1_500_000n
        ? total - vested
        : 1_500_000n;
  const claimable = locked - requiredRemainder;
  return claimable > 0n ? claimable : 0n;
}

export function parseAda(value) {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(value.trim());
  if (!match) throw new TypeError("Enter an ADA amount with up to 6 decimals");
  return BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

export function formatAda(lovelace) {
  const whole = lovelace / 1_000_000n;
  const fraction = (lovelace % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

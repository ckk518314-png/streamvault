import { describe, expect, it } from "vitest";

import {
  claimableAmount,
  vestedAmount,
  type VestingDatum,
} from "./vesting.js";

// Offline: the vesting arithmetic is pure — no wallet, network or blueprint.
// Schedule: 10 ADA vesting linearly over [1_000_000, 2_000_000] ms, mirroring
// the Aiken unit tests; at the midpoint 1_500_000 exactly 5 ADA has vested.
const START = 1_000_000;
const END = 2_000_000;
const MID = 1_500_000;
const TOTAL = 10_000_000;

function datum(overrides: Partial<VestingDatum> = {}): VestingDatum {
  return {
    beneficiary: "22222222222222222222222222222222222222222222222222222222",
    total_amount: TOTAL,
    start_time: START,
    end_time: END,
    claimed_amount: 0,
    ...overrides,
  };
}

describe("vestedAmount", () => {
  it("is 0 at and before the start", () => {
    expect(vestedAmount(TOTAL, START, END, START)).toBe(0);
    expect(vestedAmount(TOTAL, START, END, START - 1)).toBe(0);
  });

  it("vests linearly, half at the midpoint", () => {
    expect(vestedAmount(TOTAL, START, END, MID)).toBe(5_000_000);
  });

  it("floors partial periods (integer division)", () => {
    expect(vestedAmount(10, 0, 3, 1)).toBe(3);
    expect(vestedAmount(100, 0, 3, 1)).toBe(33);
    expect(vestedAmount(100, 0, 3, 2)).toBe(66);
  });

  it("is the full total at and after the end", () => {
    expect(vestedAmount(TOTAL, START, END, END)).toBe(TOTAL);
    expect(vestedAmount(TOTAL, START, END, END + 86_400_000)).toBe(TOTAL);
  });

  it("returns a number for a number total", () => {
    expect(typeof vestedAmount(TOTAL, START, END, MID)).toBe("number");
  });

  it("returns a bigint for a bigint total, exactly beyond float53", () => {
    // 2^53 + 1 is not representable as a JS number; bigint math stays exact.
    const total = 9_007_199_254_740_993n;
    expect(vestedAmount(total, 0n, 3n, 1n)).toBe(3_002_399_751_580_331n);
    expect(vestedAmount(10_000_000n, START, END, MID)).toBe(5_000_000n);
  });

  it("rejects a non-positive schedule duration", () => {
    expect(() => vestedAmount(TOTAL, START, START, MID)).toThrow(RangeError);
    expect(() => vestedAmount(TOTAL, START, START, MID)).toThrow(/end_time must be after start_time/);
    expect(() => vestedAmount(TOTAL, END, START, MID)).toThrow(RangeError);
  });

  it("rejects a negative total and non-integer inputs", () => {
    expect(() => vestedAmount(-1, START, END, MID)).toThrow(RangeError);
    expect(() => vestedAmount(TOTAL, START, END, MID + 0.5)).toThrow(TypeError);
  });
});

describe("claimableAmount", () => {
  it("is 0 before the start", () => {
    expect(claimableAmount(datum(), START - 1)).toBe(0);
    expect(claimableAmount(datum(), START)).toBe(0);
  });

  it("is vested minus already claimed, mid-vesting", () => {
    expect(claimableAmount(datum(), MID)).toBe(5_000_000);
    expect(claimableAmount(datum({ claimed_amount: 2_000_000 }), MID)).toBe(3_000_000);
  });

  it("is the remainder at and after the end", () => {
    expect(claimableAmount(datum({ claimed_amount: 5_000_000 }), END)).toBe(5_000_000);
    expect(claimableAmount(datum({ claimed_amount: TOTAL }), END + 1)).toBe(0);
  });

  it("clamps at 0 when claimed exceeds what has vested", () => {
    expect(claimableAmount(datum({ claimed_amount: 8_000_000 }), MID)).toBe(0);
  });

  it("mirrors the datum total type (bigint in, bigint out)", () => {
    const d = datum({ total_amount: 10_000_000n, claimed_amount: 2_000_000n });
    expect(claimableAmount(d, MID)).toBe(3_000_000n);
  });

  it("accepts camelCase datum fields", () => {
    const d = {
      beneficiary: datum().beneficiary,
      totalAmount: TOTAL,
      startTime: START,
      endTime: END,
      claimedAmount: 2_000_000,
    };
    expect(claimableAmount(d, MID)).toBe(3_000_000);
  });

  it("throws for a datum missing a schedule field", () => {
    const { end_time: _end, ...rest } = datum();
    expect(() => claimableAmount(rest, MID)).toThrow(/missing end_time/);
  });

  it("throws for a negative claimed amount", () => {
    expect(() => claimableAmount(datum({ claimed_amount: -1 }), MID)).toThrow(RangeError);
  });
});

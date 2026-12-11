import assert from "node:assert/strict";
import test from "node:test";

import { claimableAmount, formatAda, parseAda, vestedAmount } from "./vesting.mjs";

const start = 1_000_000;
const end = 2_000_000;
const total = 10_000_000n;

test("vesting matches the off-chain floor, boundary, and cap semantics", () => {
  assert.equal(vestedAmount(total, start, end, start - 1), 0n);
  assert.equal(vestedAmount(total, start, end, start), 0n);
  assert.equal(vestedAmount(total, start, end, 1_500_000), 5_000_000n);
  assert.equal(vestedAmount(100n, 0, 3, 1), 33n);
  assert.equal(vestedAmount(total, start, end, end + 1), total);
  assert.equal(vestedAmount(9_007_199_254_740_993n, 0, 3, 1), 3_002_399_751_580_331n);
});

test("claimable subtracts prior claims and preserves the continuing-output minimum", () => {
  assert.equal(claimableAmount(total, 3_000_000n, start, end, 1_500_000), 2_000_000n);
  assert.equal(claimableAmount(total, 5_000_000n, start, end, 1_500_000), 0n);
  assert.equal(claimableAmount(2_000_000n, 0n, start, end, 1_500_000), 500_000n);
  assert.equal(claimableAmount(total, 3_000_000n, start, end, end), 7_000_000n);
});

test("ADA conversion uses exact lovelace precision", () => {
  assert.equal(parseAda("12.000001"), 12_000_001n);
  assert.equal(formatAda(12_000_001n), "12.000001");
  assert.throws(() => parseAda("1.0000001"), TypeError);
});

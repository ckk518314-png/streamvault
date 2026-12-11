import { serializeData, TxBuilder } from "@meshsdk/core";
import {
  cancelRedeemer,
  claimRedeemer,
  vestingDatumToData,
} from "@contracts-library/meshjs";
import { describe, expect, it, vi } from "vitest";

import {
  claimableAmount,
  decodeVestingDatum,
  VestingContract,
  vestedAmount,
  type VestingDatum,
} from "./vesting.js";

const START = 1_000_000;
const END = 2_000_000;
const MID = 1_500_000;
const TOTAL = 10_000_000n;

const datum: VestingDatum = {
  beneficiary: {
    kind: "key",
    hash: "22222222222222222222222222222222222222222222222222222222",
  },
  locker: {
    kind: "key",
    hash: "55555555555555555555555555555555555555555555555555555555",
  },
  vesting: [{ policyId: "", assetName: "", total: TOTAL }],
  startTime: START,
  endTime: END,
  recoveryTime: END + 1_000_000,
};

describe("vestedAmount", () => {
  it("is zero before and at the start, then grows linearly", () => {
    expect(vestedAmount(TOTAL, START, END, START - 1)).toBe(0n);
    expect(vestedAmount(TOTAL, START, END, START)).toBe(0n);
    expect(vestedAmount(TOTAL, START, END, MID)).toBe(5_000_000n);
  });

  it("floors fractional lovelace and caps at the full amount", () => {
    expect(vestedAmount(100n, 0, 3, 1)).toBe(33n);
    expect(vestedAmount(TOTAL, START, END, END)).toBe(TOTAL);
    expect(vestedAmount(TOTAL, START, END, END + 1)).toBe(TOTAL);
  });

  it("keeps bigint precision and rejects malformed schedules", () => {
    const large = 9_007_199_254_740_993n;
    expect(vestedAmount(large, 0, 3, 1)).toBe(3_002_399_751_580_331n);
    expect(() => vestedAmount(TOTAL, START, START, MID)).toThrow(RangeError);
    expect(() => vestedAmount(TOTAL, START, END, MID + 0.5)).toThrow(TypeError);
  });
});

describe("claimableAmount", () => {
  it("uses the current output value so repeated partial claims are incremental", () => {
    expect(claimableAmount(datum, START)).toBe(0n);
    expect(claimableAmount(datum, MID)).toBe(5_000_000n);
    expect(claimableAmount(datum, MID, 7_000_000n)).toBe(2_000_000n);
    expect(claimableAmount(datum, MID, 4_000_000n)).toBe(0n);
    expect(claimableAmount(datum, END, 4_000_000n)).toBe(4_000_000n);
  });

  it("returns zero when the datum does not vest ADA", () => {
    const tokensOnly = {
      ...datum,
      vesting: [{ policyId: "11".repeat(28), assetName: "01", total: 1n }],
    };
    expect(claimableAmount(tokensOnly, MID)).toBe(0n);
  });

  it("reserves the minimum ADA for a continuing output", () => {
    const smallDatum = {
      ...datum,
      vesting: [{ policyId: "", assetName: "", total: 2_000_000n }],
    };
    expect(claimableAmount(smallDatum, MID, 2_000_000n)).toBe(500_000n);
  });
});

describe("ContractsLibrary datum/redeemer encoding", () => {
  it("round-trips the public vesting datum encoding", () => {
    const cbor = serializeData(vestingDatumToData(datum), "Mesh");
    expect(decodeVestingDatum(cbor)).toEqual(datum);
  });

  it("binds the reusable validator to the configured Settings NFT", () => {
    const makeContract = (policyId: string) =>
      new VestingContract({
        provider: undefined as never,
        wallet: undefined as never,
        network: "preview",
        settings: {
          policyId,
          tokenName: "73657474696e6773",
          address: "unused-in-offline-derivation",
        },
      });
    const first = makeContract("11".repeat(28));
    const second = makeContract("22".repeat(28));
    expect(first.address.startsWith("addr_test")).toBe(true);
    expect(second.address).not.toBe(first.address);
  });

  it("uses the public Claim and Cancel constructor encodings", () => {
    expect(serializeData(claimRedeemer(), "Mesh")).toBe("d87980");
    expect(serializeData(cancelRedeemer(), "Mesh")).toBe("d87a80");
  });

  it("uses the parameterized script address for Claims and recovery helpers", async () => {
    const settings = {
      policyId: "11".repeat(28),
      tokenName: "73657474696e6773",
      address:
        "addr_test1wqf44p4cq68kgpjf6ma6ykddfugjhzl4hsl75hke7kqxkpg0g4pqj",
    };
    const contract = new VestingContract({
      provider: {
        fetchAddressUTxOs: async () => [
          {
            input: { txHash: "a".repeat(64), outputIndex: 0 },
            output: {
              address: settings.address,
              amount: [{ unit: "lovelace", quantity: "1500000" }],
              plutusData: "d87980",
            },
          },
        ],
      } as never,
      wallet: {} as never,
      network: "preview",
      settings,
    });
    const vestingUtxo = {
      input: { txHash: "b".repeat(64), outputIndex: 0 },
      output: {
        address: contract.address,
        amount: [{ unit: "lovelace", quantity: TOTAL.toString() }],
        plutusData: "d87980",
      },
    } as never;
    const build = vi
      .spyOn(TxBuilder.prototype, "build")
      .mockRejectedValue(new Error("transaction parts assembled"));

    try {
      await expect(
        contract.claim(vestingUtxo, datum, { validFrom: MID }),
      ).rejects.toThrow("transaction parts assembled");
      const claimParts = build.mock.calls[0]?.[0] ?? [];
      expect(
        claimParts.some(
          (part) =>
            typeof part === "object" &&
            part !== null &&
            !Array.isArray(part) &&
            "kind" in part &&
            part.kind === "output" &&
            part.output.address === contract.address,
        ),
      ).toBe(true);

      await expect(
        contract.recover(vestingUtxo, datum, END + 1),
      ).rejects.toThrow("transaction parts assembled");
      expect(build).toHaveBeenCalledTimes(2);
    } finally {
      build.mockRestore();
    }
  });
});

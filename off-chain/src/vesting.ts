import {
  applyParamsToScript,
  deserializeDatum,
  type BuiltTx,
  type NetworkInput,
  networkConfig,
  output,
  type PartEntry,
  referenceInput,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  cancelParts,
  cancelRedeemer,
  claimParts,
  claimRedeemer,
  lockParts,
  slotStart,
  type ScriptAuthorizer,
  type Credential,
  type VestingDatum,
  type VestedAsset,
  vestedQuantity,
  vestingDatumToData,
  vestingScriptAddress,
} from "@contracts-library/meshjs";

import {
  findSettingsUtxo,
  getBundledVestingValidator,
  LANGUAGE_VERSION,
  type GiftCardProvider,
  type SettingsRef,
} from "./contract.js";

export type { Credential, VestingDatum, VestedAsset };

const DEFAULT_MIN_UTXO_LOVELACE = 1_500_000n;

type PlutusJson = {
  bytes?: string;
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint | string;
  list?: PlutusJson[];
};

function isPart(
  part: PartEntry | undefined,
): part is Exclude<PartEntry, false | null | undefined | readonly PartEntry[]> {
  return typeof part === "object" && part !== null && !Array.isArray(part) && "kind" in part;
}

function isOutputPart(part: PartEntry | undefined): part is Extract<PartEntry, { kind: "output" }> {
  return isPart(part) && part.kind === "output";
}

function isSpendPart(part: PartEntry | undefined): part is Extract<PartEntry, { kind: "spend" }> {
  return isPart(part) && part.kind === "spend";
}

function expectConstr(value: PlutusJson | undefined, index: number, name: string): PlutusJson[] {
  if (!value || Number(value.constructor) !== index || !Array.isArray(value.fields)) {
    throw new Error(`Invalid vesting datum: expected ${name}`);
  }
  return value.fields;
}

function readBytes(value: PlutusJson | undefined, name: string): string {
  if (typeof value?.bytes !== "string") {
    throw new Error(`Invalid vesting datum: expected ${name} bytes`);
  }
  return value.bytes;
}

function readInteger(value: PlutusJson | undefined, name: string): bigint {
  const integer = value?.int;
  if (
    typeof integer !== "number" &&
    typeof integer !== "bigint" &&
    typeof integer !== "string"
  ) {
    throw new Error(`Invalid vesting datum: expected ${name} integer`);
  }
  return BigInt(integer);
}

function readTime(value: PlutusJson | undefined, name: string): number {
  const time = Number(readInteger(value, name));
  if (!Number.isSafeInteger(time)) {
    throw new Error(`Invalid vesting datum: ${name} is outside the safe integer range`);
  }
  return time;
}

function decodeCredential(value: PlutusJson | undefined, name: string): Credential {
  const credential = Number(value?.constructor);
  if (credential !== 0 && credential !== 1) {
    throw new Error(`Invalid vesting datum: ${name} credential`);
  }
  const [hash] = expectConstr(value, credential, `${name} credential`);
  return {
    kind: credential === 0 ? "key" : "script",
    hash: readBytes(hash, `${name} credential hash`),
  };
}

/** Decode the library's immutable vesting datum from a Mesh inline datum. */
export function decodeVestingDatum(cbor: string): VestingDatum {
  const fields = expectConstr(deserializeDatum<PlutusJson>(cbor), 0, "VestingDatum");
  if (fields.length !== 6 || !Array.isArray(fields[2]?.list)) {
    throw new Error("Invalid vesting datum: expected six fields and a vesting bundle");
  }
  const vesting: VestedAsset[] = fields[2].list.map((asset, index) => {
    const [policy, name, total] = expectConstr(asset, 0, `VestedAsset at index ${index}`);
    return {
      policyId: readBytes(policy, `vesting policy id at index ${index}`),
      assetName: readBytes(name, `vesting asset name at index ${index}`),
      total: readInteger(total, `vesting total at index ${index}`),
    };
  });
  return {
    beneficiary: decodeCredential(fields[0], "beneficiary"),
    locker: decodeCredential(fields[1], "locker"),
    vesting,
    startTime: readTime(fields[3], "start_time"),
    endTime: readTime(fields[4], "end_time"),
    recoveryTime: readTime(fields[5], "recovery_time"),
  };
}

/** Exact linear vested amount for the ContractsLibrary schedule, in lovelace. */
export function vestedAmount(total: bigint, start: number, end: number, now: number): bigint {
  if (total < 0n) throw new RangeError("total must be non-negative");
  if (![start, end, now].every(Number.isSafeInteger)) {
    throw new TypeError("vesting times must be safe integer POSIX milliseconds");
  }
  if (end <= start) throw new RangeError("endTime must be after startTime");
  return vestedQuantity(total, start, end, now);
}

/**
 * Maximum lovelace removable now. Pass the current locked lovelace to account
 * for earlier claims; without it, returns the schedule's cumulative vested ADA.
 */
export function claimableAmount(
  datum: VestingDatum,
  now: number,
  currentLocked?: bigint,
  minUtxoLovelace = DEFAULT_MIN_UTXO_LOVELACE,
): bigint {
  const ada = datum.vesting.find((asset) => asset.policyId === "" && asset.assetName === "");
  if (!ada) return 0n;
  const vested = vestedAmount(ada.total, datum.startTime, datum.endTime, now);
  if (currentLocked === undefined) return vested;
  if (currentLocked < 0n) throw new RangeError("currentLocked must be non-negative");
  const requiredRemainder =
    now >= datum.endTime
      ? 0n
      : ada.total - vested > minUtxoLovelace
        ? ada.total - vested
        : minUtxoLovelace;
  const claimable = currentLocked - requiredRemainder;
  return claimable > 0n ? claimable : 0n;
}

export type VestingContractInput = {
  provider: GiftCardProvider;
  network: NetworkInput;
  wallet: TxWallet;
  settings: SettingsRef;
};

/** MeshJS builders for the ContractsLibrary vesting ABI with StreamVault's pause gate. */
export class VestingContract {
  private readonly provider: GiftCardProvider;
  private readonly wallet: TxWallet;
  private readonly settings: SettingsRef;
  private readonly builder: TxBuilder;
  private readonly networkId: number;
  private readonly scriptCode: string;
  readonly address: string;

  constructor(input: VestingContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.networkId = networkConfig(input.network).networkId;
    this.scriptCode = applyParamsToScript(getBundledVestingValidator(), [
      input.settings.policyId,
      input.settings.tokenName,
    ]);
    this.address = this.builder.scriptAddress({
      code: this.scriptCode,
      version: LANGUAGE_VERSION,
    });
  }

  /** Lock ADA using the ContractsLibrary datum encoder and lock validation. */
  async lock(datum: VestingDatum, minUtxoLovelace?: bigint): Promise<BuiltTx> {
    const parts = lockParts({ datum, networkId: this.networkId, minUtxoLovelace });
    const [lockPart, ...remainingParts] = parts;
    if (!isOutputPart(lockPart)) {
      throw new Error("ContractsLibrary lockParts returned no output part");
    }
    return this.builder.build(
      [
        { ...lockPart, output: { ...lockPart.output, address: this.address } },
        ...remainingParts,
      ],
      { payer: this.wallet },
    );
  }

  /** Claim vested assets; an optional ADA amount supports smaller partial claims. */
  async claim(
    utxo: UTxO,
    datum: VestingDatum,
    options: { validFrom?: number; lovelace?: bigint; authorizer?: ScriptAuthorizer } = {},
  ): Promise<BuiltTx> {
    const settingsUtxo = await findSettingsUtxo(this.provider, this.settings);
    if (settingsUtxo === undefined) {
      throw new Error(`Settings UTxO not found at ${this.settings.address}.`);
    }
    const effectiveFrom = this.validFrom(options.validFrom ?? Date.now());
    const parts = claimParts({
      vestingUtxo: {
        ...utxo,
        output: {
          ...utxo.output,
          address: vestingScriptAddress(this.networkId),
        },
      },
      datum,
      validFrom: effectiveFrom,
      authorizer: options.authorizer,
    });
    const [librarySpend, ...remainingParts] = parts;
    if (!isSpendPart(librarySpend)) {
      throw new Error("ContractsLibrary claimParts returned no spend part");
    }
    let continuationParts = isOutputPart(remainingParts[0])
      ? [
          {
            ...remainingParts[0],
            output: {
              ...remainingParts[0].output,
              address: utxo.output.address,
            },
          },
          ...remainingParts.slice(1),
        ]
      : remainingParts;
    if (options.lovelace !== undefined) {
      const currentLocked = this.getLockedLovelace(utxo);
      const maxClaim = claimableAmount(datum, effectiveFrom, currentLocked);
      if (options.lovelace <= 0n || options.lovelace > maxClaim) {
        throw new RangeError(`lovelace claim must be between 1 and ${maxClaim}`);
      }
      const remainder = currentLocked - options.lovelace;
      if (remainder > 0n && remainder < DEFAULT_MIN_UTXO_LOVELACE) {
        throw new RangeError("partial claim would leave less than the minimum ADA in the continuing output");
      }
      continuationParts = [
        remainder > 0n
          ? output({
              address: utxo.output.address,
              value: utxo.output.amount.map((asset) =>
                asset.unit === "lovelace"
                  ? { ...asset, quantity: remainder.toString() }
                  : asset,
              ),
              datum: { type: "inline", data: vestingDatumToData(datum) },
            })
          : false,
        ...remainingParts.slice(1),
      ];
    }
    return this.builder.build(
      [
        spend.plutus({
          utxo,
          script: { code: this.scriptCode, version: LANGUAGE_VERSION },
          redeemer: { data: claimRedeemer() },
        }),
        ...continuationParts,
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
      ],
      { payer: this.wallet },
    );
  }

  /** Locker recovery after recoveryTime; it is intentionally not pause-gated. */
  async recover(
    utxo: UTxO,
    datum: VestingDatum,
    now = Date.now(),
    authorizer?: ScriptAuthorizer,
  ): Promise<BuiltTx> {
    let validFrom = this.validFrom(Math.max(now, datum.recoveryTime + 1));
    if (validFrom <= datum.recoveryTime) {
      validFrom = this.builder.timeAt(this.builder.slotAt(datum.recoveryTime) + 1);
    }
    const parts = cancelParts({
      vestingUtxo: {
        ...utxo,
        output: {
          ...utxo.output,
          address: vestingScriptAddress(this.networkId),
        },
      },
      datum,
      validFrom,
      authorizer,
    });
    const [librarySpend, ...remainingParts] = parts;
    if (!isSpendPart(librarySpend)) {
      throw new Error("ContractsLibrary cancelParts returned no spend part");
    }
    return this.builder.build(
      [
        spend.plutus({
          utxo,
          script: { code: this.scriptCode, version: LANGUAGE_VERSION },
          redeemer: { data: cancelRedeemer() },
        }),
        ...remainingParts,
      ],
      { payer: this.wallet },
    );
  }

  /** Convert a POSIX time to the exact validity lower bound used in the tx. */
  validFrom(now = Date.now()): number {
    return slotStart(this.builder, now);
  }

  /** Find the current vesting output created by a lock or claim transaction. */
  async findUtxo(txHash: string): Promise<UTxO | undefined> {
    const utxos = await this.provider.fetchUTxOs(txHash);
    return utxos.find(
      (utxo) => utxo.output.address === this.address && utxo.output.plutusData !== undefined,
    );
  }

  /** Read the vesting UTxO and decode its immutable datum. */
  async getVestingUtxo(txHash: string): Promise<{ utxo: UTxO; datum: VestingDatum }> {
    const utxo = await this.findUtxo(txHash);
    if (utxo === undefined) {
      throw new Error(`No live vesting UTxO found in transaction ${txHash}.`);
    }
    return { utxo, datum: decodeVestingDatum(utxo.output.plutusData!) };
  }

  /** ADA currently held by a vesting UTxO. */
  getLockedLovelace(utxo: UTxO): bigint {
    const amount = utxo.output.amount.find((asset) => asset.unit === "lovelace");
    if (amount === undefined) throw new Error("Vesting UTxO has no lovelace value");
    return BigInt(amount.quantity);
  }
}

import { deserializeAddress } from "@meshsdk/core";
import {
  getBundledValidators,
  getBundledVestingValidator,
  hasBundledBlueprint,
} from "./contract.js";
import {
  createGiftCardContractFromEnv,
  createVestingContractFromEnv,
  createWalletFromEnv,
  DEPLOYMENT_FILE,
  type GiftCardEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import { launchSettings } from "./settings.js";
import { claimableAmount, type Credential, type VestingDatum } from "./vesting.js";

// Runnable entry point for `just dev` / `npm start` and the Settings, gift-card
// and vesting commands. It submits transactions when the blueprint is bundled
// and configuration is present, and otherwise provides setup guidance.
//
//   npm start                                 # status: blueprint + env + settings
//   npx tsx src/cli.ts settings-init [delayMs] # launch the Settings instance
//   npx tsx src/cli.ts pause | unpause         # propose + apply the pause flag
//   npx tsx src/cli.ts create <name> <lovelace>
//   npx tsx src/cli.ts redeem <createTxHash>
//   npx tsx src/cli.ts vesting-lock <lovelace> <beneficiary> <start> <end> <recovery>
//   npx tsx src/cli.ts vesting-claim <latestTxHash> [lovelace|all]

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log(
      "Build the on-chain component first:  just -f ../on-chain/Justfile build",
    );
    return;
  }

  const { giftCard, redeem } = getBundledValidators();
  const vesting = getBundledVestingValidator();
  console.log("Bundled on-chain blueprint:");
  console.log(`  gift_card (mint):  ${giftCard.length} hex chars`);
  console.log(`  redeem    (spend): ${redeem.length} hex chars`);
  console.log(`  vesting   (spend): ${vesting.length} hex chars`);
  console.log("");

  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }

  const deployment = loadDeployment();
  if (deployment === null) {
    console.log("Environment ready. No Settings instance yet; launch one with:");
    console.log("  npx tsx src/cli.ts settings-init");
    return;
  }
  const { settings } = await createGiftCardContractFromEnv({ env: env.env, deployment });
  try {
    const state = await settings.read();
    console.log(`Settings: pause_protocol = ${state.paused}`);
    if (state.pending) {
      const at = new Date(state.pending.applyAfter).toISOString();
      console.log(`  pending: pause_protocol = ${state.pending.paused} (apply after ${at})`);
    }
  } catch (err) {
    console.log(err instanceof Error ? err.message : String(err));
  }
}

function requireEnv(): GiftCardEnv {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: " +
        "just -f ../on-chain/Justfile build",
    );
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. ` +
        "See .env.example.",
    );
  }
  return env.env;
}

async function connect() {
  const env = requireEnv();
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${DEPLOYMENT_FILE} missing). Launch one first: ` +
        "npx tsx src/cli.ts settings-init",
    );
  }
  return createGiftCardContractFromEnv({ env, deployment });
}

async function connectVesting() {
  const env = requireEnv();
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${DEPLOYMENT_FILE} missing). Launch one first: ` +
        "npx tsx src/cli.ts settings-init",
    );
  }
  return createVestingContractFromEnv({ env, deployment });
}

function paymentCredential(address: string, label: string): Credential {
  const { pubKeyHash, scriptHash } = deserializeAddress(address);
  if (pubKeyHash) return { kind: "key", hash: pubKeyHash };
  if (scriptHash) {
    throw new Error(`${label} must be a key address for this CLI command.`);
  }
  throw new Error(`${label} does not contain a payment credential.`);
}

function parseLovelace(value: string): bigint {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error("lovelace must be a positive whole number");
  }
  return BigInt(value);
}

function parseTimestamp(value: string, label: string): number {
  const timestamp = Number(value);
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
    throw new Error(`${label} must be a non-negative POSIX millisecond timestamp`);
  }
  return timestamp;
}

async function vestingLock(
  lovelaceArg: string,
  beneficiaryAddress: string,
  startArg: string,
  endArg: string,
  recoveryArg: string,
): Promise<void> {
  const { contract, wallet, provider } = await connectVesting();
  const total = parseLovelace(lovelaceArg);
  const startTime = parseTimestamp(startArg, "startTime");
  const endTime = parseTimestamp(endArg, "endTime");
  const recoveryTime = parseTimestamp(recoveryArg, "recoveryTime");
  if (!(startTime < endTime && endTime < recoveryTime)) {
    throw new Error("schedule must satisfy startTime < endTime < recoveryTime");
  }

  const lockerAddress = await wallet.getChangeAddress();
  const datum: VestingDatum = {
    beneficiary: paymentCredential(beneficiaryAddress, "beneficiary"),
    locker: paymentCredential(lockerAddress, "locker"),
    vesting: [{ policyId: "", assetName: "", total }],
    startTime,
    endTime,
    recoveryTime,
  };
  const built = await contract.lock(datum);
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  console.log("Vesting lock created.");
  console.log(`  tx: ${built.txHash}`);
  console.log(`  script: ${contract.address}`);
}

async function vestingClaim(lockTxHash: string, lovelaceArg?: string): Promise<void> {
  const { contract, provider, wallet } = await connectVesting();
  const { utxo, datum } = await contract.getVestingUtxo(lockTxHash);
  const validFrom = contract.validFrom();
  const claimable = claimableAmount(
    datum,
    validFrom,
    contract.getLockedLovelace(utxo),
  );
  if (claimable <= 0n) {
    throw new Error("No ADA is currently claimable from this vesting UTxO.");
  }
  const amount =
    lovelaceArg === undefined || lovelaceArg === "all"
      ? claimable
      : parseLovelace(lovelaceArg);
  if (amount > claimable) {
    throw new Error(`requested ${amount} lovelace but only ${claimable} is claimable`);
  }
  const built = await contract.claim(utxo, datum, { validFrom, lovelace: amount });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, await wallet.getChangeAddress());
  console.log(`Claim submitted for up to ${claimable} lovelace.`);
  console.log(`  tx: ${built.txHash}`);
}

async function vestingRecover(lockTxHash: string): Promise<void> {
  const { contract, provider, wallet } = await connectVesting();
  const { utxo, datum } = await contract.getVestingUtxo(lockTxHash);
  const built = await contract.recover(utxo, datum);
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, await wallet.getChangeAddress());
  console.log("Vesting remainder recovered by the locker.");
  console.log(`  tx: ${built.txHash}`);
}

async function vestingStatus(lockTxHash: string): Promise<void> {
  const { contract, settings } = await connectVesting();
  const { utxo, datum } = await contract.getVestingUtxo(lockTxHash);
  const locked = contract.getLockedLovelace(utxo);
  const now = contract.validFrom();
  const state = await settings.read();
  console.log("Vesting status:");
  console.log(`  locked: ${locked} lovelace`);
  console.log(`  vested: ${claimableAmount(datum, now)} lovelace (cumulative)`);
  console.log(`  claimable: ${claimableAmount(datum, now, locked)} lovelace`);
  console.log(`  start_ms: ${datum.startTime}`);
  console.log(`  end_ms: ${datum.endTime}`);
  console.log(`  recovery_ms: ${datum.recoveryTime}`);
  console.log(`  pause_protocol: ${state.paused}`);
}

async function settingsInit(applyDelay: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);

  // On a local devnet, top the wallet up from the faucet so a fresh wallet has
  // funds + collateral. Amount is in ADA. No-op (and not needed) on Blockfrost.
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network: await resolveNetwork(env, provider),
    applyDelay,
  });
  await built.sign();
  await built.submit();
  const { txHash } = built;
  await waitForTx(provider, txHash, address);
  saveDeployment(deployment);

  console.log("Settings launched with pause_protocol = false.");
  console.log(`  tx: ${txHash}`);
  console.log(`  saved to ${DEPLOYMENT_FILE}; gift cards and vesting claims are bound to it.`);
}

async function setPaused(paused: boolean): Promise<void> {
  const { settings, provider, wallet } = await connect();
  const address = await wallet.getChangeAddress();

  // The settings validator rejects a proposal that doesn't change the value.
  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    console.log(`Already pause_protocol = ${paused}; nothing to do.`);
    return;
  }

  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
    console.log(`pause_protocol = ${paused} is already proposed; applying it.`);
  } else {
    const proposal = await settings.proposePaused(paused);
    await proposal.built.sign();
    await proposal.built.submit();
    const proposeTx = proposal.built.txHash;
    console.log(`Proposed pause_protocol = ${paused}.`);
    console.log(`  tx: ${proposeTx}`);
    await waitForTx(provider, proposeTx, address);
    applyAfter = proposal.applyAfter;
  }

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply it…`);
  await waitUntil(provider, applyAfter);

  const apply = await settings.apply();
  await apply.sign();
  await apply.submit();
  const applyTx = apply.txHash;
  await waitForTx(provider, applyTx, address);
  console.log(`Applied: pause_protocol = ${paused}.`);
  console.log(`  tx: ${applyTx}`);
}

async function create(tokenName: string, lovelace: string): Promise<void> {
  const { contract, wallet, provider } = await connect();

  const address = await wallet.getChangeAddress();
  const topped = await topupOnDevnet(provider, address, "10000"); // 10,000 ADA
  if (topped) console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);

  const built = await contract.createGiftCard(tokenName, { lovelace: BigInt(lovelace) });
  await built.sign(); // the wallet signs
  await built.submit();
  const { txHash } = built;
  await waitForTx(provider, txHash, address);

  console.log(`Gift card "${tokenName}" created.`);
  console.log(`  tx: ${txHash}`);
  console.log("Redeem it with:");
  console.log(`  npx tsx src/cli.ts redeem ${txHash}`);
}

async function redeem(createTxHash: string): Promise<void> {
  const { contract, provider, wallet } = await connect();

  const giftCardUtxo = await contract.getGiftCardUtxo(createTxHash);
  if (giftCardUtxo === undefined) {
    throw new Error(
      `No gift-card UTxO (output with an inline datum) found in tx ${createTxHash}.`,
    );
  }

  const built = await contract.redeemGiftCard(giftCardUtxo);
  await built.sign();
  await built.submit();
  const { txHash } = built;
  await waitForTx(provider, txHash, await wallet.getChangeAddress());

  console.log("Gift card redeemed; assets released to your wallet.");
  console.log(`  tx: ${txHash}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await printStatus();
      break;
    case "settings-init": {
      const delay = Number(args[0] ?? "0");
      if (!Number.isSafeInteger(delay) || delay < 0) {
        throw new Error("usage: settings-init [applyDelayMs]");
      }
      await settingsInit(delay);
      break;
    }
    case "pause":
      await setPaused(true);
      break;
    case "unpause":
      await setPaused(false);
      break;
    case "create":
      if (args.length < 2) {
        throw new Error("usage: create <tokenName> <lovelace>");
      }
      await create(args[0]!, args[1]!);
      break;
    case "redeem":
      if (args.length < 1) {
        throw new Error("usage: redeem <createTxHash>");
      }
      await redeem(args[0]!);
      break;
    case "vesting-lock":
      if (args.length < 5) {
        throw new Error(
          "usage: vesting-lock <lovelace> <beneficiaryAddress> <startMs> <endMs> <recoveryMs>",
        );
      }
      await vestingLock(args[0]!, args[1]!, args[2]!, args[3]!, args[4]!);
      break;
    case "vesting-claim":
      if (args.length < 1) {
        throw new Error("usage: vesting-claim <latestTxHash> [lovelace|all]");
      }
      await vestingClaim(args[0]!, args[1]);
      break;
    case "vesting-recover":
      if (args.length < 1) throw new Error("usage: vesting-recover <latestTxHash>");
      await vestingRecover(args[0]!);
      break;
    case "vesting-status":
      if (args.length < 1) throw new Error("usage: vesting-status <latestTxHash>");
      await vestingStatus(args[0]!);
      break;
    default:
      throw new Error(
        `Unknown command "${command}". ` +
          "Use: status | settings-init | pause | unpause | create | redeem | " +
          "vesting-lock | vesting-claim | vesting-recover | vesting-status",
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

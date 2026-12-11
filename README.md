# StreamVault

StreamVault is a Cardano linear-vesting vault for ADA payroll and grants. A
locker deposits lovelace for a beneficiary; the beneficiary can claim vested
funds over time, and the locker can recover the remainder after a recovery
deadline. **Team member:** `suncoke`.

## Architecture

| Component | Role |
|---|---|
| `on-chain/` | Aiken wrapper binds ContractsLibrary's reusable vesting checks to the project's Settings pause NFT. |
| `off-chain/` | MeshJS transaction builders, status helpers and CLI; reads validators from the CIP-57 blueprint. |
| `blueprint/` | On-chain build output at `blueprint/plutus.json`; not source. |
| `spec/vesting.md` | Protocol rules and transaction invariants. |

The datum uses the ContractsLibrary vesting ABI: beneficiary and locker
credentials, an asset bundle with original totals, and `start_time`,
`end_time`, and `recovery_time` in POSIX milliseconds. It is immutable.
At each claim, the validator calculates `floor(total * elapsed / duration)`
and requires the corresponding unvested remainder to stay at the same script
address with the same datum. Repeated claims are supported. A claim requires
the beneficiary credential; after `recovery_time`, the locker may recover
what remains. Recovery is deliberately not paused.

The on-chain wrapper calls
`contracts_library/vesting/linear.validate_claim` and
`validate_cancel` from the pinned `contracts-library-aiken` v0.1.0 package.
The off-chain component reuses `@contracts-library/meshjs` v0.2.0 datum,
redeemer, arithmetic and transaction-parts helpers, then attaches the
project's Settings-parameterized validator for claims and recovery. Claims
include the configured Settings UTxO as a reference input. While its
`pause_protocol` flag is true, claims fail; new locks can still be created.
The Settings lifecycle and provider wiring are reused from the
cardano-init scaffold.

The scaffold's gift-card example remains available as legacy sample code in
`on-chain/validators/giftcard.ak` and the `create`/`redeem` CLI commands. It is
not part of StreamVault's primary protocol.

## Build, test and configure

```bash
just build
just test
just clean
```

The on-chain build writes `blueprint/plutus.json` before the off-chain build
bundles it. Tests are offline by default; the Yaci devnet gift-card and vesting
integration tests are skipped when no `INDEXER_URL` is configured or the
blueprint is absent. Yaci DevKit has no aarch64 build on this build machine, so
this environment uses the gated/skipped devnet e2e and preprod transactions as
the live evidence. On x86_64, `just test` with a running devnet executes both
integrations. The off-chain commands use the shared root `.env` connection
variables and `off-chain/.env.local` for secrets such as `MNEMONIC`,
`BLOCKFROST_PROJECT_ID`, and optional `KOIOS_API_KEY`. Never commit credentials.
With no `INDEXER_URL`, set `PROVIDER=koios` or `PROVIDER=blockfrost`. Preprod
defaults to Koios when `BLOCKFROST_PROJECT_ID` is unset.

Launch Settings before using vesting transactions:

```bash
just -f off-chain/Justfile settings-init
just -f off-chain/Justfile pause
just -f off-chain/Justfile unpause
```

`pause` and `unpause` propose then apply the Settings change. The lock command
does not need Settings to be unpaused; claims do. Recovery is allowed during a
pause.

## Lock, claim and recover

The CLI lock command accepts lovelace and POSIX millisecond timestamps. It
uses the connected wallet as locker and a key payment address as beneficiary:

```bash
just -f off-chain/Justfile vesting-lock \
  <lovelace> <beneficiary-address> <start-ms> <end-ms> <recovery-ms>
just -f off-chain/Justfile vesting-status <latest-tx-hash>
just -f off-chain/Justfile vesting-claim <latest-tx-hash> [lovelace|all]
just -f off-chain/Justfile vesting-recover <latest-tx-hash>
```

Use the latest transaction hash that created the current live vesting output
(the lock transaction initially, then the latest claim transaction). A claim
withdraws all ADA newly vested at its validity lower bound by default; pass a
smaller lovelace amount for a partial claim. Calling it again later claims the
newly vested portion. The wallet submitting a claim must be the beneficiary;
recovery must be submitted by the locker after the deadline.

`VestingContract`, `vestedAmount`, `claimableAmount`, and datum decoding are
also exported from `off-chain/src/vesting.ts` for MeshJS clients. The
ContractsLibrary ABI supports key and script credentials; the provided CLI
currently accepts key beneficiary addresses.

## Browser frontend

Run the lightweight, read-only frontend against Cardano preprod:

```bash
cp frontend/.env.example frontend/.env
just frontend
```

Open the local URL printed by the server (default `http://127.0.0.1:4173`).
The app previews linear vesting schedules, calculates current vested and
claimable ADA from values you enter, detects CIP-30 wallets, and displays the
configured protocol status. It does not query chain balances or submit
transactions. Wallet connection only requests the wallet's address; lock and
claim transactions continue to use the CLI commands below.

Edit `frontend/.env` to set preprod deployment details after deployment.
`BLOCKFROST_PROJECT_ID` is optional and is never sent to the browser. The UI
does not make provider requests, so it remains usable without a provider key.
Unset script and Settings values display as pending deployment; an unset
pause flag displays as unconfigured rather than assuming the protocol is
paused or active.

## Attribution and deployment

The project started from the
[cardano-init](https://github.com/input-output-hk/cardano-init) Aiken/MeshJS
scaffold, including its shared `.env` convention, Settings integration and
gift-card example. StreamVault's Settings-gated vesting wrapper, CLI
integration, pure helper tests, documentation and vesting specification are
the project-specific additions. Linear vesting validation and its off-chain
datum/transaction helpers are reused from the pinned ContractsLibrary packages;
the Settings validator ships precompiled in `@contracts-library/meshjs` and is
not part of this repository's blueprint. ContractsLibrary is pre-release and
unaudited; keep its Aiken and npm package versions pinned together.

### Preprod deployment

**Funding verified via Koios:** the wallet
[`addr_test1qqg29spmqrnzvvnh4hdq72vvyvj6qfc3tqw8x3zpaxztt9c8j6evxqaltgdque97jpdylnmnf3dc26qlt4uapjnjc7eql3tw9x`](https://preprod.cardanoscan.io/address/addr_test1qqg29spmqrnzvvnh4hdq72vvyvj6qfc3tqw8x3zpaxztt9c8j6evxqaltgdque97jpdylnmnf3dc26qlt4uapjnjc7eql3tw9x)
has **10 ADA** (10,000,000 lovelace), from faucet transaction
[`2a2a69233ab757152933ed7b7c25394ca7299ba154e32044e5056840d5168613`](https://preprod.cardanoscan.io/transaction/2a2a69233ab757152933ed7b7c25394ca7299ba154e32044e5056840d5168613).

**Deployment pending:** this is below the 50 ADA funding threshold in the
deployment brief and does not cover both the requested 10 ADA vesting lock and
transaction fees after launching Settings. No Settings or vesting transactions
were submitted. The Settings policy ID, vesting script address, and deployment
transaction hashes will be recorded here after a sufficiently funded
deployment.

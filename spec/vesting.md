# StreamVault linear vesting

This specification describes the production flow implemented by
`on-chain/validators/vesting.ak` and `off-chain/src/vesting.ts`. The reusable
vesting data model and validation predicates come from
`contracts-library-aiken` v0.1.0; this project adds the Settings claim gate.

## Actors and value

- **Locker:** funds an ADA vesting instance and may recover its remainder after
  `recovery_time`.
- **Beneficiary:** receives the linear vesting and authorizes claims.
- **Settings admin:** owns the ContractsLibrary Settings instance and manages
  `pause_protocol`.

The locked value is lovelace. The datum schema supports a bundle of native
assets as defined by ContractsLibrary, while the current StreamVault CLI
creates ADA-only instances.

## Datum and redeemer

The immutable ContractsLibrary `VestingDatum` is:

```text
beneficiary: Credential
locker: Credential
vesting: List<VestedAsset { policy, name, total }>
start_time: Int
end_time: Int
recovery_time: Int
```

Credentials are key or script credentials. Times are POSIX milliseconds.
For each asset, `total` is its original schedule amount. The schedule must
satisfy `start_time < end_time < recovery_time`. Bundle entries must be
strictly ordered by policy/name and non-negative, as enforced by the library.

The redeemer is `Claim` (constructor 0) or `Cancel` (constructor 1). `Cancel`
is the ContractsLibrary action for locker recovery; it is not an early
beneficiary cancellation.

## Claim and recovery validation

For each asset and validity-range lower bound `now`, the amount vested is

```text
0                                      when now <= start_time
total * (now - start_time) / duration  when start_time < now < end_time
total                                  when now >= end_time
```

Division floors to an integer. A claim requires a finite lower validity bound,
beneficiary authorization, a well-formed schedule and bundle, and enough
continuing value to preserve every asset's unvested remainder at the same
full script address with the same inline datum. Before `end_time`, each live
instance must retain a separate continuation; at or after `end_time`, it may
be fully drained. The datum remains unchanged, so successive spends calculate
the cumulative vested amount from the original schedule and the current
locked value represents what has not yet been claimed.

The StreamVault wrapper reads the Settings UTxO by its parameterized NFT on a
claim. A missing/malformed Settings reference fails validation, and
`pause_protocol = True` blocks claims. A lock is an ordinary payment to the
script and is not pause-gated.

Recovery requires the locker credential and a validity range provably
entirely after `recovery_time`; it recovers the remaining locked value and is
not pause-gated. Neither action can change the datum terms. The lock builder
validates the schedule and value using the ContractsLibrary helper.

## Transactions

### Lock

- Payer funds the output at the Settings-parameterized vesting address.
- Output carries the immutable datum inline and at least the scheduled ADA.
- `beneficiary` and `locker` credentials and all schedule values are fixed.

### Claim

- Beneficiary submits the live vesting UTxO, its Settings UTxO as a reference
  input, and `Claim`.
- ContractsLibrary constructs a continuation holding the unvested remainder;
  newly vested value goes to the beneficiary wallet's change.
- Claim requires the beneficiary's key signature or the script credential's
  authorization, according to the datum.

### Recover

- Locker submits the live vesting UTxO with `Cancel` after the recovery time.
- No continuing vesting output is required; remaining value goes to the
  locker wallet's change.

## Invariants

1. Cumulative claims never exceed the amount vested at the transaction's
   validity lower bound.
2. Before full vesting, all unvested value remains locked at the same address
   with the same datum and per-instance separation.
3. Only the beneficiary can claim; only the locker can recover.
4. No recovery is possible at or before `recovery_time`.
5. Claims fail while the bound Settings instance is paused; locks and recovery
   remain available.

## Implementation and tests

- Settings-gated wrapper: `on-chain/validators/vesting.ak`.
- Reusable logic: `contracts_library/vesting/linear` from pinned
  `contracts-library-aiken` v0.1.0.
- MeshJS datum, redeemer, schedule and transaction helpers:
  `@contracts-library/meshjs` v0.2.0, adapted to the Settings-bound script.
- Offline validator tests cover pre-start claim rejection, partial and
  repeated claims, over-claim rejection, wrong beneficiary, paused claim,
  early recovery rejection and successful post-deadline recovery.
- Offline TypeScript tests cover schedule arithmetic, repeated claims and
  datum/redeemer serialization. Devnet integration is optional and skipped
  without a configured local indexer.

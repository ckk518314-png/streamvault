# StreamVault linear vesting protocol

> Specification for the `vesting` spending validator in
> `on-chain/validators/vesting.ak`, with the off-chain arithmetic in
> `off-chain/src/vesting.ts`. See `README.md` (§ StreamVault) for the
> user-facing summary.

## Overview

A **locker** pays `total_amount` lovelace to the `vesting` script address
with an inline datum describing a linear schedule. The **beneficiary** —
and only the beneficiary — may then claim the lovelace as it vests between
`start_time` and `end_time` (POSIX ms), or cancel the whole lock before the
schedule starts. An **admin** can pause the protocol through the same
contracts-library Settings instance the gift card uses; while paused, no
`vesting` spend (claim or cancel) validates.

## Actors

| Actor       | Role                                                                 |
|-------------|----------------------------------------------------------------------|
| Locker      | Funds the lock: pays `total_amount` to the script with the datum.    |
| Beneficiary | Signs claims and a pre-start cancel; receives the vested lovelace.   |
| Admin       | Owns the Settings instance: launches it and proposes/applies `pause_protocol`. |

## Datum

`VestingDatum { beneficiary, total_amount, start_time, end_time, claimed_amount }`

- `beneficiary: VerificationKeyHash` — must be an extra signatory on every spend.
- `total_amount: Int` — lovelace vesting over the schedule (`> 0`).
- `start_time`, `end_time: Int` — POSIX ms, `end_time > start_time`.
- `claimed_amount: Int` — lovelace already claimed, `0 <= claimed_amount <= total_amount`.

Settings are not in the datum. Which Settings instance gates the validator
is fixed by its parameters, like the gift card's `redeem` validator.

## Validator

### `vesting` (spending validator)

Parameters:

- `settings_policy: PolicyId`: the policy id of the settings NFT.
- `settings_token_name: AssetName`: the asset name of the settings NFT.

Redeemer: `Action = Claim { amount } | Cancel`.

Common rules for both redeemers: a reference input holds the settings NFT
with a `ProtocolSettings { pause_protocol }` datum read via
`protocol_settings.read` and `pause_protocol` is `False`; the beneficiary
is in `extra_signatories`; the datum is well-formed as above.

#### `Claim { amount }`

Let `now` be the transaction validity range's effective lower bound
(its finite lower bound, `+1` if exclusive) and
`vested = total_amount * min(now - start_time, end_time - start_time) / (end_time - start_time)`
(integer division truncating toward zero; `0` at/before the start, the full
`total_amount` at/after the end).

- `now >= start_time`, `amount > 0`, and `claimed_amount + amount <= vested`.
- If `claimed_amount + amount < total_amount`: exactly one output pays back
  to the spent input's full address. It carries the datum with
  `claimed_amount` increased by `amount` (inline datum, or a datum hash of
  it), its lovelace is the spent input's lovelace minus exactly `amount`,
  and any non-lovelace assets are preserved.
- If `claimed_amount + amount == total_amount` (the final claim): no output
  pays back to the script address; the UTxO drains.

The validator does not prescribe the payout output's address; the
beneficiary's signature plus the ledger balance rule govern where the
claimed lovelace goes.

#### `Cancel`

- The validity range is entirely before `start_time`
  (`interval.is_entirely_before`), so inclusion is provably pre-start.
- No output pays back to the script address.

At or after `start_time`, `Cancel` always fails.

## Transactions

### Lock

| | |
|---|---|
| Inputs  | The locker's funding UTxOs. |
| Outputs | `total_amount` lovelace at the `vesting(settings_policy, settings_token_name)` address with the inline `VestingDatum`, `claimed_amount = 0`. |

Locking is a plain payment; no mint/burn or lock-validation script is
involved (as with gift-card creation).

### Claim

| | |
|---|---|
| Inputs  | The locked UTxO, plus funding/change UTxOs of the beneficiary's wallet. |
| Reference inputs | The Settings UTxO. |
| Outputs | The claimed lovelace to the beneficiary (via their wallet's change), and — unless final — the continuing UTxO described above. |

### Cancel (before start)

As Claim, with redeemer `Cancel`, a validity range ending before
`start_time`, and no continuing output.

## Invariants

1. **Beneficiary only.** No spend validates without the beneficiary in
   `extra_signatories`.
2. **Never ahead of the schedule.** Cumulative claims never exceed the
   linear vested amount at the spending transaction's lower validity bound.
3. **Conservation.** Each partial claim reduces the locked lovelace by
   exactly the claimed amount and records it in `claimed_amount`; the
   final claim is exactly the unclaimed remainder of `total_amount`.
4. **No unvested exit.** After `start_time` there is no path that moves
   unvested funds out: `Cancel` fails and over-claims fail.
5. **Pause.** While the bound Settings instance has `pause_protocol = True`,
   no claim or cancel validates.

## Out of scope

- MeshJS lock/claim/cancel transaction builders (only the pure vesting
  arithmetic in `off-chain/src/vesting.ts` is implemented).
- Native tokens vesting (the datum and rules are lovelace-only; extra
  non-lovelace assets on a locked UTxO are preserved, not vested).
- A locker/third-party cancel or recovery path after `start_time`; a
  funder of a bad schedule's remedy is the Settings pause, not a reclaim.
- Changing the beneficiary or schedule once locked.

## Implementation

- Validator: `on-chain/validators/vesting.ak` (tests in the same file).
- Arithmetic mirror: `off-chain/src/vesting.ts` (`vestedAmount`,
  `claimableAmount`), tested in `off-chain/src/vesting.test.ts`.
- Compiled validator: `blueprint/plutus.json` (`vesting.vesting.spend`)
  after `just build`.

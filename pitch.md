# StreamVault

## Cardano vesting, made explicit

**A linear-vesting vault for grants and payroll, with on-chain claims and an
emergency pause.**

**Hackathon pitch · Preprod prototype · Team: suncoke (solo)**

StreamVault turns a funding promise into a dated on-chain schedule: lock ADA
once, let a beneficiary claim what has vested, and let the original locker
recover only the remainder after a stated recovery deadline.

**The opportunity:** make grant and payroll disbursement more legible without
asking recipients to trust a spreadsheet—or asking them to surrender custody
of already vested funds.

**Where it stands:** Aiken validator and MeshJS CLI implemented; a 10 ADA
lock and a subsequent claim are recorded on Cardano preprod. This is a
prototype, not a mainnet-ready or audited service.

<!-- pagebreak -->

## The problem—and the product

### Funding promises are hard to verify

Grant awards, contributor compensation, and token allocations commonly depend
on schedules maintained by people and tools outside the payment itself.
Recipients may have to reconcile a promised timeline with manual transfers,
while administrators coordinate approvals, timing, and exceptions. That can
make the rules and remaining balance difficult to inspect.

This is the problem StreamVault is designed to address—not a claim that every
Cardano organization currently works this way.

### One schedule, enforced at the script

A locker creates a vault with a beneficiary, the original scheduled amount,
and start, end, and recovery times. The schedule is linear. The beneficiary
can claim the amount newly vested so far; the unvested remainder stays in a
continuing output under the same datum. After the recovery deadline, the
locker can recover whatever remains.

A separate Settings NFT identifies the protocol's Settings instance. If its
`pause_protocol` flag is true, claims are blocked. A pause does not block new
locks or post-deadline recovery.

**Value proposition:** transparent terms, repeatable claims, and explicit
roles—while the user retains normal wallet control over the transaction they
submit.

<!-- pagebreak -->

## How it works

| Action | Who submits | On-chain rule | Outcome |
|---|---|---|---|
| **Lock** | Locker | Fix beneficiary, amount, and valid schedule (`start < end < recovery`) in the datum. | ADA enters a vesting output. Locking is not pause-gated. |
| **Claim** | Beneficiary | Claim against the schedule at the transaction's validity lower bound; include the Settings reference input. | Newly vested ADA goes to the beneficiary; before full vesting, the unvested remainder continues at the same script and datum. |
| **Recover** | Locker | Require the validity range to be entirely after the recovery time. | Remaining locked ADA returns to the locker; recovery is not pause-gated. |
| **Pause claims** | Settings admin | Set the Settings instance's `pause_protocol` flag. | Claims fail while paused; lock and recovery remain available. |

```text
Locker ── lock + immutable terms ──▶ Vesting output
                                      │
                          beneficiary claim (if unpaused)
                                      ├──▶ vested ADA to beneficiary
                                      └──▶ unvested remainder stays locked

Locker ── recover after deadline ───▶ remaining ADA to locker
Settings NFT reference input ───────▶ claim pause check
```

Vested value is calculated from the original schedule using integer division:
`floor(total × elapsed / duration)`, capped at the original total. Repeated
claims are supported; each claim can take only the newly vested portion.

**Current scope:** the library data model supports native-asset bundles, but
the current StreamVault CLI creates ADA-only vaults. CLI beneficiary addresses
are currently key-payment addresses.

<!-- pagebreak -->

## Live preprod evidence

The repository's deployment record reports Koios verification on Cardano
preprod. These are test-network transactions and addresses, not mainnet
deployments.

### Deployed references

- **Vesting script address:** [`addr_test1wq48j3wg5dphal0ytcv96hl9cmg43rexq36s5rm9573lt4s4uasua`](https://preprod.cardanoscan.io/address/addr_test1wq48j3wg5dphal0ytcv96hl9cmg43rexq36s5rm9573lt4s4uasua)
- **Settings script address:** [`addr_test1wqf44p4cq68kgpjf6ma6ykddfugjhzl4hsl75hke7kqxkpg0g4pqj`](https://preprod.cardanoscan.io/address/addr_test1wqf44p4cq68kgpjf6ma6ykddfugjhzl4hsl75hke7kqxkpg0g4pqj)
- **Settings NFT policy ID:** `135a86b8068f640649d6fba259ad4f112b8bf5bc3fea5ed9f5806b05` (asset name `settings`; this is the Settings NFT policy, not a StreamVault token)

### End-to-end transaction trail

1. **Fund test wallet:** 10,000 tADA faucet transaction [`2a2a69233ab757152933ed7b7c25394ca7299ba154e32044e5056840d5168613`](https://preprod.cardanoscan.io/transaction/2a2a69233ab757152933ed7b7c25394ca7299ba154e32044e5056840d5168613)
2. **Initialize Settings** with `pause_protocol = false`: [`eacfb4c861c724e4880e4432b97b3401ad0e400886f62e231bc5d0af8963efe2`](https://preprod.cardanoscan.io/transaction/eacfb4c861c724e4880e4432b97b3401ad0e400886f62e231bc5d0af8963efe2)
3. **Lock 10 ADA** for a 30-minute schedule, with recovery after one hour: [`796056b8df99fefc033a3e036555592931ea3af46af8dd11a0c1215db36ea489`](https://preprod.cardanoscan.io/transaction/796056b8df99fefc033a3e036555592931ea3af46af8dd11a0c1215db36ea489)
4. **Claim:** [`98d91f630f6be3a2af17fa6bc4e215cc892c8353b7ced0ac2ef598356d882fdc`](https://preprod.cardanoscan.io/transaction/98d91f630f6be3a2af17fa6bc4e215cc892c8353b7ced0ac2ef598356d882fdc). README records 886,922 lovelace accrued at submission.

This evidence demonstrates deployment, Settings initialization, a funded
vesting output, and a claim. It does **not** establish production usage,
mainnet readiness, or an audit.

<!-- pagebreak -->

## Why Cardano—and this foundation

### Cardano

StreamVault expresses a vesting schedule as an eUTXO: value, immutable terms,
and the validator's continuation rules are visible in the transaction
history. Script validation can require the unvested remainder to remain
locked, restrict claims to the beneficiary, and restrict recovery to the
locker after a deadline. ADA and native assets share Cardano's transaction
model; the current CLI intentionally starts with ADA only.

### ContractsLibrary

The pinned ContractsLibrary Aiken package provides reusable linear-vesting
validation; its MeshJS package supplies datum, redeemer, arithmetic, and
transaction helpers. StreamVault adds the Settings-bound claim gate. Reusing
these components avoids rebuilding the same schedule mechanics, while
keeping the dependency boundary visible and version-pinned.

**Risk to acknowledge:** the ContractsLibrary packages are pre-release and
unaudited, per the project documentation. The Aiken and npm package versions
must remain compatible and be bumped together.

### cardano-init

The project began with the cardano-init Aiken/MeshJS scaffold. It supplies
the component structure, shared `.env` convention, Settings integration, and
build/test orchestration. StreamVault's vesting wrapper, CLI flow, tests, and
specification are project-specific additions.

<!-- pagebreak -->

## Market: a focused wedge, not a market-size claim

### Initial users to learn from

- Cardano grant programs distributing milestone-based or time-based awards.
- DAOs and foundations paying contributors on a fixed vesting schedule.
- Teams coordinating token or ADA compensation for contributors.
- Organizations that want recipients to inspect a schedule and claim without
  relying on an operator to initiate every installment.

These are target use cases, not confirmed customers, users, or partnerships.
No total-addressable-market figure is asserted: sizing would require verified
counts of eligible organizations, their payment volume, and willingness to
adopt on-chain vesting.

### Why a vault can be useful

The protocol makes payment terms inspectable at the output, rather than only
in a private tracker. Beneficiary-driven claims reduce the need for repeated
administrator-sent payments. A Settings pause provides an emergency control
for claims, with explicit boundaries: it does not stop locks or recovery.

### Adoption questions to validate

Will grant managers accept self-service claims? Which schedules, approvals,
reporting, and recipient workflows do they need? Is a protocol-level vault
enough, or do they need a hosted payroll/grant dashboard and integrations?
These are product discovery questions; the current CLI and read-only
frontend do not yet answer them.

<!-- pagebreak -->

## Business model: protocol plus workflow software

### 1. Protocol fee on lock — proposed

A future deployment could charge a clearly disclosed fee when a vault is
created. Fee rate, collection method, and governance are **not decided or
implemented**. Any rate or revenue forecast would be an estimate, not current
performance. The design must avoid hidden deductions and show the net amount
that will be scheduled before submission.

### 2. B2B payroll and grant SaaS — proposed

A hosted product could help organizations prepare schedules in batches,
manage recipient communications, track claims, and export records. A
subscription or usage-based plan is a **commercial hypothesis**; pricing,
support costs, and customer demand have not been validated. Core on-chain
vesting rules should remain independently inspectable.

### How to validate before pricing

Interview grant administrators and recipients; test setup and claim flows;
measure where manual work remains; then trial a small pilot only after
security and operational readiness. Do not treat testnet transactions as
paid usage, customer traction, or revenue.

<!-- pagebreak -->

## Roadmap, risks, and team

### Proposed roadmap (sequence, not a delivery-date promise)

1. **Harden the prototype:** review validator invariants, improve transaction
   and status UX, and document operational recovery procedures.
2. **Independent security review:** assess the StreamVault wrapper, Settings
   integration, dependencies, and off-chain transaction construction; resolve
   findings before production use.
3. **Validate workflows:** interview grant and payroll operators; test
   recipient-facing flows and administration with non-production funds.
4. **Mainnet readiness:** pin and review dependency versions, establish
   monitoring and incident procedures, test fee disclosure if pursued, and
   deploy only after security and governance decisions are complete.

### Security and operational risks

- **Unaudited code and dependencies:** no independent audit is documented.
  ContractsLibrary is pre-release and unaudited; defects could lock or
  misdirect funds. Mainnet deployment should wait for review.
- **Pause authority:** the Settings admin can block claims by pausing. The
  pause does not block locks or recovery, and may remain active until changed.
  Admin-key security and pause governance need a deliberate policy.
- **Fixed terms:** a mistaken beneficiary or timestamp is not editable after
  locking. Confirm the transaction and schedule before signing.
- **Time and transaction assumptions:** claims use the validity lower bound;
  recovery must be provably after its deadline. Wallet, provider, and
  transaction-construction failures remain possible.
- **Scope limits:** the current CLI creates ADA-only vaults and key-payment
  beneficiaries. It is not a general-purpose payroll system.

### Team

**suncoke — solo builder.** No additional team members, partnerships,
customers, or operating metrics are claimed here.

**Ask:** help validate the grant/payroll workflow and review the security and
governance assumptions before any mainnet launch.

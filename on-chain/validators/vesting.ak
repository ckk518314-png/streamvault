use aiken/collection/list
use cardano/address.{VerificationKey}
use cardano/assets.{AssetName, PolicyId, from_lovelace}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference, Transaction, placeholder}
use contracts_library/vesting/linear
use contracts_library/vesting/types.{Cancel, Claim, VestingDatum, VestingRedeemer, VestedAsset}
use helpers.{
  mock_output_reference, mock_script_address, test_beneficiary, test_locker,
  test_settings_policy, test_settings_token_name, test_stranger, with_settings,
  with_signatories, with_valid_from,
}
use protocol_settings

// StreamVault adds the existing Settings pause gate around the reusable
// ContractsLibrary vesting predicates. Claim is paused; post-deadline recovery
// remains available to the locker.
validator vesting(settings_policy: PolicyId, settings_token_name: AssetName) {
  spend(
    datum: Option<VestingDatum>,
    redeemer: VestingRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(vesting_datum) = datum
    when redeemer is {
      Claim -> {
        let settings =
          protocol_settings.read(tx, settings_policy, settings_token_name)
        expect !settings.pause_protocol
        expect Some(own_input) =
          list.find(tx.inputs, fn(input) { input.output_reference == own_ref })
        linear.validate_claim(vesting_datum, own_input.output, tx)
      }
      Cancel -> linear.validate_cancel(vesting_datum, tx)
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const test_start = 1_000_000

const test_end = 2_000_000

const test_recovery = 3_000_000

const test_total = 10_000_000

const test_mid = 1_500_000

fn datum() -> VestingDatum {
  VestingDatum {
    beneficiary: VerificationKey(test_beneficiary),
    locker: VerificationKey(test_locker),
    vesting: [VestedAsset { policy: "", name: "", total: test_total }],
    start_time: test_start,
    end_time: test_end,
    recovery_time: test_recovery,
  }
}

fn own_input(datum: VestingDatum, lovelace: Int) -> Input {
  Input {
    output_reference: mock_output_reference(0),
    output: Output {
      address: mock_script_address(),
      value: from_lovelace(lovelace),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn script_output(datum: VestingDatum, lovelace: Int) -> Output {
  Output {
    address: mock_script_address(),
    value: from_lovelace(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn claim_tx(datum: VestingDatum, locked: Int, outputs: List<Output>, now: Int) -> Transaction {
  Transaction { ..placeholder, inputs: [own_input(datum, locked)], outputs }
    |> with_valid_from(now)
    |> with_signatories([test_beneficiary])
    |> with_settings(False)
}

fn run_vesting(
  datum: VestingDatum,
  redeemer: VestingRedeemer,
  tx: Transaction,
) -> Bool {
  vesting.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    redeemer,
    mock_output_reference(0),
    tx,
  )
}

test success_partial_claim_at_midpoint() {
  let datum = datum()
  // Half the schedule has vested; the library requires at least 5 ADA to
  // remain locked. Returning 7 ADA exercises a smaller, partial withdrawal.
  let tx = claim_tx(datum, test_total, [script_output(datum, 7_000_000)], test_mid)
  run_vesting(datum, Claim, tx)
}

test success_second_partial_claim() {
  let datum = datum()
  let tx = claim_tx(datum, 7_000_000, [script_output(datum, 5_000_000)], test_mid)
  run_vesting(datum, Claim, tx)
}

test fail_claim_before_start() fail {
  let datum = datum()
  let tx =
    claim_tx(datum, test_total, [script_output(datum, test_total - 1)], test_start - 1)
  run_vesting(datum, Claim, tx)
}

test fail_over_claim_beyond_vested() fail {
  let datum = datum()
  // At the midpoint at least 5 ADA must remain; this output leaves only 4 ADA.
  let tx = claim_tx(datum, test_total, [script_output(datum, 4_000_000)], test_mid)
  run_vesting(datum, Claim, tx)
}

test fail_claim_with_wrong_signer() fail {
  let datum = datum()
  let tx =
    claim_tx(datum, test_total, [script_output(datum, 5_000_000)], test_mid)
      |> with_signatories([test_stranger])
  run_vesting(datum, Claim, tx)
}

test fail_claim_when_paused() fail {
  let datum = datum()
  let tx =
    claim_tx(datum, test_total, [script_output(datum, 5_000_000)], test_mid)
      |> with_settings(True)
  run_vesting(datum, Claim, tx)
}

test fail_recover_before_recovery_time() fail {
  let datum = datum()
  let tx =
    Transaction { ..placeholder, inputs: [own_input(datum, test_total)] }
      |> with_valid_from(test_recovery)
      |> with_signatories([test_locker])
  run_vesting(datum, Cancel, tx)
}

test success_recover_after_recovery_time() {
  let datum = datum()
  let tx =
    Transaction { ..placeholder, inputs: [own_input(datum, 4_000_000)] }
      |> with_valid_from(test_recovery + 1)
      |> with_signatories([test_locker])
  run_vesting(datum, Cancel, tx)
}

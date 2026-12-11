use aiken/crypto.{VerificationKeyHash}
use aiken/interval
use cardano/address
use cardano/assets.{add, from_lovelace, zero}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/settings/types.{SettingsDatum}
use protocol_settings.{ProtocolSettings}

pub const test_token_name = "hello world"

pub const test_policy_id =
  #"00000000000000000000000000000000000000000000000000000000"

pub const test_settings_policy =
  #"11111111111111111111111111111111111111111111111111111111"

pub const test_settings_token_name = "settings"

/// Payment key hash of the default test beneficiary (e.g. a vesting schedule).
pub const test_beneficiary: VerificationKeyHash =
  #"22222222222222222222222222222222222222222222222222222222"

pub const test_locker: VerificationKeyHash =
  #"55555555555555555555555555555555555555555555555555555555"

/// A key hash that is *not* the test beneficiary — used for wrong-signer tests.
pub const test_stranger: VerificationKeyHash =
  #"33333333333333333333333333333333333333333333333333333333"

/// Dummy script hash for mock script-locked inputs/outputs in tests.
pub const test_script_hash =
  #"44444444444444444444444444444444444444444444444444444444"

/// The mock script address built from `test_script_hash`.
pub fn mock_script_address() -> address.Address {
  address.from_script(test_script_hash)
}

pub fn mock_output_reference(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

pub fn mock_input(output_reference: OutputReference) -> Input {
  Input {
    output_reference,
    output: Output {
      // A minimal payment address backed by a dummy verification-key hash.
      address: address.from_verification_key(
        #"00000000000000000000000000000000000000000000000000000000",
      ),
      value: zero,
      datum: NoDatum,
      reference_script: None,
    },
  }
}

/// The Settings UTxO as a reference input: the settings NFT plus ADA, with
/// `pause_protocol` as the current value.
pub fn mock_settings_input(pause_protocol: Bool) -> Input {
  let current: Data = ProtocolSettings { pause_protocol }
  Input {
    output_reference: mock_output_reference(9),
    output: Output {
      address: address.from_script(test_settings_policy),
      value: from_lovelace(2_000_000)
        |> add(test_settings_policy, test_settings_token_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

/// A transaction carrying the Settings UTxO as a reference input.
pub fn with_settings(tx: Transaction, pause_protocol: Bool) -> Transaction {
  Transaction { ..tx, reference_inputs: [mock_settings_input(pause_protocol)] }
}

/// A transaction valid from `lower_bound` (POSIX ms, inclusive) onwards.
pub fn with_valid_from(tx: Transaction, lower_bound: Int) -> Transaction {
  Transaction { ..tx, validity_range: interval.after(lower_bound) }
}

/// A transaction valid up to and including `upper_bound` (POSIX ms).
pub fn with_valid_until(tx: Transaction, upper_bound: Int) -> Transaction {
  Transaction { ..tx, validity_range: interval.before(upper_bound) }
}

/// A transaction whose extra signatories are exactly `signatories`.
pub fn with_signatories(
  tx: Transaction,
  signatories: List<VerificationKeyHash>,
) -> Transaction {
  Transaction { ..tx, extra_signatories: signatories }
}

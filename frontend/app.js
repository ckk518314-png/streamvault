import { claimableAmount, formatAda, parseAda, vestedAmount } from "./vesting.mjs";

const byId = (id) => document.getElementById(id);
const lovelace = 1_000_000n;

function toLocalInput(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function setDefaultDates() {
  const now = new Date();
  now.setSeconds(0, 0);
  const end = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  const recovery = new Date(end.getTime() + 30 * 24 * 60 * 60 * 1000);
  byId("plan-start").value = toLocalInput(now);
  byId("plan-end").value = toLocalInput(end);
  byId("plan-recovery").value = toLocalInput(recovery);
  byId("claim-start").value = toLocalInput(now);
  byId("claim-end").value = toLocalInput(end);
}

function timestamp(input) {
  if (!input.value) return null;
  const value = new Date(input.value).getTime();
  return Number.isSafeInteger(value) ? value : null;
}

function progressFor(total, start, end, now) {
  if (total <= 0n || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return 0;
  const vested = vestedAmount(total, start, end, now);
  return Number((vested * 10_000n) / total) / 100;
}

function formatShortDate(value) {
  if (!Number.isSafeInteger(value)) return "—";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "2-digit" }).format(value).toUpperCase();
}

function updatePlanPreview() {
  const amountInput = byId("plan-amount");
  const start = timestamp(byId("plan-start"));
  const end = timestamp(byId("plan-end"));
  let total = 0n;
  try {
    total = parseAda(amountInput.value);
  } catch {
    byId("chart-total").textContent = "— ADA";
  }
  const valid = start !== null && end !== null && end > start && total > 0n;
  const now = Date.now();
  const percent = valid ? progressFor(total, start, end, now) : 0;
  const vested = valid ? vestedAmount(total, start, end, now) : 0n;
  const x = 32 + 552 * percent / 100;
  const y = 180 - 150 * percent / 100;
  byId("chart-point").setAttribute("cx", String(x));
  byId("chart-point").setAttribute("cy", String(y));
  byId("chart-point-halo").setAttribute("cx", String(x));
  byId("chart-point-halo").setAttribute("cy", String(y));
  byId("chart-current-line").setAttribute("x1", String(x));
  byId("chart-current-line").setAttribute("x2", String(x));
  byId("chart-progress").setAttribute("d", `M32 180 L${x} ${y}`);
  byId("chart-area").setAttribute("d", `M32 180 L${x} ${y} L${x} 180 Z`);
  byId("chart-total").textContent = total > 0n ? `${formatAda(total)} ADA` : "— ADA";
  byId("plan-vested").innerHTML = `${formatAda(vested)} <small>ADA</small>`;
  byId("plan-progress").textContent = `${percent.toFixed(1)}%`;
  byId("plan-progress-bar").style.width = `${percent}%`;
  byId("chart-start-label").textContent = start === null ? "START" : formatShortDate(start);
  byId("chart-end-label").textContent = end === null ? "END" : formatShortDate(end);
  byId("plan-as-of").textContent = valid
    ? `As of ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(now)} · schedule preview only`
    : "Enter a positive amount and an end date after the start.";
}

function updateClaimPreview() {
  const start = timestamp(byId("claim-start"));
  const end = timestamp(byId("claim-end"));
  let locked = 0n;
  let claimed = 0n;
  try {
    locked = parseAda(byId("claim-locked").value || "0");
    claimed = parseAda(byId("claim-claimed").value || "0");
  } catch {
    byId("claim-as-of").textContent = "Enter amounts with no more than 6 decimal places.";
    return;
  }
  const total = locked + claimed;
  const now = Date.now();
  const valid = start !== null && end !== null && end > start;
  let vested = 0n;
  let claimable = 0n;
  let percent = 0;
  if (valid && total > 0n && claimed <= total) {
    vested = vestedAmount(total, start, end, now);
    claimable = claimableAmount(total, claimed, start, end, now);
    percent = progressFor(total, start, end, now);
  }
  byId("claim-vested").innerHTML = `${formatAda(vested)} <small>ADA</small>`;
  byId("claim-now").innerHTML = `${formatAda(claimable)} <small>ADA</small>`;
  byId("claim-progress-bar").style.width = `${percent}%`;
  byId("claim-as-of").textContent = claimed > total
    ? "Already claimed cannot exceed the original total (locked + claimed)."
    : valid
      ? `Updated ${new Intl.DateTimeFormat(undefined, { timeStyle: "medium" }).format(now)} · 1.5 ADA minimum continuation reserve before end.`
      : "Set a valid vesting start and end to calculate.";
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

byId("plan-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const error = byId("plan-error");
  const start = timestamp(byId("plan-start"));
  const end = timestamp(byId("plan-end"));
  const recovery = timestamp(byId("plan-recovery"));
  let amount;
  try {
    amount = parseAda(byId("plan-amount").value);
  } catch (cause) {
    error.textContent = cause.message;
    return;
  }
  const beneficiary = byId("beneficiary").value.trim();
  if (!beneficiary || amount <= 0n || start === null || end === null || recovery === null || !(start < end && end < recovery)) {
    error.textContent = "Enter a beneficiary and dates satisfying start < end < recovery.";
    return;
  }
  error.textContent = "";
  byId("lock-command").textContent =
    `just -f off-chain/Justfile vesting-lock ${amount} ${shellQuote(beneficiary)} ${start} ${end} ${recovery}`;
  byId("lock-command-box").classList.remove("hidden");
});

for (const id of ["plan-amount", "plan-start", "plan-end"]) {
  byId(id).addEventListener("input", updatePlanPreview);
  byId(id).addEventListener("change", updatePlanPreview);
}
for (const id of ["claim-locked", "claim-claimed", "claim-start", "claim-end"]) {
  byId(id).addEventListener("input", updateClaimPreview);
  byId(id).addEventListener("change", updateClaimPreview);
}

function bech32Address(hex) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return hex;
  const bytes = Uint8Array.from(hex.match(/../g), (byte) => Number.parseInt(byte, 16));
  const header = bytes[0];
  if (header === undefined) return hex;
  const hrp = (header & 15) === 1 ? "addr" : "addr_test";
  const expand = [...hrp].map((char) => char.charCodeAt(0) >> 5)
    .concat([0], [...hrp].map((char) => char.charCodeAt(0) & 31));
  const alphabet = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  const values = [];
  let accumulator = 0;
  let bits = 0;
  for (const byte of data) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      values.push((accumulator >> bits) & 31);
    }
  }
  if (bits) values.push((accumulator << (5 - bits)) & 31);
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  const polymod = (input) => {
    let checksum = 1;
    for (const value of input) {
      const top = checksum >>> 25;
      checksum = ((checksum & 0x1ffffff) << 5) ^ value;
      for (let bit = 0; bit < 5; bit++) {
        if ((top >>> bit) & 1) checksum ^= generators[bit];
      }
    }
    return checksum;
  };
  const residue = polymod(expand.concat(values, [0, 0, 0, 0, 0, 0])) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, index) => (residue >>> (5 * (5 - index))) & 31);
  return `${hrp}1${values.concat(checksum).map((word) => alphabet[word]).join("")}`;
}

async function connectWallet(provider, fallbackName) {
  const message = byId("wallet-message");
  const button = byId("wallet-connect");
  button.disabled = true;
  button.textContent = "Connecting…";
  try {
    const api = await provider.enable();
    const address = await api.getChangeAddress();
    const displayAddress = bech32Address(address);
    message.textContent = `${provider.name ?? fallbackName} connected · ${displayAddress}`;
    byId("wallet-banner").classList.add("connected");
    button.textContent = "Wallet connected";
  } catch (error) {
    message.textContent = `Wallet connection failed: ${error instanceof Error ? error.message : String(error)}`;
    button.disabled = false;
    button.textContent = "Connect wallet";
  }
}

function setupWallet() {
  const cardano = window.cardano;
  const message = byId("wallet-message");
  const button = byId("wallet-connect");
  if (!cardano || typeof cardano !== "object") {
    button.classList.add("hidden");
    message.textContent = "No CIP-30 wallet detected. Browse in read-only mode; schedule previews work without a wallet.";
    return;
  }
  const wallets = Object.entries(cardano).filter(([, provider]) => typeof provider?.enable === "function");
  if (!wallets.length) {
    button.classList.add("hidden");
    message.textContent = "Wallet API detected, but no available CIP-30 wallet was found. Schedule previews remain available.";
    return;
  }
  message.textContent = `${wallets.length} CIP-30 wallet${wallets.length === 1 ? "" : "s"} detected. Connect to display its address; no transaction will be requested.`;
  if (wallets.length === 1) {
    const [name, provider] = wallets[0];
    button.addEventListener("click", () => connectWallet(provider, name));
    return;
  }
  button.textContent = "Choose wallet";
  const picker = document.createElement("select");
  picker.setAttribute("aria-label", "Select a CIP-30 wallet");
  picker.className = "wallet-picker";
  for (const [name, provider] of wallets) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = provider.name ?? name;
    picker.append(option);
  }
  button.before(picker);
  button.addEventListener("click", () => {
    const chosen = wallets.find(([name]) => name === picker.value);
    if (chosen) connectWallet(chosen[1], chosen[0]);
  });
}

async function loadConfig() {
  try {
    const response = await fetch("/config.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const config = await response.json();
    const network = config.network || "preprod";
    byId("network-label").textContent = network.toUpperCase();
    byId("status-network").textContent = network;
    byId("status-provider").textContent = config.providerType || "koios";
    byId("status-script").textContent = config.vestingScriptAddress || "Pending preprod deployment";
    byId("status-policy").textContent = config.settingsPolicyId || "Pending preprod deployment";
    byId("status-address").textContent = config.settingsAddress || "Pending preprod deployment";
    const pause = config.settingsPaused;
    if (pause === "true" || pause === "false") {
      byId("status-paused").textContent = pause === "true" ? "Paused" : "Not paused";
      byId("pause-label").textContent = pause === "true" ? "Paused" : "Active";
      byId("pause-badge").classList.add(pause === "true" ? "paused" : "active");
    } else {
      byId("status-paused").textContent = "Not configured";
      byId("pause-label").textContent = "Unconfigured";
    }
  } catch (error) {
    byId("status-paused").textContent = "Config unavailable";
    byId("pause-label").textContent = "Unavailable";
    console.error("Could not load frontend configuration:", error);
  }
}

setDefaultDates();
updatePlanPreview();
updateClaimPreview();
setupWallet();
loadConfig();
setInterval(() => {
  updatePlanPreview();
  updateClaimPreview();
}, 1000);

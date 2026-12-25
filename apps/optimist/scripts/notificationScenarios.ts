import type {
  ContainerExit,
  ExecutionReport,
  Finding,
  LiquidationDiscountFinding,
  LiquidationFailure,
  MarketCheckResult,
  MissingPermissionsFinding,
  OptimisticResult,
  TrackReport,
  TrackRole,
  TypedSDKState,
  WhitelistEntry,
} from "@gearbox-protocol/liquidator-v2-config";
import type {
  CreditAccountData,
  IPriceOracleContract,
} from "@gearbox-protocol/sdk/onchain";
import { type Address, isAddressEqual } from "viem";

import {
  mustFind,
  optimisticResult,
  stateAccounts,
  trackReport,
} from "../src/test-utils/reportFixtures";
import { loadFixtureSdk } from "../src/test-utils/sdkFixture";

export interface ScenarioContext {
  /** Fixture state after the scenario's `patch` */
  state: TypedSDKState;
  /** Accounts with debt, in state order */
  accounts: CreditAccountData[];
}

export interface ScenarioReport {
  /** Report fields the scenario sets: tracks, results, whitelist, whitelistFailure, marketChecks, failure */
  report: Partial<ExecutionReport>;
  /** Findings of the two execution checks, which are not run here */
  executionFindings?: Finding[];
}

export interface Scenario {
  /** Kebab-case id, passed on the command line */
  id: string;
  description: string;
  /** Roles whose message is sent. Defaults to `service`; the report always has the tracks of both */
  roles?: TrackRole[];
  /** Changes the raw state for a condition the snapshot lacks, as in `loadFixtureSdk(patch)` */
  patch?: (state: TypedSDKState) => void;
  build: (ctx: ScenarioContext) => ScenarioReport;
}

/**
 * Tracks, results and whitelist of a run, changed in place by the scenarios
 */
interface Run {
  tracks: TrackReport[];
  results: OptimisticResult[];
  whitelist: WhitelistEntry[];
}

interface TrackDefinition {
  id: string;
  name: string;
  role: TrackRole;
}

/**
 * Results of the real run that are not a success
 */
interface RealFailure {
  tracks: string[];
  accounts: Address[];
  failure: LiquidationFailure;
}

type MarketState = TypedSDKState["markets"][number];
type SuiteState = MarketState["creditManagers"][number];

// Tracks of latitude/config/optimist.eth.yml
const TRACKS: TrackDefinition[] = [
  { id: "full", name: "Full", role: "service" },
  { id: "partial", name: "Partial", role: "service" },
  { id: "deleverage", name: "Deleverage", role: "service" },
  { id: "loss_policy", name: "Loss Policy", role: "service" },
  { id: "rwa", name: "RWA Via Stablecoins", role: "service" },
  { id: "wallet_full", name: "Wallet Full", role: "manual" },
  { id: "wallet_partial", name: "Wallet Partial", role: "manual" },
];

const FULL_TRACKS = ["full", "loss_policy"];
const PARTIAL_TRACKS = ["partial", "deleverage"];
/** Service tracks that have a strategy for every account; `rwa` has none */
const LIQUIDATING_TRACKS = [...FULL_TRACKS, ...PARTIAL_TRACKS];

const LIQUIDATORS: Record<string, Address> = {
  full: "0x185E17894F5716753F857129C98E2BCCEd7e36FD",
  loss_policy: "0x185E17894F5716753F857129C98E2BCCEd7e36FD",
  partial: "0x70e289622Cb207Bdc26FA39a2B391D7B8B2f236C",
  deleverage: "0x7A884C3fd9d5a287800B14D7e5967104e92144c7",
};
/** Dollar values of the collaterals `failed-row-shapes` adds to an account */
const EXTRA_COLLATERALS_USD = [3_000n, 2_000n, 1_000n];
/** USD amounts of the price oracle have 8 decimals */
const USD = 10n ** 8n;
const UNKNOWN_ACCOUNT: Address = "0x000000000000000000000000000000000000dEaD";

const TULIPA: Address[] = [
  "0x5ff6006a8B85Ce781F9Cd2597a6c520D5bfA0525",
  "0x5e770eD409082157997D5bC34a18837880AfB3D0",
  "0x0F23285bc61c93a7678dA690acBAa6D234bC9c00",
];
/** Tier #I accounts that only Deleverage fails on */
const TIER_DELEVERAGE: Address[] = [
  "0x08669A5B86B8e0fF5515426FFE15Ed605C5a9c74",
  "0xEFa1ccc5e4E4D5dc9DB37876E84DD814F93B947B",
  "0xE9b39aC4C962628641a8aAB9F6D093B44dbBf144",
];
/** Tier #I, holds one collateral and dust of two tokens, one of them without a reserve price feed */
const NO_RESERVE_FEED: Address = "0xec1FCF6FdB21c24065a23FEA57DD668Ca0f4bdd6";
/** Tier #I, Wallet Partial cannot partially liquidate it */
const NOT_PARTIALLY: Address = "0xf938085a9bdb19EdD0061a76d7F41fAEA27A4E4b";
/** Tier #I, holds one collateral */
const TIER_SINGLE: Address = "0x6A3A0392D1Dbf712Bd2245aF0AaD5e8333d09272";
const TIER_BAD_DEBT: Address = "0x89aca4436BeFfcE959614C0e4eA4c836130f6896";
const SAVETH: Address = "0x6cC892A7Ad2c72B8F0d49Ce8660dA928F7E6101B";
const MGLOBAL: Address[] = [
  "0x05E6097DC28f2245b78eDcB8db82A6bcAF8C96F8",
  "0x57eEdDD11BFE8B15bCfCbA7235C4BD976dCae539",
];
const MF_ONE: Address[] = [
  "0xBf17F170D8ea790f2E612748b0a71366Bfa27CBe",
  "0xD032Ae98974063Aa4F24d65358f947EE198E4944",
  "0xfC4313B59a5Bc5EC84a4987E8a18eF1Bad666B49",
];
const BEEFY_ETH: Address[] = [
  "0x7F41645dB399188107a060C14d5c85cCDda67747",
  "0xD76bB1e9De11bcfDa4e7A254846Dc2f7949894e3",
  "0x2057c821575B20bc70CDBA52F621205f61E340FD",
  "0xd4Bab1f9AF7Bd43fc9D048e6423aEb0F21B4f19A",
];
const BEEFY_BTC: Address[] = [
  "0x8BCD3f0c4B100A64bBd9360cBe1dd862a690E98e",
  "0xD1B5952fAa5665209F0E4776a820CF1DEd03b821",
];

const WHITELIST: WhitelistEntry[] = [
  {
    address: "0x12b004719fb632f1E7c010c6F5D6009Fb4258442",
    reason: "delayed redemption only",
  },
  {
    address: "0xC71219Dca5A671aa6268ab8FB35E570Bd72F372b",
    reason: "wdiusd is a phantom token",
    contractType: "PHANTOM_TOKEN::INFINIFI_UNWIND",
  },
  {
    address: "0xB48527A128373f765a886546A12913e1B0Caacd0",
    reason: "deth liquidity dead after rseth hack",
    contractType: "CREDIT_ACCOUNT",
  },
  {
    address: "0x4956b52aE2fF65D74CA2d61207523288e4528f96",
    reason: "Accounts with RLP token cannot be liquidated",
  },
  {
    address: "0x0F23285bc61c93a7678dA690acBAa6D234bC9c00",
    reason: "RLP Account",
    contractType: "CREDIT_ACCOUNT",
  },
  {
    address: "0x5e770eD409082157997D5bC34a18837880AfB3D0",
    reason: "Accout with RLP",
    contractType: "CREDIT_ACCOUNT",
  },
  {
    address: "0x5ff6006a8B85Ce781F9Cd2597a6c520D5bfA0525",
    reason: "Accout with RLP",
    contractType: "CREDIT_ACCOUNT",
  },
  {
    address: "0xDA06eE2dACF9245Aa80072a4407deBDea0D7e341",
    reason: "no instant liquidity",
  },
  {
    address: "0x24cCb70bCd6B5962F99eF84FC201a9D2143B9DDd",
    reason: "CM configured fee + premium too high",
    contractType: "CREDIT_MANAGER",
  },
  {
    address: "0x7d163c4358Ea3b41f6746b2fA08803346C4F0541",
    reason: "CM premium + fee to high",
    contractType: "CREDIT_MANAGER",
  },
];

const PAUSED: LiquidationFailure = {
  code: "reverted",
  message:
    "Simulating liquidation: liquidateCreditAccount reverted: Pausable: paused",
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "Pausable: paused",
    },
  ],
};
const ZERO_OPTIMAL: LiquidationFailure = {
  code: "skipped",
  reason: "zero-optimal-amount",
  message:
    "Partial liquidation preview: optimal liquidation amount is zero, account is either healthy enough or its debt is below min debt",
};
const LIQUIDATED_MORE: LiquidationFailure = {
  code: "reverted",
  message:
    "Partial liquidation preview: previewPartialLiquidation reverted: LiquidatedMoreThanNeededException",
  reverts: [
    {
      label: "Gearbox::PartialLiquidator",
      functionName: "previewPartialLiquidation",
      revert: "LiquidatedMoreThanNeededException",
    },
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "partiallyLiquidateCreditAccount",
      revert: "LiquidatedMoreThanNeededException",
    },
  ],
};
const NO_RESERVE: LiquidationFailure = {
  code: "skipped",
  reason: "no-reserve-price-feed",
  message:
    "Setting up liquidation: account has tokens without reserve price feeds",
};
const NOT_PARTIALLY_LIQUIDATABLE: LiquidationFailure = {
  code: "skipped",
  reason: "not-partially-liquidatable",
  message:
    "Partial wallet liquidation preview: account cannot be partially liquidated",
};
const NO_EDGE_MESSAGE =
  "no optimal edge found for token. The swapped amount may be too small to yield a positive output";
const NO_EDGE_PREVIEW: LiquidationFailure = {
  code: "reverted",
  message: `Full liquidation preview: findBestClosePath reverted: ${NO_EDGE_MESSAGE}`,
  reverts: [
    {
      label: "Gearbox::RouterV3",
      functionName: "findBestClosePath",
      revert: `${NO_EDGE_MESSAGE}`,
    },
  ],
};
const NO_EDGE_PARTIAL: LiquidationFailure = {
  code: "reverted",
  message: `Partial liquidation preview: previewPartialLiquidation reverted: ${NO_EDGE_MESSAGE}`,
  reverts: [
    {
      label: "Gearbox::PartialLiquidator",
      functionName: "previewPartialLiquidation",
      revert: `${NO_EDGE_MESSAGE}`,
    },
    {
      label: "Gearbox::RouterV3",
      functionName: "routeOneToOneDiff",
      revert: `${NO_EDGE_MESSAGE}`,
    },
  ],
};
const INSUFFICIENT_REMAINING: LiquidationFailure = {
  code: "reverted",
  message:
    "Simulating liquidation: liquidateCreditAccount reverted: InsufficientRemainingFundsException",
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "InsufficientRemainingFundsException",
    },
  ],
};
const SAFE_TRANSFER: LiquidationFailure = {
  code: "reverted",
  message:
    "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed",
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "SafeTransferFailed",
    },
    {
      label: "Token::USDC",
      functionName: "transferFrom",
      revert: "ERC20: transfer amount exceeds balance",
    },
  ],
};
const CUSTODIAN: LiquidationFailure = {
  code: "reverted",
  message:
    "Partial liquidation preview: previewPartialLiquidation reverted: Insufficient USDC in custodian to cover flash loan principal",
  reverts: [
    {
      label: "Gearbox::PartialLiquidator",
      functionName: "previewPartialLiquidation",
      revert: "Insufficient USDC in custodian to cover flash loan principal",
    },
  ],
};
const MV_LIMIT: LiquidationFailure = {
  code: "reverted",
  message:
    "Simulating liquidation: liquidateCreditAccount reverted: MV: exceed limit",
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "MV: exceed limit",
    },
    {
      label: "Gearbox::MidasRedemptionVault",
      functionName: "redeemInstant",
      revert: "MV: exceed limit",
    },
  ],
};
const MV_LIMIT_PARTIAL: LiquidationFailure = {
  code: "reverted",
  message:
    "Partial liquidation preview: previewPartialLiquidation reverted: MV: exceed limit",
  reverts: [
    {
      label: "Gearbox::PartialLiquidator",
      functionName: "previewPartialLiquidation",
      revert: "MV: exceed limit",
    },
    {
      label: "Gearbox::MidasRedemptionVault",
      functionName: "redeemInstant",
      revert: "MV: exceed limit",
    },
  ],
};
const SELECTOR: LiquidationFailure = {
  code: "reverted",
  message:
    "Simulating liquidation: liquidateCreditAccount reverted: 0x8d5d5f3e",
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "0x8d5d5f3e",
    },
  ],
};
const TX_REVERTED: LiquidationFailure = {
  code: "tx-reverted",
  message: "Executing liquidation: transaction reverted",
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "SafeTransferFailed",
    },
    { label: "Token::USDC", functionName: "transfer", revert: "paused" },
  ],
};
const OTHER_LONG: LiquidationFailure = {
  code: "other",
  message:
    'Full liquidation preview: HTTP request failed with status 429: {"jsonrpc":"2.0","id":1,"error":{"code":429,"message":"Your app has exceeded its compute units per second capacity. If you have retries enabled, you can safely ignore this message"}}',
};
const LOSS_REFUSED: LiquidationFailure = {
  code: "skipped",
  reason: "not-liquidatable-with-loss",
  message:
    "Simulating liquidation: credit account is not liquidatable with loss",
};

const REAL_FAILURES: RealFailure[] = [
  {
    tracks: [...FULL_TRACKS, "wallet_full"],
    accounts: TULIPA,
    failure: PAUSED,
  },
  {
    tracks: [...PARTIAL_TRACKS, "wallet_partial"],
    accounts: TULIPA,
    failure: ZERO_OPTIMAL,
  },
  {
    tracks: ["deleverage"],
    accounts: TIER_DELEVERAGE,
    failure: LIQUIDATED_MORE,
  },
  {
    tracks: [...PARTIAL_TRACKS, "wallet_partial"],
    accounts: [NO_RESERVE_FEED],
    failure: NO_RESERVE,
  },
  {
    tracks: ["wallet_partial"],
    accounts: [NOT_PARTIALLY],
    failure: NOT_PARTIALLY_LIQUIDATABLE,
  },
  { tracks: FULL_TRACKS, accounts: [SAVETH], failure: NO_EDGE_PREVIEW },
  { tracks: PARTIAL_TRACKS, accounts: [SAVETH], failure: NO_EDGE_PARTIAL },
  { tracks: ["full"], accounts: MGLOBAL, failure: INSUFFICIENT_REMAINING },
  { tracks: ["loss_policy"], accounts: MGLOBAL, failure: SAFE_TRANSFER },
  { tracks: PARTIAL_TRACKS, accounts: MGLOBAL, failure: CUSTODIAN },
  { tracks: FULL_TRACKS, accounts: MF_ONE, failure: MV_LIMIT },
];

const MIDAS_CHECK = "midas-mf-one-liquidity";

function exit(exitCode: number, oomKilled = false): ContainerExit {
  return { exitCode, oomKilled, finishedAt: new Date(0) };
}

function creditAccount(
  ctx: ScenarioContext,
  address: Address,
): CreditAccountData {
  return mustFind(ctx.accounts, a => isAddressEqual(a.creditAccount, address));
}

function includes(accounts: Address[], address: Address): boolean {
  return accounts.some(a => isAddressEqual(a, address));
}

function track(run: Run, id: string): TrackReport {
  return mustFind(run.tracks, t => t.id === id);
}

function addresses(ctx: ScenarioContext): Address[] {
  return ctx.accounts.map(a => a.creditAccount);
}

/**
 * The run of `tmp/output(3).json`, the last scheduled run before the report rework
 */
function realRun(ctx: ScenarioContext): Run {
  const all = addresses(ctx);
  const tracks = TRACKS.map(({ id, name, role }) =>
    trackReport(id, {
      name,
      role,
      version: "11.10.1",
      liquidator: exit(0),
      queued: id === "rwa" ? [] : [...all],
      notApplicable: id === "rwa" ? [...all] : [],
    }),
  );
  const results = tracks.flatMap(t =>
    (t.queued ?? []).map(a => optimisticResult(creditAccount(ctx, a), t.id)),
  );
  const run: Run = { tracks, results, whitelist: [...WHITELIST] };
  for (const { tracks: trackIds, accounts, failure } of REAL_FAILURES) {
    setResult(ctx, run, trackIds, accounts, failure);
  }
  return run;
}

/**
 * Gives each account a result on each track, replacing the one it had. A success without `failure`
 */
function setResult(
  ctx: ScenarioContext,
  run: Run,
  trackIds: string[],
  accounts: Address[],
  failure?: LiquidationFailure,
): void {
  for (const trackId of trackIds) {
    for (const address of accounts) {
      const result = optimisticResult(
        creditAccount(ctx, address),
        trackId,
        failure,
      );
      const i = run.results.findIndex(
        r => r.trackId === trackId && isAddressEqual(r.account, address),
      );
      if (i === -1) {
        run.results.push(result);
      } else {
        run.results[i] = result;
      }
    }
  }
}

/**
 * Fails the accounts on the tracks where they succeeded, keeping the failures they already have
 */
function failSucceeded(
  run: Run,
  trackIds: string[],
  accounts: Address[],
  failure: LiquidationFailure,
): void {
  for (const r of run.results) {
    if (
      !r.failure &&
      trackIds.includes(r.trackId) &&
      includes(accounts, r.account)
    ) {
      r.failure = failure;
    }
  }
}

function removeResults(
  run: Run,
  trackIds: string[],
  accounts: Address[],
): void {
  run.results = run.results.filter(
    r => !(trackIds.includes(r.trackId) && includes(accounts, r.account)),
  );
}

/**
 * Takes the accounts out of the start record of the tracks, and puts them in `notApplicable` if asked
 */
function dequeue(
  run: Run,
  trackIds: string[],
  accounts: Address[],
  notApplicable: boolean,
): void {
  for (const id of trackIds) {
    const t = track(run, id);
    t.queued = t.queued?.filter(a => !includes(accounts, a));
    if (notApplicable) {
      t.notApplicable = [...(t.notApplicable ?? []), ...accounts];
    }
  }
}

/**
 * The track wrote its start record, attempted the first `attempted` queued accounts and died
 */
function dieAfter(
  run: Run,
  trackId: string,
  attempted: number,
  fields: Partial<TrackReport>,
): void {
  const t = track(run, trackId);
  const kept = (t.queued ?? []).slice(0, attempted);
  run.results = run.results.filter(
    r => r.trackId !== trackId || includes(kept, r.account),
  );
  Object.assign(t, { finished: false, ...fields });
}

/**
 * The track died before it wrote its start record
 */
function dieBeforeStart(
  run: Run,
  trackId: string,
  fields: Partial<TrackReport>,
): void {
  run.results = run.results.filter(r => r.trackId !== trackId);
  Object.assign(track(run, trackId), {
    queued: undefined,
    notApplicable: undefined,
    finished: false,
    liquidator: undefined,
    ...fields,
  });
}

function midasCheck(account: Address, failure?: string): MarketCheckResult {
  if (failure) {
    return {
      check: MIDAS_CHECK,
      title: MIDAS_CHECK,
      account,
      marketBlocked: false,
      summary: `check failed: ${failure}`,
      failure: { message: failure },
    };
  }
  return {
    check: MIDAS_CHECK,
    title: "mF-ONE instant redemption liquidity",
    account,
    marketBlocked: false,
    summary: "available 1.42M USDC >= required 56.3K USDC (10% of position)",
  };
}

function missingPermissions(ctx: ScenarioContext): MissingPermissionsFinding {
  return missingPermissionsOn(
    "partial",
    [TULIPA[0], ...MGLOBAL].map(a => creditAccount(ctx, a).creditManager),
  );
}

function missingPermissionsOn(
  trackId: string,
  creditManagers: Address[],
): MissingPermissionsFinding {
  return {
    type: "missing-permissions",
    severe: false,
    trackId,
    liquidator: LIQUIDATORS[trackId],
    creditManagers,
  };
}

function liquidationDiscount(ctx: ScenarioContext): LiquidationDiscountFinding {
  return liquidationDiscountOn(creditAccount(ctx, SAVETH).creditManager);
}

function liquidationDiscountOn(
  creditManager: Address,
): LiquidationDiscountFinding {
  return {
    type: "liquidation-discount",
    severe: true,
    creditManager,
    liquidationDiscount: 9400,
    underlyingLT: 9500,
  };
}

/**
 * Credit managers of the accounts with debt, each once
 */
function debtCreditManagers(ctx: ScenarioContext): Address[] {
  return [...new Set(ctx.accounts.map(a => a.creditManager))];
}

function hasPrice(oracle: IPriceOracleContract, token: Address): boolean {
  try {
    oracle.convertFromUSD(token, USD);
    return true;
  } catch {
    return false;
  }
}

function rawAccount(state: TypedSDKState, address: Address): CreditAccountData {
  return mustFind(stateAccounts(state), a =>
    isAddressEqual(a.creditAccount, address),
  );
}

function marketOf(state: TypedSDKState, creditManager: Address): MarketState {
  return mustFind(state.markets, m =>
    m.creditManagers.some(cm =>
      isAddressEqual(cm.creditManager.baseParams.addr, creditManager),
    ),
  );
}

function suiteOf(state: TypedSDKState, creditManager: Address): SuiteState {
  return mustFind(marketOf(state, creditManager).creditManagers, cm =>
    isAddressEqual(cm.creditManager.baseParams.addr, creditManager),
  );
}

/**
 * Real run where Partial and Deleverage revert on the mF-ONE accounts, as Full and Loss Policy do
 */
function mfOneFailedRun(ctx: ScenarioContext): Run {
  const run = realRun(ctx);
  setResult(ctx, run, PARTIAL_TRACKS, MF_ONE, MV_LIMIT_PARTIAL);
  return run;
}

export const SCENARIOS: Scenario[] = [
  {
    id: "real-run",
    description:
      "the real run as it happened: routine service message, manual message about the paused Tulipa accounts",
    roles: ["service", "manual"],
    build: ctx => ({ report: realRun(ctx) }),
  },
  {
    id: "no-whitelist",
    description:
      "the whitelist is empty: Tulipa, savETH and mGLOBAL accounts cannot be liquidated",
    build: ctx => ({ report: { ...realRun(ctx), whitelist: [] } }),
  },
  {
    id: "mf-one-failed",
    description:
      "Partial and Deleverage revert on the mF-ONE accounts and the market check passes",
    build: ctx => ({
      report: {
        ...mfOneFailedRun(ctx),
        marketChecks: MF_ONE.map(a => midasCheck(a)),
      },
    }),
  },
  {
    id: "failed-error-kinds",
    description:
      "one failed account per reason the real run lacks: selector, tx-reverted, long other error, not attempted, not discovered, no strategy",
    build: ctx => {
      const run = realRun(ctx);
      const [selector, txReverted, other, notAttempted, notDiscovered] = [
        ...BEEFY_ETH,
        BEEFY_BTC[0],
      ];
      const noStrategy = BEEFY_BTC[1];
      const reasons = [
        selector,
        txReverted,
        other,
        notAttempted,
        notDiscovered,
      ];
      setResult(ctx, run, ["full"], [selector], SELECTOR);
      setResult(ctx, run, ["full"], [txReverted], TX_REVERTED);
      setResult(ctx, run, ["full"], [other], OTHER_LONG);
      removeResults(run, ["full"], [notAttempted, notDiscovered]);
      dequeue(run, ["full"], [notDiscovered], false);
      setResult(ctx, run, ["loss_policy"], reasons, LOSS_REFUSED);
      setResult(ctx, run, PARTIAL_TRACKS, reasons, ZERO_OPTIMAL);
      removeResults(run, LIQUIDATING_TRACKS, [noStrategy]);
      dequeue(run, LIQUIDATING_TRACKS, [noStrategy], true);
      return { report: run };
    },
  },
  {
    id: "failed-annotations",
    description:
      "three failed accounts annotated expired, bad debt and forbidden token",
    patch: state => {
      const facade = suiteOf(
        state,
        rawAccount(state, BEEFY_BTC[0]).creditManager,
      ).creditFacade;
      facade.expirable = true;
      facade.expirationDate = Number(state.timestamp) - 1;

      rawAccount(state, TIER_BAD_DEBT).totalValue = 0n;

      const forbidden = rawAccount(state, BEEFY_ETH[0]);
      const held = mustFind(
        forbidden.tokens,
        t => t.balance > 1n && !isAddressEqual(t.token, forbidden.underlying),
      );
      suiteOf(state, forbidden.creditManager).creditFacade.forbiddenTokensMask =
        held.mask;
    },
    build: ctx => {
      const run = realRun(ctx);
      const accounts = [BEEFY_BTC[0], TIER_BAD_DEBT, BEEFY_ETH[0]];
      setResult(ctx, run, FULL_TRACKS, accounts, SAFE_TRANSFER);
      setResult(ctx, run, PARTIAL_TRACKS, accounts, ZERO_OPTIMAL);
      return { report: run };
    },
  },
  {
    id: "failed-row-shapes",
    description:
      "failed accounts with four collaterals, with one collateral and dust, and one the SDK does not have",
    patch: state => {
      const ca = rawAccount(state, TIER_SINGLE);
      const { priceOracle } =
        loadFixtureSdk().marketRegister.findByCreditManager(ca.creditManager);
      const extra = suiteOf(state, ca.creditManager)
        .creditManager.collateralTokens.map((c, i) => ({
          ...c,
          mask: 1n << BigInt(i),
        }))
        .filter(
          c =>
            c.liquidationThreshold > 0 &&
            !ca.tokens.some(t => isAddressEqual(t.token, c.token)) &&
            hasPrice(priceOracle, c.token),
        )
        .slice(0, EXTRA_COLLATERALS_USD.length);
      ca.tokens = [
        ...ca.tokens,
        ...extra.map((c, i) => ({
          token: c.token,
          mask: c.mask,
          balance: priceOracle.convertFromUSD(
            c.token,
            EXTRA_COLLATERALS_USD[i] * USD,
          ),
          quota: 0n,
          success: true,
        })),
      ];
      for (const usd of EXTRA_COLLATERALS_USD) {
        ca.totalValueUSD += usd * USD;
      }
    },
    build: ctx => {
      const run = realRun(ctx);
      setResult(ctx, run, FULL_TRACKS, [NO_RESERVE_FEED], SAFE_TRANSFER);
      setResult(ctx, run, FULL_TRACKS, [TIER_SINGLE], INSUFFICIENT_REMAINING);
      setResult(ctx, run, PARTIAL_TRACKS, [TIER_SINGLE], LIQUIDATED_MORE);
      const template = creditAccount(ctx, BEEFY_ETH[0]);
      for (const trackId of LIQUIDATING_TRACKS) {
        const failure = FULL_TRACKS.includes(trackId)
          ? SAFE_TRANSFER
          : ZERO_OPTIMAL;
        run.results.push({
          ...optimisticResult(template, trackId, failure),
          account: UNKNOWN_ACCOUNT,
        });
      }
      track(run, "rwa").notApplicable?.push(UNKNOWN_ACCOUNT);
      return { report: run };
    },
  },
  {
    id: "failed-overflow",
    description:
      "the whitelist is empty and every account fails on Full, Loss Policy, Partial and Deleverage",
    build: ctx => {
      const run = realRun(ctx);
      const all = addresses(ctx);
      failSucceeded(run, ["full"], all, INSUFFICIENT_REMAINING);
      failSucceeded(run, ["loss_policy"], all, SAFE_TRANSFER);
      failSucceeded(run, ["partial"], all, NO_EDGE_PARTIAL);
      failSucceeded(run, ["deleverage"], all, LIQUIDATED_MORE);
      return { report: { ...run, whitelist: [] } };
    },
  },
  {
    id: "anvil-oom",
    description:
      "Deleverage's anvil is killed for memory after 10 accounts; no account is affected",
    build: ctx => {
      const run = realRun(ctx);
      dieAfter(run, "deleverage", 10, {
        anvil: exit(137, true),
        liquidator: exit(137),
      });
      return { report: run };
    },
  },
  {
    id: "partial-tracks-dead",
    description:
      "Partial cannot pull its image and Deleverage's anvil dies, both before the start record: mF-ONE accounts are not verified",
    build: ctx => {
      const run = realRun(ctx);
      dieBeforeStart(run, "partial", {
        failure: {
          message:
            "Failed to start the liquidator container: failed to pull docker image ghcr.io/gearbox-protocol/liquidator-v2:11.10.1: toomanyrequests",
        },
      });
      dieBeforeStart(run, "deleverage", {
        anvil: exit(137),
        liquidator: exit(137),
      });
      return { report: run };
    },
  },
  {
    id: "all-tracks-dead",
    description:
      "every service liquidator dies a different way without a single result",
    build: ctx => {
      const run = realRun(ctx);
      dieBeforeStart(run, "full", { anvil: exit(124), liquidator: exit(137) });
      dieBeforeStart(run, "loss_policy", {
        liquidator: exit(1),
        liquidatorFailure: {
          message: "Failed to attach the SDK: RPC request timed out",
        },
      });
      Object.assign(track(run, "rwa"), { queued: [], notApplicable: [] });
      dieAfter(run, "partial", 0, {
        liquidator: exit(1),
        liquidatorFailure: {
          message:
            "Failed to scan credit accounts: HTTP request failed with status 429",
        },
      });
      dieAfter(run, "deleverage", 0, {});
      return { report: run };
    },
  },
  {
    id: "zero-lt-timeout",
    description:
      "Partial's fork times out zeroing collateral LTs before its liquidator starts: mF-ONE accounts are not verified",
    build: ctx => {
      const run = realRun(ctx);
      dieBeforeStart(run, "partial", {
        failure: {
          message:
            "Timed out waiting for confirmation of zeroing collateral LTs",
        },
      });
      return { report: run };
    },
  },
  {
    id: "results-unreadable",
    description:
      "Deleverage writes no results file and Partial writes a malformed line after 20 accounts",
    build: ctx => {
      const run = realRun(ctx);
      dieBeforeStart(run, "deleverage", {
        liquidator: exit(0),
        failure: { message: "Liquidator produced no results file" },
      });
      dieAfter(run, "partial", 20, {
        failure: { message: "Invalid liquidator output on line 22" },
      });
      return { report: run };
    },
  },
  {
    id: "whitelist-down",
    description:
      "the whitelist endpoint answers 503: the six whitelisted accounts are not verified",
    build: ctx => ({
      report: {
        ...realRun(ctx),
        whitelist: [],
        whitelistFailure: { message: "Request failed with status code 503" },
      },
    }),
  },
  {
    id: "market-check-threw",
    description:
      "Partial and Deleverage revert on the mF-ONE accounts and the market check throws",
    build: ctx => ({
      report: {
        ...mfOneFailedRun(ctx),
        marketChecks: MF_ONE.map(a =>
          midasCheck(a, "HTTP request failed. Status: 502"),
        ),
      },
    }),
  },
  {
    id: "failed-and-unverified",
    description:
      "the whitelist is empty and Partial and Deleverage die after 20 accounts: confirmed failures and unverified accounts together",
    build: ctx => {
      const run = realRun(ctx);
      dieAfter(run, "partial", 20, { anvil: exit(137), liquidator: exit(137) });
      dieAfter(run, "deleverage", 20, { liquidator: exit(137) });
      return { report: { ...run, whitelist: [] } };
    },
  },
  {
    id: "everything",
    description:
      "every kind of problem at once: failed accounts fill the message, the other sections collapse to one line each",
    build: ctx => {
      const run = realRun(ctx);
      const all = addresses(ctx);
      const first = all.slice(0, 15);
      failSucceeded(run, ["full"], all, INSUFFICIENT_REMAINING);
      failSucceeded(run, ["loss_policy"], all, SAFE_TRANSFER);
      failSucceeded(run, PARTIAL_TRACKS, first, LIQUIDATED_MORE);
      dieAfter(run, "partial", 15, {
        anvil: exit(137, true),
        liquidator: exit(137),
      });
      dieAfter(run, "deleverage", 15, { liquidator: exit(1) });
      return {
        report: {
          ...run,
          whitelist: [],
          marketChecks: MF_ONE.map(a =>
            midasCheck(a, "HTTP request failed. Status: 502"),
          ),
        },
        executionFindings: [missingPermissions(ctx), liquidationDiscount(ctx)],
      };
    },
  },
  {
    id: "section-overflow",
    description:
      "confirmed failures, two dead tracks and warnings about every credit manager: the warnings end with an overflow line, the unverified accounts collapse to one line",
    build: ctx => {
      const run = realRun(ctx);
      dieAfter(run, "partial", 20, { anvil: exit(137), liquidator: exit(137) });
      dieAfter(run, "deleverage", 20, { liquidator: exit(137) });
      const creditManagers = debtCreditManagers(ctx);
      return {
        report: { ...run, whitelist: [] },
        executionFindings: [
          ...Object.keys(LIQUIDATORS).map(trackId =>
            missingPermissionsOn(trackId, creditManagers),
          ),
          ...creditManagers.map(liquidationDiscountOn),
        ],
      };
    },
  },
  {
    id: "missing-permissions",
    description:
      "the Partial liquidator has no emergency permissions on three credit managers",
    build: ctx => ({
      report: realRun(ctx),
      executionFindings: [missingPermissions(ctx)],
    }),
  },
  {
    id: "liquidation-discount",
    description:
      "the savETH credit manager has a liquidation discount below its underlying threshold",
    build: ctx => ({
      report: realRun(ctx),
      executionFindings: [liquidationDiscount(ctx)],
    }),
  },
  {
    id: "run-failed",
    description:
      "the run fails before any liquidator starts: one alert, no role message",
    build: () => ({
      report: {
        failure: {
          message:
            "Failed to start the Anvil container: failed to pull docker image ghcr.io/foundry-rs/foundry:latest: toomanyrequests",
        },
      },
    }),
  },
  {
    id: "run-timeout",
    description: "the run exceeds the global timeout: one alert",
    build: () => ({
      report: { failure: { message: "Timed out after 1h" } },
    }),
  },
  {
    id: "manual-track-dead",
    description:
      "Wallet Full's anvil dies before its first result: accounts Wallet Partial skips are not verified",
    roles: ["manual"],
    build: ctx => {
      const run = realRun(ctx);
      dieAfter(run, "wallet_full", 0, {
        anvil: exit(137),
        liquidator: exit(137),
      });
      return { report: run };
    },
  },
];

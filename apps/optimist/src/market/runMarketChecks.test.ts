import type { MarketCheckResult } from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import type { Logger as ILogger } from "pino";
import type { Address } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { FailedAccount } from "../analysis/getFailedAccounts";
import type { TypedSDK } from "../types";
import {
  type RunMarketChecksOptions,
  runMarketChecks,
} from "./runMarketChecks";
import type { IMarketCheck } from "./types";

const ACC_1: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const ACC_2: Address = "0x2222222222222222222222222222222222222222";
const ACC_3: Address = "0x3333333333333333333333333333333333333333";
const CM: Address = "0x4444444444444444444444444444444444444444";

function account(creditAccount: Address): CreditAccountData {
  return { creditAccount, creditManager: CM } as CreditAccountData;
}

function failed(acc: Address): FailedAccount {
  return { acc: acc.toLowerCase() as Address, cm: CM };
}

function verdict(
  check: string,
  acc: Address,
  marketBlocked: boolean,
): MarketCheckResult {
  return {
    check,
    title: `${check} title`,
    account: acc,
    marketBlocked,
    summary: `${check} summary`,
  };
}

function failedVerdict(
  check: string,
  acc: Address,
  error: string,
): MarketCheckResult {
  return {
    check,
    title: check,
    account: acc,
    marketBlocked: false,
    summary: `check failed: ${error}`,
    error,
  };
}

interface FakeCheckOptions {
  id: string;
  matches?: (account: CreditAccountData) => boolean;
  run?: (accounts: CreditAccountData[]) => Promise<MarketCheckResult[]>;
}

function fakeCheck(opts: FakeCheckOptions): IMarketCheck {
  const { id, matches = () => true } = opts;
  return {
    id,
    matches: vi.fn(matches),
    run: vi.fn(
      opts.run ??
        (async accounts =>
          accounts.map(a => verdict(id, a.creditAccount, true))),
    ),
  };
}

interface FakeLogger {
  warn: ReturnType<typeof vi.fn>;
}

interface Setup {
  opts: RunMarketChecksOptions;
  logger: FakeLogger;
  sdk: TypedSDK;
}

function setup(
  checks: IMarketCheck[] | undefined,
  failedAccounts: Address[] = [ACC_1, ACC_2],
): Setup {
  const logger: FakeLogger = { warn: vi.fn() };
  const sdk = {} as TypedSDK;
  const opts: RunMarketChecksOptions = {
    checks,
    accounts: [account(ACC_1), account(ACC_2), account(ACC_3)],
    failed: failedAccounts.map(failed),
    sdk,
    logger: logger as unknown as ILogger,
  };
  return { opts, logger, sdk };
}

describe("runMarketChecks", () => {
  it("returns nothing when no checks are configured", async () => {
    const { opts } = setup(undefined);
    expect(await runMarketChecks(opts)).toEqual([]);
  });

  it("passes only failed accounts to a check", async () => {
    const check = fakeCheck({ id: "a" });
    const { opts, sdk } = setup([check]);
    await runMarketChecks(opts);
    expect(check.run).toHaveBeenCalledWith(
      [account(ACC_1), account(ACC_2)],
      sdk,
    );
  });

  it("passes only matching accounts to a check", async () => {
    const check = fakeCheck({
      id: "a",
      matches: a => a.creditAccount === ACC_2,
    });
    const { opts, sdk } = setup([check]);
    await runMarketChecks(opts);
    expect(check.run).toHaveBeenCalledWith([account(ACC_2)], sdk);
  });

  it("never runs a check with no matching account", async () => {
    const check = fakeCheck({ id: "a", matches: () => false });
    const { opts } = setup([check]);
    expect(await runMarketChecks(opts)).toEqual([]);
    expect(check.run).not.toHaveBeenCalled();
  });

  it("never runs a check when no account failed", async () => {
    const check = fakeCheck({ id: "a" });
    const { opts } = setup([check], []);
    expect(await runMarketChecks(opts)).toEqual([]);
    expect(check.matches).not.toHaveBeenCalled();
    expect(check.run).not.toHaveBeenCalled();
  });

  it("marks only the account whose match threw and checks the others", async () => {
    const check = fakeCheck({
      id: "a",
      matches: acc => {
        if (acc.creditAccount === ACC_1) {
          throw new Error("unexpected adapter");
        }
        return true;
      },
    });
    const { opts, logger, sdk } = setup([check]);
    expect(await runMarketChecks(opts)).toEqual([
      failedVerdict("a", ACC_1, "unexpected adapter"),
      verdict("a", ACC_2, true),
    ]);
    expect(check.run).toHaveBeenCalledWith([account(ACC_2)], sdk);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { account: ACC_1, check: "a", error: "unexpected adapter" },
      expect.any(String),
    );
  });

  it("marks every matched account when run throws", async () => {
    const check = fakeCheck({
      id: "a",
      run: async () => {
        throw new Error("rpc error");
      },
    });
    const { opts, logger } = setup([check]);
    expect(await runMarketChecks(opts)).toEqual([
      failedVerdict("a", ACC_1, "rpc error"),
      failedVerdict("a", ACC_2, "rpc error"),
    ]);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it("does not let a throwing check affect the others", async () => {
    const broken = fakeCheck({
      id: "broken",
      run: async () => {
        throw new Error("rpc error");
      },
    });
    const ok = fakeCheck({ id: "ok" });
    const { opts } = setup([broken, ok]);
    expect(await runMarketChecks(opts)).toEqual([
      failedVerdict("broken", ACC_1, "rpc error"),
      failedVerdict("broken", ACC_2, "rpc error"),
      verdict("ok", ACC_1, true),
      verdict("ok", ACC_2, true),
    ]);
  });

  it("concatenates results of several checks in check order", async () => {
    const a = fakeCheck({
      id: "a",
      matches: acc => acc.creditAccount === ACC_1,
    });
    const b = fakeCheck({
      id: "b",
      run: async accounts =>
        accounts.map(acc => verdict("b", acc.creditAccount, false)),
    });
    const { opts } = setup([a, b]);
    expect(await runMarketChecks(opts)).toEqual([
      verdict("a", ACC_1, true),
      verdict("b", ACC_1, false),
      verdict("b", ACC_2, false),
    ]);
  });
});

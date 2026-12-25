import type {
  ExecutionReport,
  OptimisticResult,
  TrackReport,
} from "@gearbox-protocol/liquidator-v2-config";
import { AddressMap } from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { TypedSDK } from "../types";

interface ManagerStats {
  name: string;
  accounts: number;
  results: OptimisticResult[];
}

export function generateStats(
  sdk: TypedSDK,
  report: ExecutionReport,
): Markdown[] {
  const managers = new AddressMap<ManagerStats>();
  for (const { creditManager } of sdk.marketRegister.creditManagers) {
    managers.upsert(creditManager.address, {
      name: creditManager.name,
      accounts: 0,
      results: [],
    });
  }
  for (const result of report.results) {
    const manager = managers.get(result.creditManager);
    if (manager) {
      manager.results.push(result);
    } else {
      managers.upsert(result.creditManager, {
        name: result.creditManager,
        accounts: 0,
        results: [result],
      });
    }
  }
  for (const account of sdk.plugins.accounts.accounts) {
    const manager = managers.get(account.creditManager);
    if (manager) {
      manager.accounts++;
    }
  }

  const sorted = managers
    .values()
    .sort((a, b) => b.results.length - a.results.length);
  const lines: Markdown[] = [];
  const empty: Markdown[] = [];
  for (const manager of sorted) {
    const name = md.bold(manager.name);
    if (manager.results.length === 0) {
      empty.push(name);
      continue;
    }
    const summaries = report.tracks.map(track => trackSummary(track, manager));
    lines.push(md`${name} - ${md.join(summaries, ", ")}`);
  }
  if (empty.length > 0) {
    lines.push(md`${md.join(empty, ", ")}: 0 accounts`);
  }
  return lines;
}

function trackSummary(track: TrackReport, manager: ManagerStats): Markdown {
  const results = manager.results.filter(result => result.trackId === track.id);
  const success = results.filter(result => !result.failure).length;
  const total = Math.max(results.length, manager.accounts);
  return md`${md.bold(track.name)}: ${success}/${total}`;
}

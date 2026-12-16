import {
  type ExecutionReport,
  filterReportByRole,
  type OptimisticResult,
  type RoleFindings,
  type TrackReport,
  type TrackRole,
} from "@gearbox-protocol/liquidator-v2-config";
import { AddressMap, hexEq } from "@gearbox-protocol/sdk/onchain";
import { Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { Logger as ILogger } from "pino";
import type { Address } from "viem";
import type { Config, NotificationsConfig } from "../config";
import DI from "../di";
import { Logger } from "../logger";
import type { TypedSDK } from "../types";
import { formatDuration, mdList } from "../utils";
import { formatFinding } from "./formatFinding";
import TelegramNotifier from "./TelegramNotifier";
import type { INotification, INotifier } from "./types";

export class Notifier {
  @DI.Inject(DI.Config)
  public readonly config!: Config;

  @DI.Inject(DI.SDK)
  public readonly sdk!: TypedSDK;

  @Logger("Notifier")
  public readonly logger!: ILogger;

  #notifiers: INotifier[];

  constructor(options: NotificationsConfig) {
    const notifiers: INotifier[] = [];
    switch (options.type) {
      case "telegram":
        notifiers.push(new TelegramNotifier(options));
        break;
    }
    this.#notifiers = notifiers;
  }

  /**
   * @param report full report, used for the footer and the per-manager stats
   * @param roleFindings the entry to render
   */
  public async notify(
    report: ExecutionReport,
    roleFindings: RoleFindings,
  ): Promise<void> {
    const { role, findings } = roleFindings;
    if (role === "manual" && findings.length === 0) {
      return;
    }
    try {
      this.logger.debug({ role }, "notifying");
      const msgs = this.#generateMessages(report, roleFindings);
      if (msgs.length > 0) {
        await Promise.all(this.#notifiers.map(n => n.notify(msgs)));
      }
    } catch (e) {
      this.logger.error(e);
    }
  }

  #generateMessages(
    report: ExecutionReport,
    { role, findings }: RoleFindings,
  ): INotification[] {
    const severe = findings.some(f => f.severe);
    const success = findings.length === 0;
    let title = "optimistic execution finished successfully";
    if (!success) {
      if (severe) {
        title = "optimistic execution finished with severe warnings";
      } else {
        title = "optimistic execution finished with some warnings";
      }
    }
    const emoji = success ? "✅" : severe ? "❌" : "⚠️";

    const header = this.#generateHeader(emoji, role, title);
    const warnings = findings.map(f => {
      const text = formatFinding(f, this.sdk, report.tracks);
      return f.severe ? md`❌ ${text}` : md`⚠️ ${text}`;
    });
    const stats = this.#generateStats(filterReportByRole(report, role));
    const footer = this.#generateFooter(this.sdk.currentBlock, role, undefined);

    const messages = this.#splitMessage(
      header,
      [...stats, ...warnings],
      footer,
    );

    return messages.map(m => ({ severe, md: m }));
  }

  #splitMessage(
    header: Markdown,
    content: Markdown[],
    footer: Markdown,
  ): Markdown[] {
    const message = md.join([header, ...content, footer], "\n\n");
    const len = message.toString().length;

    if (len > 4096) {
      if (content.length > 1) {
        const [first, ...rest] = content;
        return [
          ...this.#splitMessage(header, [first], footer),
          ...this.#splitMessage(header, rest, footer),
        ];
      } else {
        // shorten content
        let rawContent = content[0].toString().slice(0, 4096 - len);
        // TODO: it can end in between bold text...
        if (rawContent.endsWith("\\") && !rawContent.endsWith("\\\\")) {
          rawContent = rawContent.slice(0, -1);
        }
        return [
          md.join([header, new Markdown(rawContent, true), footer], "\n\n"),
        ];
      }
    }

    return [message];
  }

  #generateStats(report: ExecutionReport): Markdown[] {
    const grouped = new AddressMap<OptimisticResult[]>();
    for (const cm of this.sdk.marketRegister.creditManagers) {
      grouped.upsert(cm.creditManager.address, []);
    }
    for (const r of report.results) {
      const current = grouped.get(r.creditManager) ?? [];
      grouped.upsert(r.creditManager, [...current, r]);
    }

    const groupedEntries = grouped.entries().sort((a, b) => {
      return b[1].length - a[1].length;
    });
    const lines: Markdown[] = [];
    const emptyCms: Markdown[] = [];
    for (const [addr, results] of groupedEntries) {
      if (results.length === 0) {
        const cm = this.sdk.marketRegister.findCreditManager(addr);
        emptyCms.push(md.bold(cm?.creditManager?.name ?? addr));
      } else {
        lines.push(
          this.#generateLineForCreditManager(addr, report.tracks, results),
        );
      }
    }
    if (emptyCms.length > 0) {
      lines.push(md`${md.join(emptyCms, ", ")}: 0 accounts`);
    }
    return [mdList(lines)];
  }

  #generateLineForCreditManager(
    cmAddr: Address,
    tracks: TrackReport[],
    results: OptimisticResult[],
  ): Markdown {
    let accounts = 0;
    let cmName = md.bold(cmAddr);
    try {
      const cm = this.sdk.marketRegister.findCreditManager(cmAddr);
      accounts = this.sdk.plugins.accounts.accounts.filter(a =>
        hexEq(a.creditManager, cmAddr),
      ).length;
      cmName = md.bold(cm.creditManager.name);
    } catch {}
    if (accounts === 0) {
      return md`${cmName}: 0 accounts`;
    }
    const mdLines = tracks.map(t =>
      this.#generateTrackSummary(
        t,
        results.filter(r => r.trackId === t.id),
        Number(accounts),
      ),
    );
    return md`${cmName} - ${md.join(mdLines, ", ")}`;
  }

  #generateTrackSummary(
    track: TrackReport,
    results: OptimisticResult[],
    totalSDK: number,
  ): Markdown {
    const success = results?.filter(r => !r.error)?.length ?? 0;
    const total = Math.max(results.length, totalSDK);
    return md`${md.bold(track.name)}: ${success}/${total}`;
  }

  #generateHeader(emoji: string, role: TrackRole, message: string): Markdown {
    const { extraHeaderTag, network } = this.config;
    const tags = md.join(
      [
        extraHeaderTag,
        network.toUpperCase(),
        role === "manual" ? role : undefined,
      ]
        .filter(Boolean)
        .map(s => `[${s}]`),
      "",
    );
    return md.join([emoji, tags, message], " ");
  }

  #generateFooter(
    blockNumber: bigint,
    role: TrackRole,
    duration?: { start: Date; end: Date },
  ): Markdown {
    const { executionId } = this.config;
    let [block, execution, durationS, report]: Array<Markdown | undefined> = [
      md`block: ${md.inlineCode(blockNumber)}`,
    ];

    const query = new URLSearchParams();
    if (role === "manual") {
      query.set("role", role);
    }
    const search = query.size ? `?${query}` : "";
    const link = `https://anvil.gearbox.foundation/optimist/${executionId}${search}`;

    report = md.link("[report]", link);

    if (duration) {
      durationS = md`duration: ${md.bold(formatDuration(duration))}`;
    }
    execution = md`execution id: ${md.inlineCode(executionId)}`;
    return md`\n ${md.join(
      [block, execution, durationS, report].filter(m => !!m?.toString().length),
      ", ",
    )}`;
  }
}

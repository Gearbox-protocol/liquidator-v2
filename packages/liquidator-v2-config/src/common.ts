import {
  addressLike,
  boolLike,
  CensoredString,
  clientWhitelistItemSchema,
  optionalAddressArrayLike,
  ProvidersSchema,
  zommandRegistry,
} from "@gearbox-protocol/cli-utils";
import { MAX_UINT256, WAD } from "@gearbox-protocol/sdk/onchain";
import { type Hex, isHex } from "viem";
import { z } from "zod/v4";
import { NotificationsConfig } from "./notifications.js";

export const CommonSchema = z.object({
  ...ProvidersSchema.shape,
  /**
   * By default uses address provider from @gearbox-protocol/sdk
   * Use this option to override address provider
   */
  addressProvider: addressLike().optional().register(zommandRegistry, {
    flags: "--address-provider <address>",
    description:
      "Address provider override, uses default value from SDK otherwise",
    env: "ADDRESS_PROVIDER",
  }),
  /**
   * Market configurators addresses to attach SDK
   */
  marketConfigurators: optionalAddressArrayLike().register(zommandRegistry, {
    flags: "--market-configurators <addresses...>",
    description:
      "Market configurators to use for the process, comma separated. Uses default value from SDK if not specified",
    env: "MARKET_CONFIGURATORS",
  }),
  /**
   * RWA factories addresses to attach SDK
   */
  rwaFactories: optionalAddressArrayLike().register(zommandRegistry, {
    flags: "--rwa-factories <addresses...>",
    description:
      "RWA factories to use for the process, comma separated. Uses default value from SDK if not specified",
    env: "RWA_FACTORIES",
  }),
  /**
   * App name used in various messages to distinguish instances
   */
  appName: z.string().default("liquidator-ts").register(zommandRegistry, {
    flags: "--app-name <name>",
    description: "App name used in various messages to distinguish instances",
    env: "APP_NAME",
  }),
  /**
   * Port to expose some vital signals and metrics
   */
  port: z.coerce.number().default(4000).register(zommandRegistry, {
    flags: "--port <port>",
    description: "Port to expose some vital signals and metrics",
    env: "PORT",
  }),
  /**
   * Full URL of the whitelist endpoint. Entries can be credit account
   * addresses or credit manager addresses. Only applied in non-optimistic mode.
   */
  whitelistUrl: z.url().optional().register(zommandRegistry, {
    flags: "--whitelist-url <url>",
    description:
      "Full URL of the liquidator soft whitelist endpoint. Entries are credit account or credit manager addresses. Does not prevent liquidation, but annotates failure notifications. Only applied in non-optimistic mode.",
    env: "WHITELIST_URL",
  }),
  /**
   * Full URL of the opening signer aggregate endpoint, used to approve opening of
   * liquidator contract accounts on credit managers with signature degen NFT.
   * Uses default value from SDK if not specified
   */
  openingSignerUrl: z.url().optional().register(zommandRegistry, {
    flags: "--opening-signer-url <url>",
    description:
      "Full URL of the opening signer endpoint, used to register liquidator contracts in credit managers with signature degen NFT. Uses default value from SDK if not specified",
    env: "OPENING_SIGNER_URL",
  }),
  /**
   * Static (hard) whitelist that prevents liquidation entirely.
   * Entries can be credit account, credit manager or token addresses.
   */
  hardWhitelist: z.array(clientWhitelistItemSchema).optional(),
  /**
   * Only check this account during local debug session
   */
  debugAccount: addressLike().optional().register(zommandRegistry, {
    flags: "--debug-account <address>",
    description: "Only check this account during local debug session",
    env: "DEBUG_ACCOUNT",
  }),
  /**
   * Only check this credit manager during local debug session
   */
  debugManager: addressLike().optional().register(zommandRegistry, {
    flags: "--debug-manager <address>",
    description: "Only check this credit manager during local debug session",
    env: "DEBUG_MANAGER",
  }),
  /**
   * Path to foundry/cast binary, so that we can create tree-like traces in case of errors
   * Used during optimistic liquidations
   */
  castBin: z.string().optional().register(zommandRegistry, {
    flags: "--cast-bin <path>",
    description:
      "Path to foundry/cast binary, so that we can create tree-like traces in case of errors",
    env: "CAST_BIN",
  }),
  /**
   * Timeout duration passed to `timeout` utility when running cast.
   * If unset, cast runs without a timeout. Accepts any value understood by `timeout(1)` (e.g. `30s`, `1m`).
   */
  castTimeout: z.string().optional().default("1m").register(zommandRegistry, {
    flags: "--cast-timeout <duration>",
    description:
      "Timeout duration for cast invocations (e.g. 30s, 1m). If unset, cast runs without a timeout.",
    env: "CAST_TIMEOUT",
  }),
  /**
   * Experimental: pass `--json` to cast, so traces are saved as `.json` files instead of ANSI `.trace` files
   */
  castJson: boolLike().optional().register(zommandRegistry, {
    flags: "--cast-json",
    description:
      "Experimental: pass --json to cast and save traces as .json instead of .trace",
    env: "CAST_JSON",
  }),
  /**
   * Suffix of cast trace file names: `<credit account>_<suffix>.trace`.
   * Random when not set
   */
  traceFileSuffix: z
    .string()
    .regex(/^[0-9A-Za-z_-]+$/)
    .optional()
    .register(zommandRegistry, {
      flags: "--trace-file-suffix <suffix>",
      description:
        "Suffix of cast trace file names: <credit account>_<suffix>.trace. Random when not set",
      env: "TRACE_FILE_SUFFIX",
    }),
  /**
   * Stale block threshold in seconds, to notify and try to rotate rpc provider. 0 means no monitoring
   */
  staleBlockThreshold: z.coerce
    .number()
    .nonnegative()
    .default(120)
    .register(zommandRegistry, {
      flags: "--stale-block-threshold <threshold>",
      description:
        "Stale block threshold in seconds, to notify and try to rotate rpc provider. 0 means no monitoring",
      env: "STALE_BLOCK_THRESHOLD",
    }),
  /**
   * Max block range size for eth_getLogs
   */
  logsPageSize: z.coerce
    .bigint()
    .nonnegative()
    .optional()
    .register(zommandRegistry, {
      flags: "--logs-page-size <size>",
      description: "Max block range size for eth_getLogs",
      env: "LOGS_PAGE_SIZE",
    }),
  /**
   * Polling interval in milliseconds, default to what's default in viem
   */
  pollingInterval: z.coerce
    .number()
    .nonnegative()
    .optional()
    .register(zommandRegistry, {
      flags: "--polling-interval <interval>",
      description:
        "Polling interval in milliseconds, default to what's default in viem",
      env: "POLLING_INTERVAL",
    }),
  /**
   * Private key used to send liquidation transactions
   * Required in non-optimistic mode, must not be set in optimistic mode
   */
  privateKey: z
    .string()
    .min(1)
    .transform((s): Hex => {
      return isHex(s) ? s : `0x${s}`;
    })
    .transform(CensoredString.transform<Hex>)
    .optional()
    .register(zommandRegistry, {
      flags: "--private-key <key>",
      description:
        "Private key used to send liquidation transactions. Required in non-optimistic mode, must not be set in optimistic mode",
      env: "PRIVATE_KEY",
    }),
  /**
   * Address to impersonate as transaction sender on anvil fork
   * Required in optimistic mode, must not be set in non-optimistic mode
   */
  liquidatorAddress: addressLike().optional().register(zommandRegistry, {
    flags: "--liquidator-address <address>",
    description:
      "Address to impersonate as transaction sender on anvil fork. Required in optimistic mode, must not be set in non-optimistic mode",
    env: "LIQUIDATOR_ADDRESS",
  }),
  /**
   * Minimum executor gas budget, in gas units. The required balance to send a
   * notification is computed as `minBalanceGas * currentGasPrice`.
   */
  minBalanceGas: z.coerce
    .bigint()
    .positive()
    // At some point on Mainnet there were 40 accounts
    // It costed ~80M gas to deleverage all of them, deleverage being the most expensive operation
    .default(85_000_000n)
    .register(zommandRegistry, {
      flags: "--min-balance-gas <gas>",
      description:
        "Minimum executor gas budget (in gas units); required balance = this * current gas price",
      env: "MIN_BALANCE_GAS",
    }),
  /**
   * Filter out all accounts with HF >= threshold during scan stage
   */
  hfThreshold: z.coerce
    .bigint()
    .nonnegative()
    .max(MAX_UINT256)
    .default(WAD - 1n) // 100% accounts are healthy, and credit account compressors filters by HF <= threshold
    .register(zommandRegistry, {
      flags: "--hf-threshold <threshold>",
      description:
        "Filter out all accounts with HF >= threshold during scan stage",
      env: "HF_THRESHOLD",
    }),
  /**
   * Default numSplits for router v3.1 contract
   */
  numSplits: z.coerce
    .bigint()
    .positive()
    .default(10n)
    .register(zommandRegistry, {
      flags: "--num-splits <splits>",
      description: "Default numSplits for router v3.1 contract",
      env: "NUM_SPLITS",
    }),
  /**
   * Liquidator mode
   */
  liquidationMode: z
    .enum([
      "full",
      "partial",
      "batch",
      "deleverage",
      "wallet-full",
      "wallet-partial",
    ])
    .default("full")
    .register(zommandRegistry, {
      flags: "--liquidation-mode <mode>",
      description:
        "Liquidator mode (full/partial/batch/deleverage/wallet-full/wallet-partial)",
      env: "LIQUIDATION_MODE",
    }),
  /**
   * Enable optimistic liquidations
   */
  optimistic: boolLike().optional().register(zommandRegistry, {
    flags: "--optimistic",
    description: "Enable optimistic liquidations",
    env: "OPTIMISTIC",
  }),
  /**
   * In optimistic mode, use real health factor range to scan for accounts
   * and do not force-enable deleverage bot on accounts.
   *
   * This mode can be used to test that deleverage bot is able to detect accounts correctly
   */
  useProductionScanner: boolLike().optional().register(zommandRegistry, {
    flags: "--use-production-scanner",
    description:
      "In optimistic mode, use real health factor range to scan for accounts and do not force-enable deleverage bot on accounts",
    env: "USE_PRODUCTION_SCANNER",
  }),
  /**
   * Explicitly set gas limit for SDK
   * -1 to disable explicitly setting gas limit in SDK
   * If not set, SDK will use default gas limit
   */
  gasLimit: z.coerce.bigint().optional().register(zommandRegistry, {
    flags: "--gas-limit <limit>",
    description: "Set gas limit for SDK",
    env: "GAS_LIMIT",
  }),
  /**
   * Do not send transactions in non-optimistic mode, just log them
   */
  dryRun: boolLike().optional().register(zommandRegistry, {
    flags: "--dry-run",
    description:
      "Do not send transactions in non-optimistic mode, just log them",
    env: "DRY_RUN",
  }),
  /**
   * Limit number of accounts to load from compressor. 0 = unlimited, let compressor decide
   */
  compressorBatchSize: z.coerce
    .number()
    .nonnegative()
    .default(0)
    .register(zommandRegistry, {
      flags: "--compressor-batch-size <size>",
      description:
        "Limit number of accounts to load from compressor. 0 = unlimited, let compressor decide",
      env: "COMPRESSOR_BATCH_SIZE",
    }),
  /**
   * Slippage value for pathfined
   */
  slippage: z.coerce
    .number()
    .min(0)
    .max(10000)
    .int()
    .default(50)
    .register(zommandRegistry, {
      flags: "--slippage <value>",
      description: "Slippage value for pathfinder",
      env: "SLIPPAGE",
    }),
  /**
   * By default, reserve prices are not updated (except for deleverage mode)
   */
  updateReservePrices: boolLike()
    .optional()
    .default(false)
    .register(zommandRegistry, {
      flags: "--update-reserve-prices",
      description: "Update reserve prices",
      env: "UPDATE_RESERVE_PRICES",
    }),
  /**
   * List of assets to keep on account after liquidation
   */
  keepAssets: optionalAddressArrayLike().register(zommandRegistry, {
    flags: "--keep-assets <assets...>",
    description: "List of assets to keep on account after liquidation",
    env: "KEEP_ASSETS",
  }),
  /**
   * Address that receives the liquidation premium and leftover underlying.
   * Defaults to the executor address when unset.
   */
  premiumReceiver: addressLike().optional().register(zommandRegistry, {
    flags: "--premium-receiver <address>",
    description:
      "Address that receives the liquidation premium and leftover underlying (defaults to executor address)",
    env: "PREMIUM_RECEIVER",
  }),

  /**
   * Directory to save json with optimistic liquidation results
   */
  outDir: z.string().default(".").register(zommandRegistry, {
    flags: "--out-dir <dir>",
    description: "Directory to save json with optimistic liquidation results",
    env: "OUT_DIR",
  }),
  /**
   * REST endpoint to POST json with optimistic liquidation results
   */
  outEndpoint: z.url().optional().register(zommandRegistry, {
    flags: "--out-endpoint <url>",
    description:
      "REST endpoint to POST json with optimistic liquidation results",
    env: "OUT_ENDPOINT",
  }),
  /**
   * Headers for REST endpoint
   */
  outHeaders: z
    .string()
    .default("{}")
    .transform(CensoredString.transform)
    .register(zommandRegistry, {
      flags: "--out-headers <headers>",
      description: "Headers for REST endpoint",
      env: "OUT_HEADERS",
    }),
  /**
   * s3 bucket to upload json with optimistic liquidation results
   */
  outS3Bucket: z.string().optional().register(zommandRegistry, {
    flags: "--out-s3-bucket <bucket>",
    description: "S3 bucket to upload json with optimistic liquidation results",
    env: "OUT_S3_BUCKET",
  }),
  /**
   * s3 bucket path prefix
   */
  outS3Prefix: z.string().default("").register(zommandRegistry, {
    flags: "--out-s3-prefix <prefix>",
    description: "S3 bucket path prefix",
    env: "OUT_S3_PREFIX",
  }),
  /**
   * Filename of json with optimistic liquidation results for s3 or dir output
   */
  outFileName: z.string().optional().register(zommandRegistry, {
    flags: "--out-file-name <name>",
    description:
      "Filename of json with optimistic liquidation results for s3 or dir output",
    env: "OUT_FILE_NAME",
  }),

  /**
   * Notifications, global and per-curator
   */
  ...NotificationsConfig.shape,
});

export type CommonSchema = z.infer<typeof CommonSchema>;

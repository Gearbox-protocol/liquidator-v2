import type { RevertedCall } from "@gearbox-protocol/liquidator-v2-config";
import type { AddressMap } from "@gearbox-protocol/sdk/onchain";
import {
  type Abi,
  ContractFunctionRevertedError,
  getAddress,
  isAddress,
  isHex,
} from "viem";
import { z } from "zod/v4";
import { decodeRevert } from "./decodeRevert.js";

/**
 * The fields of a node of cast's json trace (`cast call --trace --json`, `cast run --json`)
 * that the revert path needs
 */
const CastTraceNode = z.object({
  /** Arena indices of the calls this call made */
  children: z.array(z.number()),
  /** Calls and logs in execution order: `{ Call: i }` points to `children[i]` */
  ordering: z.array(z.record(z.string(), z.number())).optional(),
  trace: z.object({
    success: z.boolean(),
    /** e.g. `Revert`, `OutOfGas` */
    status: z.string().nullish(),
    kind: z.string(),
    address: z.string(),
    data: z.string(),
    output: z.string(),
    decoded: z
      .object({
        label: z.string().nullish(),
        call_data: z.object({ signature: z.string() }).nullish(),
      })
      .nullish(),
  }),
});

type CastTraceNode = z.infer<typeof CastTraceNode>;

const CastTrace = z.object({ arena: z.array(CastTraceNode) });

export interface GetRevertedCallsOptions {
  /** Errors to decode revert data with */
  abi: Abi;
  /** Used for contracts that cast did not label */
  labels?: AddressMap<string>;
}

/**
 * Calls on the path of the revert in a cast json trace, outermost first: the last one is where
 * the revert originated. Failures that a caller caught and ignored are not on the path.
 * Empty when the traced call did not revert, which can happen when a replay does not reproduce it
 * @throws when the trace is not in cast's json format
 */
export function getRevertedCalls(
  trace: unknown,
  options: GetRevertedCallsOptions,
): RevertedCall[] {
  const { arena } = CastTrace.parse(trace);
  const result: RevertedCall[] = [];
  const visited = new Set<number>();
  let parent: CastTraceNode | undefined;
  let index: number | undefined = 0;
  while (index !== undefined && !visited.has(index)) {
    const node: CastTraceNode | undefined = arena[index];
    if (!node || node.trace.success) {
      break;
    }
    visited.add(index);
    if (!isProxyForward(node, parent)) {
      result.push(toRevertedCall(node, options));
    }
    parent = node;
    index = nextOnPath(arena, node);
  }
  return result;
}

/**
 * The failed call that made `node` revert: the call it made last, or a call whose revert data
 * it bubbled up
 */
function nextOnPath(
  arena: CastTraceNode[],
  node: CastTraceNode,
): number | undefined {
  const lastAction = node.ordering?.at(-1);
  const lastCall = node.ordering
    ? lastAction?.Call !== undefined
      ? node.children[lastAction.Call]
      : undefined
    : node.children.at(-1);
  if (lastCall !== undefined && arena[lastCall]?.trace.success === false) {
    return lastCall;
  }
  const output = node.trace.output.toLowerCase();
  if (output === "0x") {
    return undefined;
  }
  return node.children.findLast(
    i =>
      arena[i]?.trace.success === false &&
      arena[i].trace.output.toLowerCase() === output,
  );
}

/**
 * A proxy delegating its own calldata to the implementation: the same call as its parent
 */
function isProxyForward(
  node: CastTraceNode,
  parent: CastTraceNode | undefined,
): boolean {
  return (
    node.trace.kind === "DELEGATECALL" &&
    parent?.trace.data.toLowerCase() === node.trace.data.toLowerCase()
  );
}

function toRevertedCall(
  node: CastTraceNode,
  { abi, labels }: GetRevertedCallsOptions,
): RevertedCall {
  const { address, data, output, status, decoded } = node.trace;
  const functionName =
    decoded?.call_data?.signature.split("(")[0] ||
    (data.length >= 10 ? data.slice(0, 10) : undefined);
  const contract = isAddress(address, { strict: false })
    ? getAddress(address)
    : undefined;
  const label =
    decoded?.label ?? (contract ? labels?.get(contract) : undefined);
  const decodedRevert =
    isHex(output) && output !== "0x"
      ? decodeRevert(
          new ContractFunctionRevertedError({
            abi,
            data: output,
            functionName: functionName ?? "",
          }),
        )
      : { revert: status ?? "unknown" };
  return { contract, label, functionName, ...decodedRevert };
}

import { fail } from "../core/errors.js";
import type { RpcRequest, RpcResponse } from "./protocol.js";

/**
 * Client side of the daemon protocol -- milestone M7, not implemented.
 * See src/transport/daemon.ts for why this layer is optional.
 */
export async function call<TParams, TResult>(_req: RpcRequest<TParams>): Promise<RpcResponse<TResult>> {
  fail("E_NOT_IMPLEMENTED", "Daemon transport is not implemented yet; the CLI runs commands directly.");
}

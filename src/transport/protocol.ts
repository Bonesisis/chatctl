/**
 * Wire protocol for the optional local daemon (milestone M7).
 *
 * Defined now, implemented later, so the CLI and the daemon can be built
 * against the same contract and `ops/` never needs to know which frontend
 * called it.
 *
 * Transport decision, recorded here because it is a security choice rather than
 * a style one: the daemon listens on a UNIX DOMAIN SOCKET at
 * ~/.chatctl/run/chatctl.sock with mode 0600 -- not on a loopback TCP port.
 * A loopback port is reachable by every process and every local user on the
 * machine; a 0600 socket is reachable only by its owner. Remote access is then
 * plain SSH running the CLI on the far side (`ssh host chatctl send ...`),
 * which reuses SSH's authentication instead of inventing another one.
 */

export interface RpcRequest<TParams = unknown> {
  id: string;
  /** e.g. "status", "chat.list", "send", "read", "inspect" */
  method: string;
  params: TParams;
  /** Protocol version, so an old client fails loudly against a new daemon. */
  v: 1;
}

export interface RpcOk<TResult = unknown> {
  id: string;
  ok: true;
  result: TResult;
}

export interface RpcErr {
  id: string;
  ok: false;
  error: { code: string; message: string; hint?: string; details?: string[] };
}

export type RpcResponse<TResult = unknown> = RpcOk<TResult> | RpcErr;

export const SOCKET_MODE = 0o600;
export const PROTOCOL_VERSION = 1 as const;

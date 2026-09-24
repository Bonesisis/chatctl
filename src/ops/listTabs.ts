import { withConnection } from "../browser/connect.js";
import { discoverChats } from "../chats/discover.js";
import type { BlockedTarget, ChatTarget } from "../chats/model.js";
import { checkProfileOwnership } from "../guard/account.js";
import { ChatctlError } from "../core/errors.js";
import type { ResolvedAccount } from "../accounts/registry.js";

export interface TabRow {
  index: number;
  alias: string | null;
  conversationId: string | null;
  targetId: string;
  kind: string;
  title: string;
  url: string;
  /** Another tab shows the same conversation, so this one is not uniquely addressable by --conv. */
  duplicate: boolean;
}

export interface ListTabsResult {
  account: ResolvedAccount;
  rows: TabRow[];
  blocked: BlockedTarget[];
}

/**
 * Lists this account's chats. Guard G2 still applies: we refuse to enumerate
 * tabs of a browser we cannot prove belongs to this account, because the list
 * itself leaks conversation titles.
 */
export async function listTabs(account: ResolvedAccount): Promise<ListTabsResult> {
  const ownership = checkProfileOwnership(account);
  if (!ownership.ok) {
    throw new ChatctlError(
      ownership.pid === null ? "E_BROWSER_NOT_RUNNING" : "E_PROFILE_NOT_OWNED",
      `Account "${account.alias}": ${ownership.reason}`,
      {
        details: [
          `expected profile: ${ownership.expectedProfileDir}`,
          `actual profile:   ${ownership.actualProfileDir ?? "<none>"}`,
        ],
        hint: ownership.pid === null ? `Start it with:  chatctl account start ${account.alias}` : undefined,
      },
    );
  }

  return withConnection(account.debugPort, async (conn) => {
    const { chats, blocked } = await discoverChats(conn, account.alias);
    return { account, rows: toRows(chats), blocked };
  });
}

export function toRows(chats: ChatTarget[]): TabRow[] {
  const convCounts = new Map<string, number>();
  for (const c of chats) {
    if (c.conversationId) convCounts.set(c.conversationId, (convCounts.get(c.conversationId) ?? 0) + 1);
  }
  return chats.map((c, i) => ({
    index: i + 1,
    alias: c.alias,
    conversationId: c.conversationId,
    targetId: c.targetId,
    kind: c.kind,
    title: c.title,
    url: c.url,
    duplicate: c.conversationId ? (convCounts.get(c.conversationId) ?? 0) > 1 : false,
  }));
}

import { loadAllowlist } from "../config/load.js";
import type { CdpConnection } from "../browser/connect.js";
import { inventory } from "../browser/targets.js";
import { classifyUrl } from "../guard/url.js";
import { aliasForConversation } from "./aliases.js";
import type { BlockedTarget, ChatInventory, ChatTarget } from "./model.js";

/**
 * Scans every open tab of one account's browser and splits them into usable
 * ChatGPT chats and everything else.
 *
 * Classification is URL-only here, which is cheap and touches no page. The
 * heavier DOM validation (guard G7) runs later and only against the single tab
 * a command has actually resolved -- there is no reason to poke at twenty tabs
 * to send one message.
 */
export async function discoverChats(conn: CdpConnection, accountAlias: string): Promise<ChatInventory> {
  const allowlist = loadAllowlist();
  const targets = await inventory(conn);

  const chats: ChatTarget[] = [];
  const blocked: BlockedTarget[] = [];

  for (const t of targets) {
    const verdict = classifyUrl(t.url, allowlist);
    if (!verdict.ok) {
      blocked.push({
        targetId: t.targetId,
        url: t.url,
        title: t.title,
        reason: verdict.reason ?? "not an allowed ChatGPT page",
      });
      continue;
    }
    chats.push({
      accountAlias,
      targetId: t.targetId,
      conversationId: verdict.conversationId,
      kind: verdict.kind,
      url: t.url,
      title: t.title,
      alias: aliasForConversation(accountAlias, verdict.conversationId, t.targetId),
      page: t.page,
    });
  }

  return { chats, blocked };
}

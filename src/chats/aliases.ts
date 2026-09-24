import { fail } from "../core/errors.js";
import { loadAliases, saveAliases } from "../config/load.js";

/**
 * A chat alias points at a conversation id, not at a tab.
 *
 * Tabs get new CDP target ids whenever they are closed and reopened, so an
 * alias bound to a target would silently rot. A conversation id survives
 * reloads, restarts and even a different machine. Unsaved new chats have no
 * conversation id yet, so they are stored as "target:<id>" and are explicitly
 * documented as ephemeral.
 */
const TARGET_PREFIX = "target:";

export type AliasBinding =
  | { kind: "conversation"; conversationId: string }
  | { kind: "target"; targetId: string };

export function parseBinding(raw: string): AliasBinding {
  return raw.startsWith(TARGET_PREFIX)
    ? { kind: "target", targetId: raw.slice(TARGET_PREFIX.length) }
    : { kind: "conversation", conversationId: raw.toLowerCase() };
}

export function serializeBinding(b: AliasBinding): string {
  return b.kind === "target" ? TARGET_PREFIX + b.targetId : b.conversationId.toLowerCase();
}

export function listAliases(accountAlias: string): Record<string, AliasBinding> {
  const file = loadAliases();
  const raw = file.byAccount[accountAlias] ?? {};
  const out: Record<string, AliasBinding> = {};
  for (const [name, value] of Object.entries(raw)) out[name] = parseBinding(value);
  return out;
}

export function lookupAlias(accountAlias: string, chatAlias: string): AliasBinding | null {
  return listAliases(accountAlias)[chatAlias] ?? null;
}

export function requireAlias(accountAlias: string, chatAlias: string): AliasBinding {
  const b = lookupAlias(accountAlias, chatAlias);
  if (!b) {
    const known = Object.keys(listAliases(accountAlias));
    fail("E_ALIAS_UNKNOWN", `Account "${accountAlias}" has no chat alias "${chatAlias}".`, {
      details: known.length ? [`known aliases: ${known.join(", ")}`] : ["this account has no chat aliases yet"],
      hint: "Bind one with:  chatctl chat alias <name> --conv <conversation-id>",
    });
  }
  return b;
}

export function setAlias(accountAlias: string, chatAlias: string, binding: AliasBinding): void {
  const file = loadAliases();
  const forAccount = file.byAccount[accountAlias] ?? {};
  forAccount[chatAlias] = serializeBinding(binding);
  file.byAccount[accountAlias] = forAccount;
  saveAliases(file);
}

export function removeAlias(accountAlias: string, chatAlias: string): boolean {
  const file = loadAliases();
  const forAccount = file.byAccount[accountAlias];
  if (!forAccount || !(chatAlias in forAccount)) return false;
  delete forAccount[chatAlias];
  file.byAccount[accountAlias] = forAccount;
  saveAliases(file);
  return true;
}

/** Reverse lookup so listings can show the alias next to each chat. */
export function aliasForConversation(accountAlias: string, conversationId: string | null, targetId: string): string | null {
  for (const [name, binding] of Object.entries(listAliases(accountAlias))) {
    if (binding.kind === "conversation" && conversationId && binding.conversationId === conversationId.toLowerCase()) {
      return name;
    }
    if (binding.kind === "target" && binding.targetId === targetId) return name;
  }
  return null;
}

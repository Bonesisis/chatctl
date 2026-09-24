/**
 * Library surface. The CLI is one frontend over these; the planned daemon
 * (docs/ROADMAP.md, M7) will be another. Both go through `ops/`, which means
 * neither can skip the guard chain.
 */
export { ChatctlError, isChatctlError, type ErrorCode } from "./core/errors.js";
export { ExitCode } from "./core/exitcodes.js";

export { listAccounts, findAccount, requireAccount, addAccount, updateAccount, removeAccount } from "./accounts/registry.js";
export type { ResolvedAccount } from "./accounts/registry.js";
export { resolveAccount, setActiveAccount, activeAccountAlias } from "./accounts/session.js";

export { launchBrowser, stopBrowser } from "./browser/launcher.js";
export { locateBrowser, listBrowsers } from "./browser/locate.js";
export { connect, withConnection } from "./browser/connect.js";

export { discoverChats } from "./chats/discover.js";
export { resolveTarget } from "./chats/resolve.js";
export type { ChatTarget, ChatInventory } from "./chats/model.js";

export { checkOrigin } from "./guard/allowlist.js";
export { classifyUrl, extractConversationId } from "./guard/url.js";
export { preflight } from "./guard/preflight.js";
export type { GuardStep, PreflightResult } from "./guard/preflight.js";

export { send } from "./ops/send.js";
export { read } from "./ops/read.js";
export { status } from "./ops/status.js";
export { doctor } from "./ops/doctor.js";
export { inspect } from "./ops/inspect.js";
export { listTabs } from "./ops/listTabs.js";

/**
 * Resolves the local command that starts each provider runtime.
 *
 * This is a leaf module: the registry, the agent-engines adapters and the ACP
 * adapters all need the command, so keeping it here stops those modules from
 * importing one another in a cycle.
 */

import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import type { AiProviderId } from "../../ai-model-settings.ts"
import type { ProviderCommand } from "./types.ts"

/**
 * Where Antigravity's installer puts `agy`. That folder is often missing from
 * the PATH a desktop app inherits, so this copy wins when it exists.
 */
const ANTIGRAVITY_INSTALLED_COMMAND = join(homedir(), ".local", "bin", "agy")

/**
 * Returns a local command without interpreting user input through a shell.
 * Each provider can be pointed at another executable with its
 * `BLITZ_<PROVIDER>_COMMAND` environment variable.
 */
export function providerCommand(providerId: AiProviderId): ProviderCommand {
  switch (providerId) {
    case "codex":
      return {
        executable: process.env.BLITZ_CODEX_COMMAND?.trim() || "codex",
        args: [],
      }
    case "claude-code":
      return {
        executable: process.env.BLITZ_CLAUDE_CODE_COMMAND?.trim() || "claude",
        args: [],
      }
    case "opencode":
      return {
        executable: process.env.BLITZ_OPENCODE_COMMAND?.trim() || "opencode",
        args: ["acp"],
      }
    case "antigravity":
      return {
        executable:
          process.env.BLITZ_ANTIGRAVITY_COMMAND?.trim() ||
          (existsSync(ANTIGRAVITY_INSTALLED_COMMAND)
            ? ANTIGRAVITY_INSTALLED_COMMAND
            : "agy"),
        args: ["acp"],
      }
  }
}

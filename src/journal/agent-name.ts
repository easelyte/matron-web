/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** What to call the agent where the app doesn't know which one it is, or means all of them. */
export const YOUR_AGENT = "Your agent";

/** A conversation's `agent_kind` as its name. */
export function agentKindName(kind: string | null | undefined): string {
    return kind === "claude" ? "Claude" : kind === "codex" ? "Codex" : YOUR_AGENT;
}

/** The same name in the middle of a sentence: "Ask your agent". */
export function midSentence(name: string): string {
    return name === YOUR_AGENT ? "your agent" : name;
}

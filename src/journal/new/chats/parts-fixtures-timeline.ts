/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalEvent, SessionStatus, ToolStreamState } from "../../types";

export function timelinePartsEvents(now: number, convoId: string): JournalEvent[] {
    let seq = 0;
    const event = (type: string, payload: JournalEvent["payload"], sender = "agent:alice"): JournalEvent => ({
        seq: ++seq,
        ts: now - (20 - seq) * 60_000,
        convo_id: convoId,
        sender,
        type,
        payload,
    });
    const queue = (id: string, text: string): JournalEvent =>
        event("prompt", {
            kind: "queued_release",
            prompt_id: id,
            items: [{ id, text }],
            actions: [
                { id: "send", label: "Send now", intent: "primary" },
                { id: "cancel", label: "Cancel", intent: "neutral" },
            ],
            edit: { mode: "replace", hold_seconds: 600 },
        });
    const release = (id: string, action: string): JournalEvent =>
        event("prompt_reply", { kind: "queued_release", prompt_id: id, action, released: [id] });
    return [
        event("text", { body: "Update the example documentation and run the tests." }, "user:alice"),
        event("text", { body: "I'll check the documentation first.", from: "assistant" }),
        event("tool_output", { command: "cat README.md", exit_code: 0, snippet: "# Example\nA small sample project." }),
        event("diff", {
            display_path: "README.md",
            added: 2,
            removed: 1,
            diff: "@@ -1,2 +1,3 @@\n # Example\n-A small sample project.\n+A small example project.\n+Run pnpm test to check it.",
        }),
        event("tool_output", { command: "pnpm test", exit_code: 1, snippet: "1 test failed" }),
        event("tool_output", { command: "pnpm test", exit_code: 0, snippet: "12 tests passed" }),
        event("text", { body: "The examples are updated and the tests pass.", from: "assistant" }),
        queue("example-message", "Please also check the spelling."),
        queue("example-edited", "Include the screenshots."),
        release("example-edited", "edited"),
        queue("example-expired", "Check the old notes."),
        release("example-expired", "expired"),
        event("permission_request", {
            kind: "agent_chat",
            request: "invite",
            room_id: "example-room",
            from_device_id: 1,
            target_device_id: 2,
            from_name: "alice",
            to_name: "bob",
            topic: "Documentation review",
            justification: "Ask for a second opinion on the examples.",
        }),
        event("permission_request", {
            kind: "agent_spawn",
            request_id: "example-spawn",
            task: "Read the examples and suggest improvements.",
            topic: "Review examples",
            from_name: "alice",
            target_name: "box-a",
            workdir: "~/example",
            agent: "codex",
        }),
        event("spawn_outcome", { request_id: "example-earlier-spawn", outcome: "started", room_id: "example-child" }),
        event("coordinator", { role: "assigned" }),
        event("routine", { routine_id: "example-routine", name: "Daily summary", action: "fired" }),
        event("consent_decision", { kind: "spawn", decision: "approve", reason: "Review task is read-only." }),
        queue("example-sent", "Please verify the links."),
        release("example-sent", "send"),
    ];
}

// These two pieces are transient snapshot state, not journal events.
export const timelinePartsContext: NonNullable<SessionStatus["context"]> = {
    tokens: 420_000,
    window: 500_000,
    pct: 84,
};

const content = "Preparing tests…\nChecking examples…\n12 tests passed\nWriting summary…";
export const timelinePartsToolStream: ToolStreamState = {
    messageRef: "example-live-tool",
    command: "pnpm test",
    content,
    offset: content.length,
    headTruncated: false,
};

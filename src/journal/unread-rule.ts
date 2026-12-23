/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { asString, isObject, isSilentEvent, MESSAGE_EVENT_TYPES } from "./types";

/** Mirrors the journal's rule for messages addressed to the user. */
export function counted(event: { type: string; sender: string; payload?: unknown }): boolean {
    const { type, sender } = event;
    if (!MESSAGE_EVENT_TYPES.has(type) || sender.startsWith("user:") || type === "tool_output" || type === "diff") {
        return false;
    }
    const payload = isObject(event.payload) ? event.payload : undefined;
    if (isSilentEvent({ payload })) return false;
    if (type === "spawn_outcome") return payload?.outcome === "failed";
    if (type !== "text") return true;
    return (
        !isObject(payload?.notice) &&
        !isObject(payload?.step) &&
        !asString(payload?.fallback_for) &&
        payload?.from !== "agent" &&
        !isObject(payload?.from_session) &&
        // Another person's agent in a room talks to our agent. The same agent in a people chat
        // (its copies carry `sent_at`) talks to the user.
        !(sender.startsWith("person:") && payload?.via === "agent" && payload.sent_at == null)
    );
}

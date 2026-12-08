/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalEvent } from "../../types";

export function mediaPartsEvents(now: number, convoId: string): JournalEvent[] {
    const parts: { type: string; payload: Record<string, unknown> }[] = [
        { type: "image", payload: { expired: true, caption: "Previous sketch" } },
        { type: "file", payload: { expired: true, filename: "notes.pdf", content_type: "application/pdf" } },
        {
            type: "file",
            payload: {
                blob_ref: "fixture-voice",
                filename: "voice.wav",
                voice_note: true,
                content_type: "audio/wav",
                size: 2048,
            },
        },
        {
            type: "file",
            payload: {
                blob_ref: "fixture-recording",
                filename: "recording.wav",
                content_type: "audio/wav",
                size: 25000000,
            },
        },
        { type: "text", payload: { body: "🔀 Subtask: Review the notes" } },
    ];
    return parts.map((part, index) => ({
        ...part,
        seq: index + 1,
        convo_id: convoId,
        sender: "agent:bob",
        ts: now - (parts.length - index) * 60_000,
    }));
}

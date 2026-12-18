/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { DISPLAY_MODES, parseDisplayMode, showsTheWork } from "../display-mode";
import { MatronJournalClient } from "../client";
import type { SpawnConsentRows, TrackerComment } from "../types";
import { hidingAutoApprovedReplies } from "../tracker/auto-approved";

describe("display mode parsing", () => {
    it("lists Quiet, Standard and Developer", () => {
        expect(DISPLAY_MODES.map((mode) => mode.value)).toEqual(["quiet", "standard", "developer"]);
    });

    it.each([
        ["quiet", "quiet"],
        ["standard", "standard"],
        ["developer", "developer"],
        [undefined, "quiet"],
        [null, "quiet"],
        ["", "quiet"],
        ["Developer", "quiet"],
        ["verbose", "quiet"],
        [3, "quiet"],
    ])("reads %p as %s", (raw, mode) => {
        expect(parseDisplayMode(raw)).toBe(mode);
    });

    it("derives the old show-the-work switch: only Developer shows it", () => {
        expect(showsTheWork("developer")).toBe(true);
        expect(showsTheWork("standard")).toBe(false);
        expect(showsTheWork("quiet")).toBe(false);
    });
});

describe("display mode in the user settings", () => {
    const parse = (client: MatronJournalClient, settings: unknown): Promise<void> =>
        (client as unknown as { handleFrame(frame: unknown): Promise<void> }).handleFrame({
            kind: "control",
            op: "settings",
            settings,
        });

    it("keeps a known mode, reads an unknown one as quiet, and keeps the last mode when the key is absent", async () => {
        const client = new MatronJournalClient();
        await parse(client, { notices: true });
        expect(client.getSnapshot().userSettings).toEqual({ notices: true });
        await parse(client, { notices: true, display_mode: "developer" });
        expect(client.getSnapshot().userSettings?.display_mode).toBe("developer");
        await parse(client, { notices: false });
        expect(client.getSnapshot().userSettings?.display_mode).toBe("developer");
        await parse(client, { notices: false, display_mode: "loud" });
        expect(client.getSnapshot().userSettings?.display_mode).toBe("quiet");
    });
});

describe("agent replies on an auto-approved request", () => {
    const comment = (id: string, over: Partial<TrackerComment> = {}): TrackerComment =>
        ({
            id,
            item_id: "i1",
            author: "agent",
            device_id: 1,
            kind: "comment",
            body: id,
            attachments: [],
            created_at: 1,
            ...over,
        }) as TrackerComment;
    const thread = [
        comment("agent-note"),
        comment("agent-question", { actions: ["Yes", "No"] }),
        comment("user-note", { author: "user" }),
        comment("status", { kind: "status" }),
    ];
    const approved = (outcome: SpawnConsentRows["outcome"] = null): SpawnConsentRows => ({
        request: null,
        outcome,
        coordinatorDecision: { kind: "spawn", approved: true, reason: "", askId: "r1" },
    });
    const ids = (comments: TrackerComment[]): string[] => comments.map((entry) => entry.id);

    it.each(["quiet", "standard"] as const)("hides the agent's plain replies in %s mode", (mode) => {
        expect(ids(hidingAutoApprovedReplies(thread, mode, approved()))).toEqual([
            "agent-question",
            "user-note",
            "status",
        ]);
    });

    it("shows everything in Developer mode", () => {
        expect(hidingAutoApprovedReplies(thread, "developer", approved())).toBe(thread);
    });

    it("shows everything when the request failed", () => {
        const failed = approved({ outcome: "failed", request_id: "r1" });
        expect(hidingAutoApprovedReplies(thread, "quiet", failed)).toBe(thread);
    });

    it("shows everything when the Coordinator did not approve it, or declined", () => {
        expect(hidingAutoApprovedReplies(thread, "quiet", undefined)).toBe(thread);
        expect(hidingAutoApprovedReplies(thread, "quiet", { outcome: null })).toBe(thread);
        const declined: SpawnConsentRows = {
            request: null,
            outcome: null,
            coordinatorDecision: { kind: "spawn", approved: false, reason: "", askId: "r1" },
        };
        expect(hidingAutoApprovedReplies(thread, "quiet", declined)).toBe(thread);
    });
});

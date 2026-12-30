/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { mayWrite } from "../new/projects/shared";
import { JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { sharedFixture, sharedItemsFixture } from "../new/projects/shared-fixtures";
import {
    asSharedItem,
    ownerKey,
    sharedItemClient,
    type SharedItemHost,
    type SharedItemRecord,
} from "../new/projects/shared-item";
import type { Session, SharedMission, TrackerComment } from "../types";

const NOW = new Date(2026, 11, 3, 15).getTime();
const session = { username: "alice", serverUrl: "https://chat.example.org" } as Session;
const missions = sharedFixture(NOW);
/** Priya's, on the user's own journal; Dana's, on another one. */
const near = missions.find((row) => row.id === "ms_s01")!;
const far = missions.find((row) => row.id === "ms_s09")!;
const record = (id: string): SharedItemRecord => sharedItemsFixture(NOW).find(({ item }) => item.id === id)!;

const line = (more: Partial<TrackerComment> & { withdrawn?: boolean }): TrackerComment => ({
    id: "ic_1",
    item_id: "it_s44",
    author: "agent",
    device_id: 7,
    device_name: "desk",
    kind: "comment",
    body: "Words",
    attachments: [],
    created_at: NOW,
    convo_id: "c1",
    convo_title: "A private chat",
    actions: ["Yes"],
    ...more,
});
const shownLines = (comments: TrackerComment[], mission = near): TrackerComment[] =>
    asSharedItem({ item: record("it_s44").item, comments }, mission, session).comments;

describe("another person's item in the viewer's words", () => {
    it("names the owner and their agent, never the viewer", () => {
        const shown = shownLines([line({ author: "user" }), line({ author: "agent" })]);
        expect(shown.map((row) => [row.author, row.attribution])).toEqual([
            ["agent", "Priya"],
            ["agent", "Priya's agent"],
        ]);
    });

    it("the viewer's own words are theirs, their agent's are their agent's, anybody else has a name", () => {
        const shown = shownLines([
            line({ contributor: { name: "alice", via: "user" } }),
            line({ contributor: { name: "alice", via: "agent" } }),
            line({ contributor: { name: "bob", via: "user" } }),
        ]);
        expect(shown.map((row) => [row.author, row.attribution])).toEqual([
            ["user", undefined],
            ["agent", "Your agent"],
            ["agent", "bob"],
        ]);
    });

    it("on another journal the viewer goes by their address, read from the copy's meta", () => {
        const by = (name: string): TrackerComment =>
            line({ meta: { contributor: { name, via: "user" } } as unknown as TrackerComment["meta"] });
        const shown = shownLines([by("alice@chat.example.org"), by("alice@example.net")], far);
        expect(shown[0].author).toBe("user");
        expect(shown[1].author).toBe("agent");
        expect(shown[1].attribution).toContain("alice");
    });

    it("leaves out withdrawn lines and whose turn it is, and keeps a close", () => {
        const turn = (state: "open" | "closed", awaiting: "user" | "agent") => ({ state, awaiting, resolution: null });
        const shown = shownLines([
            line({ id: "gone", withdrawn: true }),
            line({ id: "gone2", withdrawn_at: NOW }),
            line({
                id: "turn",
                kind: "status",
                body: "",
                meta: { from: turn("open", "agent"), to: turn("open", "user") },
            }),
            line({
                id: "close",
                kind: "status",
                body: "",
                meta: { from: turn("open", "agent"), to: turn("closed", "agent") },
            }),
        ]);
        expect(shown.map((row) => [row.id, row.kind])).toEqual([["close", "status"]]);
    });

    it("carries no buttons, chats or boxes, and nothing waits for the viewer", () => {
        const { item, comments } = asSharedItem(
            {
                item: {
                    ...record("it_s45").item,
                    actions: ["Short", "Long"],
                    recommended_action: "Short",
                    origin_convo_id: "c9",
                    origin_convo_title: "A private chat",
                },
                comments: [line({})],
            },
            near,
            session,
        );
        expect(item.awaiting).toBe("agent");
        expect(item.actions).toEqual([]);
        expect(item.recommended_action).toBeNull();
        expect(JSON.stringify([item, comments])).not.toMatch(/private chat|desk|"c9"|"c1"/);
        expect(comments[0].actions).toEqual([]);
    });

    it("only an Editor of an open mission may write", () => {
        expect(mayWrite(near)).toBe(true);
        expect(mayWrite({ ...near, state: "closed" } as SharedMission)).toBe(false);
        expect(mayWrite(far)).toBe(false);
    });
});

describe("the stand-in client", () => {
    const api = {
        item: jest.fn(),
        postItemComment: jest.fn(),
        closeItem: jest.fn(),
        reopenItem: jest.fn(),
    };
    let real: MatronJournalClient;
    let host: SharedItemHost;
    const open = (mission = near, itemId = "it_s44"): MatronJournalClient => {
        host = {
            client: real,
            mission,
            itemId,
            items: [{ id: "it_s45", num: 45 } as SharedItemHost["items"][number]],
            filedBy: "Priya's agent",
            onWritten: jest.fn(async () => undefined),
            canWrite: () => true,
            onDoubt: jest.fn(),
            onNotice: jest.fn(),
            onOpenItem: jest.fn(),
            onBack: jest.fn(),
        };
        return sharedItemClient(() => host);
    };
    const settle = async (): Promise<void> => {
        for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    };

    beforeEach(() => {
        jest.resetAllMocks();
        real = new MatronJournalClient();
        jest.spyOn(real, "timelineApi").mockReturnValue(api as unknown as ReturnType<typeof real.timelineApi>);
        const own = real.getSnapshot();
        jest.spyOn(real, "getSnapshot").mockReturnValue({
            ...own,
            session,
            conversations: [{ id: "own", title: "My own chat" }],
        } as unknown as typeof own);
    });

    it("knows nothing of the viewer's chats, boxes and missions, and keeps its snapshot", () => {
        const stand = open();
        const state = stand.getSnapshot();
        expect(state.conversations).toEqual([]);
        expect(state.missions).toEqual([near]);
        expect(state.agents).toEqual([{ device_id: 0, name: "Priya's agent" }]);
        expect(stand.getSnapshot()).toBe(state);
        host = { ...host, filedBy: null };
        expect(stand.getSnapshot()).not.toBe(state);
    });

    it("sends a comment to the item's own id, words only", async () => {
        const stand = open();
        api.postItemComment.mockResolvedValue({});
        const file = { blob_ref: "b1", name: "a.png", mime: "image/png", size: 1 };
        const out = await stand.postTrackerComment(44, { body: "Hello", attachments: [file] }, "key-1");
        expect(out).toEqual({ ok: true });
        expect(api.postItemComment).toHaveBeenCalledWith("it_s44", { body: "Hello" }, "key-1");
        expect(host.onWritten).toHaveBeenCalledWith(false);
    });

    it("says when the owner's journal has yet to take a write", async () => {
        const stand = open(far, "it_s5");
        api.closeItem.mockResolvedValue({ queued: true });
        await stand.closeTrackerItem(5, "done");
        expect(api.closeItem).toHaveBeenCalledWith("it_s5", { resolution: "done" }, expect.any(String));
        expect(host.onWritten).toHaveBeenCalledWith(true);
    });

    it.each([
        [403, undefined, "Priya lets you read this now, not change it.", true],
        [409, { blocked_by: "closed" }, "Priya closed this mission.", true],
        [409, {}, "This changed in the meantime. Check it and try again.", false],
        [404, undefined, expect.any(String), true],
    ])("explains a refused write: %s %j", async (status, body, words, doubted) => {
        const stand = open();
        const code = status === 403 ? "forbidden" : status === 404 ? "not_found" : "conflict";
        const refusal = Object.assign(new JournalApiError("Refused", status, code), body ? { body } : {});
        api.postItemComment.mockRejectedValue(refusal);
        api.reopenItem.mockRejectedValue(refusal);
        expect(await stand.postTrackerComment(44, { body: "Hello" })).toEqual({ ok: false, reason: words });
        await stand.reopenTrackerItem(44);
        expect(host.onNotice).toHaveBeenCalledWith(words);
        expect(host.onWritten).not.toHaveBeenCalled();
        expect((host.onDoubt as jest.Mock).mock.calls.length > 0).toBe(doubted);
    });

    it("a number in the owner's words is the owner's, not the viewer's", async () => {
        const stand = open();
        const lookup = jest.spyOn(real, "trackerLinkInfo");
        const own = jest.spyOn(real, "openTrackerLink").mockImplementation(() => undefined);
        stand.openTrackerLink("item", "45");
        stand.openTrackerLink("item", String(near.num));
        await settle();
        expect(host.onOpenItem).toHaveBeenCalledWith("it_s45");
        expect(host.onBack).toHaveBeenCalledTimes(1);
        expect(lookup).not.toHaveBeenCalled();

        lookup.mockResolvedValueOnce({ status: "missing" } as never);
        stand.openTrackerLink("item", "12");
        await settle();
        expect(lookup).toHaveBeenCalledWith(ownerKey(near), 12);
        expect(host.onNotice).toHaveBeenLastCalledWith("You can't open #12 from here.");

        (host.onOpenItem as jest.Mock).mockClear();
        lookup.mockResolvedValueOnce({
            status: "found",
            hit: { kind: "item", id: "it_elsewhere", mission: { id: "ms_elsewhere", num: 23 } },
        });
        stand.openTrackerLink("item", "13");
        await settle();
        expect(host.onOpenItem).not.toHaveBeenCalled();
        expect(host.onNotice).toHaveBeenLastCalledWith("You can't open #13 from here.");

        lookup.mockResolvedValueOnce({ status: "found", hit: { kind: "item", id: "it_closed" } });
        api.item.mockResolvedValueOnce({ item: { mission_id: near.id } });
        stand.openTrackerLink("item", "14");
        await settle();
        expect(host.onOpenItem).toHaveBeenLastCalledWith("it_closed");

        stand.openTrackerLink("convo", "c1");
        expect(host.onNotice).toHaveBeenLastCalledWith("That chat is Priya's.");
        expect(own).not.toHaveBeenCalled();
    });

    it("a file that is gone makes the page look again", async () => {
        const stand = open();
        jest.spyOn(real, "mediaUrl").mockRejectedValueOnce(new JournalApiError("Not found", 404, "not_found"));
        await expect(stand.mediaUrl("b1")).rejects.toThrow("Not found");
        expect(host.onDoubt).toHaveBeenCalledTimes(1);
        jest.spyOn(real, "mediaUrl").mockRejectedValueOnce(new JournalApiError("Peer unreachable", 502));
        await expect(stand.mediaUrl("b1")).rejects.toThrow("Peer unreachable");
        expect(host.onDoubt).toHaveBeenCalledTimes(1);
    });
});

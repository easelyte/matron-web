/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { autoDecidedItems, quietSpawnNoise, steerNote } from "../new/chats/quiet-spawns";
import { quietTranscript } from "../new/chats/quiet-system";
import type { JournalEvent } from "../types";

let seq = 0;
function ev(type: string, payload: JournalEvent["payload"], sender = "agent:box-a"): JournalEvent {
    seq += 1;
    return { seq, type, payload, convo_id: "coord", sender, ts: seq };
}

const STEER = "↪ Sent into the running turn (the agent sees it once the current step finishes).";

function card(id: string): JournalEvent {
    return ev("permission_request", { kind: "agent_spawn", request_id: id, task: "Draw a dog.", topic: id });
}
function marker(n: number, action: string, extra: JournalEvent["payload"] = {}): JournalEvent {
    return ev("item", {
        item_id: `it-${n}`,
        num: n,
        kind: "question",
        consent: "spawn",
        action,
        by: "agent",
        ...extra,
    });
}
function decision(id: string, auto = true): JournalEvent {
    return ev(
        "consent_decision",
        { kind: "spawn", request_id: id, decision: "approve", by: "coordinator", reason: "r", ...(auto && { auto }) },
        "journal",
    );
}
function closed(n: number, extra: JournalEvent["payload"] = {}): JournalEvent {
    return marker(n, "closed", {
        resolution: "decided",
        awaiting: null,
        comment: { id: `cm-${n}`, body: "Approved automatically: r." },
        ...extra,
    });
}
function startedNotice(id: string): JournalEvent {
    const body = `🚀 Spawn ${id}: session started on the target box. Link it as [title](matron://convo/c-${id}).`;
    return ev("text", { body, notice: { kind: "spawn", summary: `Spawn ${id}: session started` } });
}
function autoSpawn(n: number, id: string): JournalEvent[] {
    return [
        card(id),
        marker(n, "created", { awaiting: "user" }),
        decision(id),
        closed(n),
        ev("spawn_outcome", { request_id: id, outcome: "started", child_convo_id: `c-${id}` }, "journal"),
        startedNotice(id),
        marker(n, "commented", { resolution: "decided", comment: { id: `cm-${n}-b`, body: "Started." } }),
    ];
}
const shown = (events: JournalEvent[]): number[] => quietSpawnNoise(quietTranscript(events), events).map((e) => e.seq);

beforeEach(() => {
    seq = 0;
});

test("recognises the bridge's running-turn note, never the person's own words", () => {
    expect(steerNote(ev("text", { body: STEER, from: "assistant" }))).toBe(true);
    expect(steerNote(ev("text", { body: "↪ Sent into the running turn (claude sees it…)" }))).toBe(true);
    expect(steerNote(ev("text", { body: STEER }, "user:alice"))).toBe(false);
    expect(steerNote(ev("text", { body: "I sent it into the running turn." }))).toBe(false);
});

test("an automatically approved spawn is its card alone", () => {
    const events = [
        ev("text", { body: "Two dogs." }, "user:alice"),
        ev("text", { body: STEER }),
        ...autoSpawn(41, "a"),
    ];
    // The user's message and the card (seq 3); everything else the card already says.
    expect(shown(events)).toEqual([1, 3]);
});

test("two spawns, each paired with its own item", () => {
    const events = [...autoSpawn(41, "a"), ...autoSpawn(42, "b")];
    expect([...autoDecidedItems(events)].sort()).toEqual(["it-41", "it-42"]);
    expect(shown(events)).toEqual([1, 8]);
});

test("an item still waiting on the person stays", () => {
    const events = [card("a"), marker(41, "created", { awaiting: "user" })];
    expect(autoDecidedItems(events).size).toBe(0);
    expect(shown(events)).toEqual([1, 2]);
});

test("a spawn the person approved keeps its decided card", () => {
    const events = [card("a"), marker(41, "created", { awaiting: "user" }), closed(41, { by: "user" })];
    expect(autoDecidedItems(events).size).toBe(0);
});

test("a decision without the automatic mark keeps the card", () => {
    const events = [card("a"), marker(41, "created", { awaiting: "user" }), decision("a", false), closed(41)];
    expect(autoDecidedItems(events).size).toBe(0);
});

test("the person writing on the item keeps it", () => {
    const events = [
        card("a"),
        marker(41, "created", { awaiting: "user" }),
        decision("a"),
        closed(41),
        marker(41, "commented", { by: "user", comment: { id: "cm-x", body: "Why this box?" } }),
    ];
    expect(autoDecidedItems(events).size).toBe(0);
});

test("an item reopened after the automatic close keeps it", () => {
    const events = [
        card("a"),
        marker(41, "created", { awaiting: "user" }),
        decision("a"),
        closed(41),
        marker(41, "reopened", { awaiting: "user" }),
    ];
    expect(autoDecidedItems(events).size).toBe(0);
});

test("a cancelled item (the start failed) keeps its card and failure notice", () => {
    const id = "a";
    const events = [
        card(id),
        marker(41, "created", { awaiting: "user" }),
        decision(id),
        closed(41, { resolution: "cancelled" }),
        ev("text", { body: `❌ Spawn ${id}: failed (box_offline).`, notice: { kind: "spawn", summary: "failed" } }),
    ];
    expect(autoDecidedItems(events).size).toBe(0);
    // The created marker (2) is left for the item-card fold, which shows only the newest card.
    expect(shown(events)).toEqual([1, 2, 4, 5]);
});

test("a started notice whose card is not loaded stays", () => {
    expect(shown([startedNotice("elsewhere")])).toEqual([1]);
});

test("a consent item named by its ask (consent_ask) pairs without position", () => {
    const events = [
        card("a"),
        card("b"),
        marker(42, "created", { consent_ask: "a", awaiting: "user" }),
        decision("a"),
        closed(42),
    ];
    expect([...autoDecidedItems(events)]).toEqual(["it-42"]);
});

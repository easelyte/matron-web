/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new For you rules against the shared design fixtures (copied from the design commit in
 * design.lock): every state's rows, strings, buttons and tab counts must come out as the fixture
 * expects.
 */

import { readdirSync, readFileSync } from "node:fs";

import {
    ageLabel,
    fromTrackerItem,
    inTab,
    matchesQuery,
    rowButton,
    tabCounts,
    toRow,
    type ForYouItem,
    type ForYouTab,
} from "../../../src/journal/new/for-you/model";
import { fixtureScreen, type FixtureItem, type FixtureItems } from "../../../src/journal/new/for-you/fixtures";
import type { TrackerItem } from "../../../src/journal/types";

const DIR = "test/fixtures/design/for-you";
const read = (name: string) => JSON.parse(readFileSync(`${DIR}/${name}`, "utf8"));

const ITEMS: FixtureItems = read("items.json");
const NOW = Date.parse(ITEMS.clock.now);

function fromFixture(item: FixtureItem): ForYouItem {
    return fixtureScreen(ITEMS, {
        state: "list",
        tab: "needs-you",
        query: "",
        selected_id: null,
        item_ids: [],
        tab_counts: { "needs-you": 0, "all-open": 0, done: 0, spare: 0 },
    }).items.find((i) => i.num === item.id)!;
}

const states = readdirSync(DIR).filter((name) => name.startsWith("state-"));

describe("new For you against the design fixtures", () => {
    it("has the fixtures", () => {
        expect(states.length).toBeGreaterThanOrEqual(8);
    });

    for (const name of states) {
        const state = read(name);
        it(`${state.state}: rows, strings, buttons and counts`, () => {
            const screen = fixtureScreen(ITEMS, state);
            const items = screen.items;
            const tab = state.tab as ForYouTab;
            const shown = items.filter((item) => inTab(item, tab) && matchesQuery(item, state.query));
            expect(shown.map((item) => item.num).sort((a, b) => a - b)).toEqual(
                [...state.item_ids].sort((a: number, b: number) => a - b),
            );

            if (state.state !== "empty") {
                const counts = tabCounts(items);
                // Fixture counts are for the full account; only Needs you and All open are fully present.
                expect(counts["needs-you"]).toBe(state.tab_counts["needs-you"]);
                expect(counts["all-open"]).toBe(state.tab_counts["all-open"]);
            } else {
                expect(tabCounts(items)).toEqual(state.tab_counts);
            }

            const byNum = new Map(shown.map((item) => [item.num, item]));
            for (const expected of state.expect.rows) {
                const item = byNum.get(expected.id)!;
                const row = toRow(item, NOW);
                const { button_filled, button, ...copy } = expected;
                const variant = !button_filled
                    ? "outline"
                    : item.kind === "approval" || item.kind === "notice"
                      ? "filled"
                      : "recommended";
                expect({
                    id: row.num,
                    title: row.title,
                    latest_message: row.latestMessage,
                    time: row.time,
                    meta: [String(row.num), ...row.meta],
                    mission: row.mission ?? null,
                    button: row.button,
                }).toEqual({ ...copy, button: button === null ? null : { label: button, variant } });
            }
        });
    }
});

describe("new For you rules", () => {
    it("labels the age since filing", () => {
        const now = Date.parse("2026-12-03T09:41:00Z");
        expect(ageLabel(now - 4 * 60_000, now)).toBe("4 min");
        expect(ageLabel(now - 61 * 60_000, now)).toBe("1 h");
        expect(ageLabel(now - 49 * 3_600_000, now)).toBe("2 d");
        expect(ageLabel(null, now)).toBe("queued");
    });

    it("draws no recommendation as an outline on the first option", () => {
        const base = fromFixture(ITEMS.items.find((i) => i.id === 106)!);
        expect(rowButton(base)).toEqual({ label: "Keep it here", variant: "recommended" });
        expect(rowButton({ ...base, recommendedIndex: null })).toEqual({ label: "Keep it here", variant: "outline" });
        expect(rowButton({ ...base, recommendedIndex: undefined })).toEqual({
            label: "Keep it here",
            variant: "outline",
        });
        expect(rowButton({ ...base, recommendedIndex: 1 })).toEqual({ label: "Split it out", variant: "recommended" });
    });

    it("maps a live tracker item: consent is an approval, notices close as Seen, spare tasks queue", () => {
        const item = {
            id: "it_1",
            num: 7,
            kind: "question",
            state: "open",
            resolution: null,
            awaiting: "user",
            rank: 0,
            title: "Start a session on box-a",
            body: "First line\nsecond",
            labels: ["consent"],
            links: [],
            supersedes: null,
            origin_convo_id: "c1",
            origin_device_id: 3,
            created_by: "agent",
            created_at: 1,
            updated_at: 1,
            closed_at: null,
            mission_id: "m",
            mission_num: 21,
            comment_count: 2,
            last_comment_at: null,
            attachments: [],
            has_image: false,
            actions: ["Approve", "Decline"],
        } as unknown as TrackerItem;
        const mapped = fromTrackerItem(item, { box: (id) => (id === 3 ? "box-a" : undefined), mission: () => "Demo" });
        expect(mapped).toMatchObject({
            kind: "approval",
            box: "box-a",
            needsYou: true,
            mission: { num: 21, name: "Demo" },
        });
        expect(toRow(mapped, 1).latestMessage).toBe("First line");
        expect(toRow(mapped, 1).button).toEqual({ label: "Approve", variant: "filled" });

        const seen = fromTrackerItem({
            ...item,
            kind: "notice",
            labels: [],
            state: "closed",
            awaiting: null,
            resolution: "done",
            chosen_action: "Seen",
        });
        expect(seen.resolution).toBe("Seen");
        const spare = fromTrackerItem({ ...item, kind: "task", labels: ["spare-allowance"] } as TrackerItem);
        expect(spare.spare).toBe(true);
        expect(toRow(spare, 1).time).toBe("queued");
        const started = fromTrackerItem({
            ...item,
            kind: "task",
            labels: ["spare-allowance", "dispatched"],
        } as TrackerItem);
        expect(started.spare).toBe(false);
    });
});

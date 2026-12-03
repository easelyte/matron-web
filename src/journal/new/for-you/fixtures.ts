/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Reads the design repository's For you fixtures (fixtures/for-you/*.json, copied under
 * test/fixtures/design/ at the design commit in design.lock) into the screen's input, so tests and
 * the screenshot harness render each state from the same data the frames were drawn from.
 */

import type { ForYouItem, ForYouTab } from "./model";

export interface FixtureItem {
    id: number;
    kind: ForYouItem["kind"];
    status: "needs-you" | "read" | "done" | "spare";
    title: string;
    body: string;
    latest_message: string;
    mission_id: string | null;
    box: string;
    created_at: string | null;
    comment_count: number;
    options: string[] | null;
    recommended_index: number | null;
    resolution?: string;
}

export interface FixtureItems {
    clock: { now: string };
    missions: Array<{ id: string; number: number; name: string }>;
    items: FixtureItem[];
}

export interface FixtureState {
    state: string;
    tab: ForYouTab;
    query: string;
    selected_id: number | null;
    item_ids: number[];
    tab_counts: Record<ForYouTab, number>;
    overrides?: Array<{ item_id: number; recommended_index: number | null }>;
    menu?: { row_id: number; items: string[] };
}

export interface FixtureScreen {
    items: ForYouItem[];
    now: number;
    tab: ForYouTab;
    query: string;
    selectedNum: number | null;
    /** The fixture's tab counts: the account has more Done and Spare items than the fixture lists. */
    counts: Record<ForYouTab, number>;
}

export function fixtureScreen(source: FixtureItems, state: FixtureState): FixtureScreen {
    const missions = new Map(source.missions.map((mission) => [mission.id, mission]));
    const overrides = new Map((state.overrides ?? []).map((o) => [o.item_id, o.recommended_index]));
    const raw = state.state === "empty" ? [] : source.items;
    const items = raw.map((item): ForYouItem => {
        const mission = item.mission_id ? missions.get(item.mission_id) : undefined;
        return {
            num: item.id,
            kind: item.kind,
            title: item.title,
            body: item.body,
            latestMessage: item.latest_message,
            createdAt: item.created_at ? Date.parse(item.created_at) : null,
            commentCount: item.comment_count,
            box: item.box,
            mission: mission ? { num: mission.number, name: mission.name } : undefined,
            open: item.status !== "done",
            needsYou: item.status === "needs-you" || item.status === "read",
            resolution: item.resolution,
            spare: item.status === "spare",
            options: item.options ?? undefined,
            recommendedIndex: overrides.has(item.id) ? overrides.get(item.id)! : item.recommended_index,
        };
    });
    return {
        items,
        now: Date.parse(source.clock.now),
        tab: state.tab,
        query: state.query,
        selectedNum: state.selected_id,
        counts: state.tab_counts,
    };
}

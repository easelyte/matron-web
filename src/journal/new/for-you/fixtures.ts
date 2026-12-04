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

import type { TrackerAttachment, TrackerComment, TrackerItem } from "../../types";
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
            consentAnswers: item.kind === "approval" ? ["Approve", "Decline"] : undefined,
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

/* ---------- The opened item, as the tracker carries it ---------- */

export interface FixtureThreadEntry {
    author: string;
    age_seconds: number;
    text: string;
    attachments?: Array<{ name: string; type: string; size: string }>;
}

const MIME: Record<string, string> = { image: "image/png", csv: "text/csv", pdf: "application/pdf" };

function sizeBytes(size: string): number {
    const match = /^([\d.]+)\s*(KB|MB|B)$/i.exec(size.trim());
    if (!match) return 0;
    const unit = match[2].toUpperCase();
    return Math.round(Number(match[1]) * (unit === "MB" ? 1_048_576 : unit === "KB" ? 1024 : 1));
}

/**
 * One fixture item as a tracker item and its comments, for rendering the item detail from the
 * design data. The thread's first entry is the opening message (the item body); the rest become
 * comments. Attachment blobs are not part of the fixtures, so their refs point nowhere.
 */
export function fixtureTrackerItem(
    source: FixtureItems,
    num: number,
): { item: TrackerItem; comments: TrackerComment[] } | null {
    const raw = source.items.find((entry) => entry.id === num) as
        (FixtureItem & { thread?: FixtureThreadEntry[] }) | undefined;
    if (!raw) return null;
    const now = Date.parse(source.clock.now);
    const created = raw.created_at ? Date.parse(raw.created_at) : now;
    const mission = raw.mission_id ? source.missions.find((m) => m.id === raw.mission_id) : undefined;
    const attachmentsOf = (entry?: FixtureThreadEntry): TrackerAttachment[] =>
        (entry?.attachments ?? []).map((file, index) => ({
            blob_ref: `fixture-${num}-${index}-${file.name}`,
            mime: MIME[file.type] ?? "application/octet-stream",
            name: file.name,
            size: sizeBytes(file.size),
        }));
    const thread = raw.thread ?? [];
    const comments: TrackerComment[] = thread.slice(1).map((entry, index) => ({
        id: `fixture-${num}-c${index}`,
        item_id: `fixture-${num}`,
        author: entry.author === "You" ? "user" : "agent",
        device_id: 0,
        kind: "comment",
        body: entry.text,
        attachments: attachmentsOf(entry),
        created_at: now - entry.age_seconds * 1000,
        device_name: entry.author === "You" ? null : raw.box,
    }));
    const done = raw.status === "done";
    const item = {
        id: `fixture-${num}`,
        num,
        kind: raw.kind === "approval" ? "question" : raw.kind,
        state: done ? "closed" : "open",
        resolution: done ? "done" : null,
        awaiting: raw.status === "needs-you" || raw.status === "read" ? "user" : null,
        rank: 0,
        title: raw.title,
        body: thread[0]?.text ?? raw.body,
        labels: raw.kind === "approval" ? ["consent"] : raw.status === "spare" ? ["spare-allowance"] : [],
        links: [],
        supersedes: null,
        origin_convo_id: `fixture-convo-${num}`,
        origin_convo_title: null,
        created_by: "agent",
        created_at: created,
        updated_at: created,
        closed_at: done ? created : null,
        mission_id: mission?.id ?? null,
        mission_num: mission?.number ?? null,
        comment_count: raw.comment_count,
        last_comment_at: comments.length ? comments[comments.length - 1].created_at : null,
        attachments: attachmentsOf(thread[0]),
        has_image: false,
        actions: raw.kind === "approval" ? ["Approve", "Decline"] : (raw.options ?? undefined),
    } as TrackerItem;
    return { item, comments };
}

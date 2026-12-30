/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Made-up shares for "Shared with you" on Projects (the design harness's `&shared=1` and the
 * tests): four people, five of their projects, Editor and Viewer shares, two their owners
 * closed, and one in no project, with a few items to open. `legacy` strips what an older journal does not send.
 */

import type {
    MissionDetail,
    MissionItemRef,
    SharedAccess,
    SharedMission,
    SharedOwnerProject,
    TrackerComment,
    TrackerItem,
} from "../../types";
import type { SharedItemRecord } from "./shared-item";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const people = {
    priya: { user_id: 21, name: "Priya" },
    sam: { user_id: 22, name: "Sam" },
    carol: { user_id: 23, name: "Carol" },
    dana: { user_id: 0, name: "dana@example.com", address: "dana@example.com" },
};

type Person = keyof typeof people;

const projects: Record<string, SharedOwnerProject> = {
    mobile: {
        id: "pj_sm1",
        num: 12,
        title: "Mobile app",
        media: { blob_id: "fixture-docs-tile", content_type: "image/svg+xml", name: "onboarding.svg" },
    },
    messaging: {
        id: "pj_sm2",
        num: 4,
        title: "Messaging",
        media: null,
    },
    pricing: {
        id: "pj_sm3",
        num: 9,
        title: "Pricing",
        media: { blob_id: "fixture-docs-palette", content_type: "image/svg+xml", name: "plans.svg" },
    },
    infra: {
        id: "pj_sm4",
        num: 33,
        title: "Infra",
        media: null,
    },
};

function share(
    now: number,
    id: string,
    num: number,
    title: string,
    owner: Person,
    project: keyof typeof projects | null,
    access: SharedAccess,
    { forYou = 0, hoursAgo = 2, closed = false, status = null as string | null } = {},
): SharedMission {
    const at = now - hoursAgo * HOUR;
    return {
        id,
        num,
        state: closed ? "closed" : "open",
        title,
        body: "",
        close_summary: closed ? "Agreed and written down." : null,
        closed_by: closed ? "user" : null,
        closed_over_open_items: 0,
        origin_convo_id: "",
        origin_device_id: 0,
        created_by: "agent",
        created_at: at - 10 * DAY,
        updated_at: at,
        last_milestone_at: at,
        closed_at: closed ? at : null,
        open_items: 2,
        needs_you: 0,
        conversations: 0,
        milestones: 3,
        last_milestone: null,
        project_id: null,
        project_num: null,
        last_activity_at: at,
        status,
        status_by: status ? "agent" : null,
        status_updated_at: status ? at : null,
        owner: people[owner],
        shared_via: "grant",
        grant: { id: `gr_${id.slice(3)}`, level: access },
        access,
        for_you: forYou,
        owner_project: project ? projects[project] : null,
    };
}

/** The shares, newest activity first. */
export function sharedFixture(now: number): SharedMission[] {
    return [
        share(now, "ms_s01", 41, "Onboarding redesign", "priya", "mobile", "contribute", {
            forYou: 3,
            hoursAgo: 1,
            status: "Three screens are redrawn; the welcome copy needs a pick.",
        }),
        share(now, "ms_s02", 42, "Push opt-in", "priya", "mobile", "read", { hoursAgo: 5 }),
        share(now, "ms_s03", 7, "Launch messaging", "sam", "messaging", "contribute", {
            forYou: 2,
            hoursAgo: 3,
            status: "Draft two is out for review.",
        }),
        share(now, "ms_s04", 8, "Press kit", "sam", "messaging", "read", { hoursAgo: 30 }),
        share(now, "ms_s05", 15, "Plan names", "sam", "pricing", "contribute", { forYou: 1, hoursAgo: 8 }),
        share(now, "ms_s06", 60, "Staging database move", "carol", "infra", "contribute", {
            hoursAgo: 4,
            status: "The copy finished overnight. Cut-over is booked for Thursday.",
        }),
        share(now, "ms_s07", 61, "Backup restore drill", "carol", "infra", "read", {
            hoursAgo: 26,
            status: "A full restore took 14 minutes. The runbook is updated.",
        }),
        share(now, "ms_s08", 58, "Log retention policy", "carol", "infra", "read", { hoursAgo: 96, closed: true }),
        share(now, "ms_s09", 3, "Brand colours", "dana", null, "read", { hoursAgo: 50 }),
        share(now, "ms_s10", 14, "Old plan tiers", "sam", "pricing", "contribute", { hoursAgo: 200, closed: true }),
    ];
}

/** As an older journal sends them: no owner project, access or count for you. */
export function legacySharedFixture(now: number): SharedMission[] {
    return sharedFixture(now).map(({ owner_project: _p, access: _a, for_you: _f, ...rest }) => rest);
}

/** A shared mission's detail, as `GET /missions/:id` returns it for the grantee. */
export function sharedDetailFixture(mission: SharedMission, now: number): MissionDetail {
    return {
        mission,
        milestones: [
            {
                id: `ml_${mission.id.slice(3)}`,
                mission_id: mission.id,
                num: 1,
                kind: "progress",
                title: "First pass reviewed",
                body: "",
                created_by: "agent",
                created_at: now - 6 * HOUR,
            } as MissionDetail["milestones"][number],
        ],
        items: sharedItemsFixture(now)
            .filter(({ item }) => item.mission_id === mission.id)
            .map(({ item }): MissionItemRef => ({
                id: item.id,
                num: item.num,
                kind: item.kind,
                state: item.state,
                awaiting: item.awaiting,
                title: item.title,
                origin_convo_id: "",
                updated_at: item.updated_at,
            })),
        conversations: [],
    };
}

const image = (ref: string, name: string) => ({
    blob_ref: ref,
    name,
    mime: "image/png",
    size: 184_320,
    width: 1200,
    height: 750,
});

/**
 * The items on two shared missions, as the journal sends them to the person they are shared with:
 * Priya's (which the user can write on) and Dana's, from another journal.
 */
export function sharedItemsFixture(now: number): SharedItemRecord[] {
    const at = (hours: number): number => now - hours * HOUR;
    const item = (mission: string, num: number, title: string, more: Partial<TrackerItem>): TrackerItem => ({
        id: `it_s${num}`,
        num,
        kind: "task",
        state: "open",
        resolution: null,
        awaiting: "agent",
        rank: 0,
        title,
        body: "",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: "",
        origin_convo_title: null,
        origin_device_id: 0,
        created_by: "agent",
        created_at: at(30),
        updated_at: at(2),
        closed_at: null,
        mission_id: mission,
        mission_num: mission === "ms_s01" ? 41 : 3,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
        actions: [],
        ...more,
    });
    const comment = (id: string, itemId: string, hours: number, more: Partial<TrackerComment>): TrackerComment => ({
        id,
        item_id: itemId,
        author: "agent",
        device_id: 0,
        kind: "comment",
        body: "",
        attachments: [],
        created_at: at(hours),
        actions: [],
        ...more,
    });
    return [
        {
            item: item("ms_s01", 44, "Redraw the welcome screen", {
                body: "Three steps instead of five. The picture stays on top; the words go under it. See #45 for the text.",
                attachments: [image("shared-welcome", "welcome-v2.png")],
                has_image: true,
            }),
            comments: [
                comment("ic_s1", "it_s44", 20, {
                    body: "The second version is ready. The walkthrough is in the video.",
                    attachments: [
                        { blob_ref: "shared-video", name: "walkthrough.mp4", mime: "video/mp4", size: 8_400_000 },
                        { blob_ref: "shared-notes", name: "notes.md", mime: "text/markdown", size: 2_100 },
                    ],
                }),
                comment("ic_s2", "it_s44", 6, { author: "user", body: "Good. Make the button a little larger." }),
                comment("ic_s3", "it_s44", 3, {
                    body: "The larger button reads well on a small phone too.",
                    contributor: { name: "alice", via: "user" },
                    attribution: "alice",
                }),
            ],
        },
        {
            item: item("ms_s01", 45, "Which welcome text do we use?", {
                kind: "question",
                awaiting: "user",
                body: "Short: “Welcome back”. Long: “Welcome back, here is what changed”.",
            }),
            comments: [],
        },
        {
            item: item("ms_s09", 5, "Pick the accent colour", {
                kind: "decision",
                awaiting: "user",
                body: "Teal reads well on both backgrounds.",
                attachments: [image("shared-colours", "colours.png")],
                has_image: true,
            }),
            comments: [comment("ic_s4", "it_s5", 9, { author: "user", body: "Teal it is, unless print disagrees." })],
        },
    ];
}

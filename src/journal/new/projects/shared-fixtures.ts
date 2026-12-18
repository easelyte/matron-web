/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Made-up shares for "Shared with you" on Projects (the design harness's `&shared=1` and the
 * tests): four people, five of their projects, Editor and Viewer shares, two their owners
 * closed, and one in no project. `legacy` strips what an older journal does not send.
 */

import type { MissionDetail, SharedAccess, SharedMission, SharedOwnerProject } from "../../types";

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
        sentence: "Onboarding is being redesigned, and push opt-in is up.",
        media: { blob_id: "fixture-docs-tile", content_type: "image/svg+xml", name: "onboarding.svg" },
    },
    messaging: {
        id: "pj_sm2",
        num: 4,
        title: "Messaging",
        sentence: "The launch messaging is drafted and out for review.",
        media: null,
    },
    pricing: {
        id: "pj_sm3",
        num: 9,
        title: "Pricing",
        sentence: "Plan names and the pricing page are being settled.",
        media: { blob_id: "fixture-docs-palette", content_type: "image/svg+xml", name: "plans.svg" },
    },
    infra: {
        id: "pj_sm4",
        num: 33,
        title: "Infra",
        sentence: "Staging moves to the new database on Thursday.",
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
        items: [],
        conversations: [],
    };
}

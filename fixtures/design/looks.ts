/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * `&looks=1`: the user's own touches on the made-up data. Projects get an emoji and a colour, one of
 * each kind there is; chats get names and icons. `&looks=error` has the journal refuse every save,
 * `&looks=coordinator` gives the Coordinator an emoji too, `&looks=plain` leaves the data bare on a journal that offers both.
 */

import type { MatronJournalClient } from "../../src/journal/client";
import { withLabels } from "../../src/journal/labels";
import type {
    ChatLabel,
    ClientState,
    Project,
    ProjectLook,
    SharedOwnerProject,
    TimelineProjectRef,
} from "../../src/journal/types";
import type { TimelineFixture } from "../../src/journal/new/projects/fixtures";

const features = { chat_labels_v1: true, project_emoji_v1: true };

/** By project id. The rest keep the generic icon: one on a colour, one on none. */
const PROJECT_LOOKS: Record<string, ProjectLook> = {
    pj_reliability: { emoji: "🔋", colour: "green" },
    pj_refresh: { emoji: "🎨", colour: "purple" },
    pj_release: { emoji: "🚀", colour: "orange" },
    pj_docs: { emoji: "📚", colour: "blue" },
    pj_search: { emoji: "🔎", colour: "yellow" },
    pj_offline: { emoji: "", colour: "teal" },
    pj_backup: { emoji: "💾", colour: "red" },
    pj_garden: { emoji: "🌷", colour: "pink" },
    pj_plain: { emoji: "🧭", colour: null },
    // Shared by someone else.
    pj_sm1: { emoji: "🧪", colour: "teal" },
    pj_sm2: { emoji: "", colour: "pink" },
};

export function dressProject(project: Project | TimelineProjectRef | SharedOwnerProject | null | undefined): void {
    if (project && PROJECT_LOOKS[project.id]) Object.assign(project, PROJECT_LOOKS[project.id]);
}

/** Gives every project in the state, and every reference to one in the timeline, its look. */
export function dressProjects(state: ClientState, timeline: TimelineFixture, mode: string, wide: boolean): void {
    state.features = { ...state.features, ...features };
    if (mode === "plain") return;
    if (wide && state.projects) {
        const [first] = state.projects;
        for (const [id, num, title] of [
            ["pj_backup", 46, "Nightly backups"],
            ["pj_garden", 47, "Garden planner"],
            ["pj_plain", 48, "Trip notes"],
        ] as const)
            state.projects = [...state.projects, { ...first, id, num, title, needs_you: 0 }];
    }
    state.projects?.forEach(dressProject);
    dressProject(state.trackerProject?.project);
    for (const { stories, also } of Object.values(timeline.pages)) {
        for (const { project, projects } of stories) [project, ...projects].forEach(dressProject);
        also.forEach(dressProject);
    }
}

const CHAT_LOOKS: [string, ChatLabel][] = [
    ["c-desk", { label: "Desk", emoji: "☕" }],
    ["c-ops", { label: "Ops", emoji: "🛠️" }],
    ["c-notes", { label: "Notes", emoji: "📝" }],
    ["c-mail", { label: "Mail", emoji: "✉️" }],
    ["c-home", { label: "Home", emoji: "🏠" }],
    ["c-web", { label: "Chat list rewrite", emoji: "🧵" }],
    ["c-api", { label: "", emoji: "🚦" }],
    ["c-docs", { label: "Docs search", emoji: "" }],
    ["c-d1", { label: "Build cache, the slow one", emoji: "🧊" }],
    ["r-1", { label: "", emoji: "🤝" }],
];

/** Names and icons on the demo's chats; saves land in memory through the client's own path. */
export function nameChats(client: MatronJournalClient, state: ClientState, mode: string): void {
    state.features = { ...state.features, ...features };
    state.chatLabels = new Map(mode === "plain" ? [] : CHAT_LOOKS);
    if (mode === "coordinator") (state.chatLabels as Map<string, ChatLabel>).set("c-coord", { label: "", emoji: "🦉" });
    state.conversations = withLabels(state.conversations, state.chatLabels);
    // A pin has its chat's name and icon.
    state.journalPins = state.journalPins?.map((pin) => ({ ...pin, ...state.chatLabels?.get(pin.convo_id) })) ?? null;
    const stub = client as unknown as { api?: object };
    stub.api = {
        ...stub.api,
        putLabel: async () => {
            if (mode === "error") throw new Error("Couldn't reach the journal. Check your connection.");
        },
    };
}

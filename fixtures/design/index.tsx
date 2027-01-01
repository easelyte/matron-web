/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Design-harness entry — NOT shipped. Renders the real MatronApp from the design repo's
 * fixtures (fetched at the commit pinned in design.lock and served under /design/ by
 * scripts/design/serve.mjs), so the Playwright driver can shoot each state the design frames
 * show, named like the frames.
 *
 *   ?screen=for-you&state=list&theme=dark&platform=web   one screen state
 *   ?gallery=1&theme=light                                 one entry per shared component
 *   ?screen=mission&theme=dark&look.mission=new           the mission page, from its own made-up
 *   &health=on|risk|off &due=2026-06-12                  optional health and due marks
 *   #screen=project                                       the project summary
 *   &pview=history|missions|files                          a project drill-down
 *   &pempty=next,needs,history,missions,files &pneeds=many    empty sections or extra waits
 *   &pload=summary|history|files|decisions|sharing           loading reads
 *   &perror=summary|history|files|decisions &pcompat=1        errors, including the missing summary endpoint
 *   &pdecisionpage=1 &pmilestone=1 &pcoordinator=1             decision paging, status fallback, chat destination
 *   ?screen=projects&look.projects=new                     Projects: the weekly timeline, likewise
 *   &shared=1|legacy|error                                 Shared with you: made-up shares (legacy: as an older
 *                                                          journal sends them; error: the list fails)
 *   &shareditem=slow|error|gone                            how an item on a shared mission reads
 *   &sharedfile=slow|error|gone                            how its files read
 *   &look=current|new                                      which look the gallery shows; screens
 *                                                          follow the app's own ?look.for-you= switch
 *   ?gallery=1&look=new&overlay=<entry>/<state>            one overlay state (sheet, menu, toast) alone
 *   &view=list                                             For you with no item open, at any width
 *   &detail-spawn=waiting|auto-approved|started|declined|expired|failed    open a spawn approval
 *   &detail-question-body=long|permalink                   long question in For you or through its item URL
 *   &view=chats                                            the Chats list: no tracker view, no chat open
 *   &pins=N                                                N journal pins on the fixture's conversations
 *   ?screen=chats&pins=0                                    Chats demo without rail pins
 *   &railProjectBadge=1                                     a needs-you item on an open mission
 *   &chatsUnread=N                                         N people chats with something new (the Chats badge)
 *   &forYou=N                                              N items awaiting the user (the For you badge)
 *   ?screen=chats&coordinator=1                            the open chat is the Coordinator
 *   ?screen=chats&coordinatorQuiet=answers                a room-triggered answer in Coordinator Quiet
 *   ?screen=chats&coordinatorSpawns=1|waiting               the Coordinator with two auto-approved spawns (+ one waiting)
 *   &box-picture=1                                         give a fixture box a picture
 *   &quietreq=menu|list-loading|list|list-large|list-empty|list-error|answers-loading|answers|answers-tables|answers-empty|answers-error
 *       Coordinator requests data and deterministic read states, opened by the design driver
 *   &coordinator-picture=1                                 give the Coordinator a fixture picture
 *   &stream=1                                             live chat fixture (starts on fixture-stream event)
 *   &stay=1 or &stay=thinking                              long chat with a working composer; fixture-reply adds a reply
 *   &copySpot=text[&copySpotSender=1]                       latest reply to measure, optionally with a sender row
 *   &secret-sheet=card|opening|masked|multiline|no-metadata|sending|sent|open-retry|send-retry|too-large|answered|expired|old-box|redirect|http-error
 *   &secret-label=... overrides the mock request title
 *   &secret-gate=closed|task|human|shared|no-origin|wrong-label|wrong-title|body-only|http|no-host|untrusted|short|no-token|credentials|first-link
 *   &secret-send=send-retry|answered|expired
 *       Secret sheet on For you with &state=detail-question&look.for-you=new&look.shell=new
 *   &voiceReview=1|0                                      enable/disable the new chat recorder's review step
 *
 * The clock comes from the fixture (the driver freezes Date at fixture.clock.now before load).
 * The page sets data-ready="1" on <html> once it has rendered, for the driver to wait on.
 */

import { approvalSetupFixture } from "../approval-setup";
import { harmonyChat, harmonyWork } from "./harmony";
import { peopleChatCards, peopleChatFixture } from "./people-chat";
import { peopleSessionFixture } from "./people-chat-session";
import { projectArtwork } from "./project-art";
import { queuedItem } from "./queued-item";
import { queuedReplyStates } from "./queued-item-data";
import { isBoxDevice } from "../../src/journal/devices";
import { notificationsFor } from "../../src/journal/notifications";
import { setTheme } from "../../src/journal/theme";
import { installFieldZoomGuard } from "../../src/journal/ios-field-zoom";
import React from "react";
import { homeDocs, homeDocsChat, launchPlan, proposalEditMarkdown, proposalTitle } from "./docs";
import { docsPageState } from "./docs-page";
import { installDocsShare } from "./docs-share";
import { googleVersion, installGoogleShare } from "./google-share-install";
import { DocsSourceContext } from "../../src/journal/new/docs/context";
import { createRoot } from "react-dom/client";
import "@fontsource/fira-code/latin-400.css";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";

import { MatronJournalClient } from "../../src/journal/client";
import type { Contact } from "../../src/journal/contacts";
import {
    CHATS_DEMO_AGENTS,
    CHATS_DEMO_CONVERSATIONS,
    CHATS_DEMO_COORDINATOR,
    CHATS_DEMO_NOW,
    CHATS_DEMO_PINS,
    CHATS_DEMO_SELECTED,
    chatsDemoEvents,
    chatsDemoLongList,
    coordinatorIdentityEvents,
    coordinatorQuietEvents,
    coordinatorSpawnEvents,
    ITEM_REF_TITLES,
    itemRefsEvent,
    chatsDemoCodexLines,
    chatsDemoHeaderData,
    chatsDemoItems,
    chatsDemoTasks,
    chatsDemoTaskRows,
    chatsRowStudy,
    chatsRowStudyItems,
    ROW_STUDY_AGENTS,
    ROW_STUDY_NEW,
    ROW_STUDY_SELECTED,
} from "./chats-demo";
import { mockIntegrations } from "./integrations";
import { dressProject, dressProjects, nameChats } from "./looks";
import { coordinatorRequestsFixture } from "./coordinator-requests";
import {
    COMMENT_REFS,
    INLINE_PILLS,
    LINK_WRAP,
    ORDERED_LISTS,
    overflowMarkdown,
    PHONE_TABLES,
    RICH_TEXT,
    TASK_LIST,
} from "./rich-text";
import { boxNotesDemo, demoFile, memoriesDemo, newSessionDemo, searchDemo } from "./screens-demo";
import {
    opsDevices,
    opsUsageHistory,
    opsUsageTokens,
    opsOverviewHistory,
    opsGapHistory,
    type OpsFixtureMode,
} from "../ops";
import { JournalApiError, parseBoxStatus } from "../../src/journal/api";
import { parseSessionOptions } from "../../src/journal/new-session-options";
import { MatronApp } from "../../src/journal/components";
import { VoiceReviewContext, VOICE_REVIEW_DEFAULT } from "../../src/journal/voice-recorder";
import { composerPartsState } from "../../src/journal/new/chats/parts-fixtures-composer";
import { chatMediaBlob, chatMediaEvents } from "./chat-media";
import { mediaPartsEvents } from "../../src/journal/new/chats/parts-fixtures-media";
import {
    timelinePartsContext,
    timelinePartsEvents,
    timelinePartsToolStream,
} from "../../src/journal/new/chats/parts-fixtures-timeline";
import { preloadShellChunks } from "../../src/journal/deferred-ui";
import { getLook, setLook } from "../../src/journal/look";
import { ApprovalKeySetupBanner, approvalSetupStorageKey } from "../../src/journal/new/for-you/ApprovalKeySetupBanner";
import { ForYouScreen } from "../../src/journal/new/for-you/ForYouScreen";
import {
    fixtureScreen,
    fixtureTrackerItem,
    type FixtureItems,
    type FixtureState,
} from "../../src/journal/new/for-you/fixtures";
import {
    briefMissionFixture,
    closedDecisionFixture,
    waitingItemFixture,
    missionFixture,
} from "../../src/journal/new/mission/fixtures";
import { projectFixture, projectSummaryFixture } from "../../src/journal/new/project/fixtures";
import { timelineFixture } from "../../src/journal/new/projects/fixtures";
import {
    legacySharedFixture,
    sharedDetailFixture,
    sharedFixture,
    sharedItemsFixture,
} from "../../src/journal/new/projects/shared-fixtures";
import { GALLERY, GalleryStateView } from "../../src/journal/new/primitives/gallery";
import { ItemRow } from "../../src/journal/tracker/ItemRow";
import { ItemsInbox } from "../../src/journal/tracker/ItemsInbox";
import { NeedsYouBadge, TrackerGlyph } from "../../src/journal/tracker/glyphs";
import type {
    ClientState,
    DisplayMode,
    Conversation,
    Grant,
    JournalEvent,
    Session,
    SessionShare,
    TrackerComment,
    TrackerResolution,
    TrackerItem,
} from "../../src/journal/types";
import "../../src/design/matron-tokens.css";
// The app's own style sheets, in the order src/journal/index.tsx loads them.
import "../../src/journal/shell.pcss";
import "../../src/journal/controls.pcss";
import "../../src/journal/journal.pcss";
import "../../src/journal/tracker.pcss";
import "../../src/journal/subagents.pcss";
import "../../src/journal/mobile.pcss";
import "../../src/journal/coordinator.pcss";
import "./gallery.css";

// As the app does at startup (src/journal/index.tsx).
installFieldZoomGuard(document, {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: false,
});

// ---- design fixture shapes (fixtures/schema in the design repo) ----

interface DesignItem {
    id: number;
    kind: "question" | "task" | "decision" | "notice" | "approval";
    status: "needs-you" | "done" | "spare" | "read";
    title: string;
    body: string;
    latest_message: string;
    mission_id: string | null;
    box: string;
    agent: string;
    created_at: string;
    comment_count: number;
    options: string[] | null;
    recommended_index: number | null;
    attachments?: TrackerItem["attachments"];
    has_image?: boolean;
    /** An approval's ask: a session to start (the spawn request the app shows as a card). */
    approval?: { action: string; box: string; folder: string; agent: string; asker: string; content: string };
}
interface DesignItems {
    clock: { now: string };
    missions: { id: string; number: number; name: string }[];
    items: DesignItem[];
}
interface DesignState {
    state: string;
    clock: { now: string };
    tab: "needs-you" | "all-open" | "done" | "spare";
    query: string;
    selected_id: number | null;
    item_ids: number[];
    overrides?: FixtureState["overrides"];
}

/**
 * A stand-in for a fixture's image attachment: axes and one rising line, no text. A blob URL, as
 * the app only draws images from its own media cache's object URLs.
 */
const FIXTURE_IMAGE = URL.createObjectURL(
    new Blob(
        [
            '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">' +
                '<rect width="320" height="200" fill="#ffffff"/>' +
                '<path d="M30 20V170H300" fill="none" stroke="#b8b8b8" stroke-width="2"/>' +
                '<path d="M30 160L90 140L150 110L210 80L270 50L300 40" fill="none" stroke="#0a606d" stroke-width="3"/>' +
                '<path d="M30 168H300" fill="none" stroke="#c62828" stroke-width="2"/>' +
                "</svg>",
        ],
        { type: "image/svg+xml" },
    ),
);

/** The stand-in for a tall inline image (item-reply-bar check): 600 wide, 1400 high. */
const TALL_IMAGE_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1400" viewBox="0 0 600 1400">' +
    '<rect width="600" height="1400" fill="#e8eef0"/><path d="M0 0L600 1400M600 0L0 1400" stroke="#0a606d" stroke-width="6"/></svg>';

const params = new URLSearchParams(window.location.search);
// The fixtures render Standard (today's look) unless a check asks for `mode=quiet` or `mode=developer`;
// `eventWork` and `helperCard` + `subagents` are the older Developer-view fixtures.
const fixtureMode = ((): "quiet" | "standard" | "developer" => {
    const mode = params.get("mode");
    if (mode === "quiet" || mode === "standard" || mode === "developer") return mode;
    return params.has("eventWork") || (params.has("helperCard") && params.has("subagents")) ? "developer" : "standard";
})();
const projectHash = new URLSearchParams(window.location.hash.slice(1));
if (projectHash.get("screen") === "project") {
    for (const [key, value] of projectHash) params.set(key, value);
    for (const look of ["shell", "projects", "mission"] as const) {
        if (!params.has(`look.${look}`)) setLook(look, "new");
    }
}
if (params.has("integrations")) {
    if (!params.has("screen")) params.set("screen", "chats");
    if (!params.has("chat")) params.set("list", "1");
    for (const screen of ["shell", "settings"] as const) {
        if (!params.has(`look.${screen}`)) setLook(screen, "new");
    }
}
const approvalSetupMode = params.get("approval-setup");
const theme = params.get("theme") === "dark" ? "dark" : "light";
const requestedLook = params.get("look") ?? (params.has("gallery") && approvalSetupMode ? "new" : "current");
const look = requestedLook === "new" ? "new" : "current";
const platform = params.get("platform") ?? "web";
/** `&looks=1`: chats and projects with the user's own names, icons and colours (looks.ts). */
const looks = params.get("looks");
setTheme(theme);
// Not data-look: the app scopes new-look styles under [data-look="new"] on each screen's own root.
document.documentElement.setAttribute("data-harness-look", look);
document.documentElement.setAttribute("data-platform", platform);

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "fixture",
    deviceId: 1,
    userId: 2,
    username: "operator@example.com",
};

async function getJson<T>(path: string): Promise<T> {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`design fixture ${path}: ${res.status}`);
    return (await res.json()) as T;
}

/** Resolution the app shows on a closed row, by kind. */
const RESOLUTION = {
    question: "answered",
    approval: "answered",
    notice: "answered",
    decision: "decided",
    task: "done",
};

/** Maps one design item onto the app's tracker item. `order` keeps the fixture's row order: the
 *  app sorts open rows by updated_at, newest first. */
export function toTrackerItem(d: DesignItem, order: number, ctx: MapContext): TrackerItem {
    const created = Date.parse(d.created_at);
    const mission = d.mission_id ? ctx.missions.get(d.mission_id) : undefined;
    const open = d.status !== "done";
    const awaiting = d.status === "needs-you" || d.status === "read" ? "user" : d.status === "spare" ? "agent" : null;
    const labels: string[] = [];
    let actions: string[] | undefined;
    let kind: TrackerItem["kind"] = d.kind === "approval" ? "question" : d.kind;
    if (d.kind === "approval") {
        // The app carries approvals as consent questions answered from the row.
        labels.push("consent");
        actions = ["Approve", "Decline"];
        kind = "question";
    } else if (d.kind === "notice") {
        actions = ["Seen"];
    } else if (d.options) {
        actions = d.options;
    }
    if (d.status === "spare") labels.push("spare-allowance");
    return {
        id: `it_${d.id}`,
        num: d.id,
        kind,
        state: open ? "open" : "closed",
        resolution: open ? null : (RESOLUTION[d.kind] as TrackerItem["resolution"]),
        awaiting: awaiting as TrackerItem["awaiting"],
        rank: order,
        title: d.title,
        body: d.body,
        labels,
        // A session-start approval stands for a spawn request; its card is read from the stub below.
        links: d.approval ? [{ url: `matron://consent/spawn/${spawnRequestId(d.id)}` }] : [],
        supersedes: null,
        origin_convo_id: ctx.convoForAgent(d.agent),
        origin_device_id: ctx.deviceForBox(d.box),
        created_by: "agent",
        created_at: created,
        // Newest first in the app's sort = the fixture's order.
        updated_at: ctx.now - order * 1000,
        closed_at: open ? null : ctx.now - order * 1000,
        mission_id: mission ? `ms_${mission.number}` : null,
        mission_num: mission ? mission.number : null,
        comment_count: d.comment_count,
        last_comment_at: d.comment_count > 0 ? created : null,
        attachments: d.attachments ?? [],
        has_image: d.has_image ?? false,
        ...(actions ? { actions, chosen_action: null } : {}),
        recommended_action: d.recommended_index == null ? null : d.options?.[d.recommended_index],
        ...(d.kind === "approval" ? { consent: "spawn" } : {}),
    } as TrackerItem;
}

interface MapContext {
    now: number;
    missions: Map<string, { number: number; name: string }>;
    convoForAgent: (agent: string) => string;
    deviceForBox: (box: string) => number;
}

function makeContext(
    data: DesignItems,
    now: number,
): MapContext & { conversations: Conversation[]; agents: ClientState["agents"] } {
    const conversations: Conversation[] = [];
    const agents: ClientState["agents"] = [];
    const convoIds = new Map<string, string>();
    const deviceIds = new Map<string, number>();
    return {
        now,
        missions: new Map(data.missions.map((m) => [m.id, { number: m.number, name: m.name }])),
        conversations,
        agents,
        convoForAgent: (agent) => {
            let id = convoIds.get(agent);
            if (!id) {
                id = `c${convoIds.size + 1}`;
                convoIds.set(agent, id);
                conversations.push({
                    id,
                    title: agent,
                    session_state: "idle",
                    last_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    // Milliseconds: the sidebar groups conversations by day ("Today").
                    created_at: now - (convoIds.size + 1) * 60_000,
                    read_up_to_seq: 0,
                } as Conversation);
            }
            return id;
        },
        deviceForBox: (box) => {
            let id = deviceIds.get(box);
            if (!id) {
                id = deviceIds.size + 1;
                deviceIds.set(box, id);
                agents.push({ device_id: id, name: box, tag_char: null } as ClientState["agents"][number]);
            }
            return id;
        },
    };
}

function spawnRequestId(num: number): string {
    return `sr_fixture_${num}`;
}

const SPAWN_REASON = "The task follows the project rules.";

function designClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    if (new URLSearchParams(location.search).has("status-states")) Object.assign(window, { statusStateClient: client });
    return client;
}

/** The spawn request behind each fixture approval, as the journal's permission_request event. */
function stubSpawnRequests(client: MatronJournalClient, data: DesignItems, state: string | null): void {
    const automatic = state === "auto-approved";
    const outcome = automatic ? "started" : state;
    if (automatic) client.sendMessage = async () => true;
    const byId = new Map(data.items.filter((d) => d.approval).map((d) => [spawnRequestId(d.id), d]));
    client.spawnConsentRows = async (convoId: string, requestId: string) => {
        const d = byId.get(requestId);
        if (!d?.approval) return { request: null, outcome: null };
        const a = d.approval;
        return {
            request: {
                seq: 1,
                convo_id: convoId,
                ts: Date.parse(d.created_at),
                sender: "agent",
                type: "permission_request",
                payload: {
                    kind: "agent_spawn",
                    request_id: requestId,
                    topic: a.action,
                    task: a.content,
                    target_name: a.box,
                    workdir: `~/${a.folder}`,
                    agent: a.agent,
                    from_name: a.asker,
                },
            },
            outcome:
                outcome && outcome !== "waiting" ? { outcome, child_convo_id: automatic ? "child" : undefined } : null,
            coordinatorDecision: automatic
                ? { kind: "spawn", approved: true, reason: SPAWN_REASON, askId: requestId }
                : undefined,
        };
    };
}

const BOX_PICTURE = "fixture-box-picture";

function stubClient(client: MatronJournalClient): void {
    // Sharing uses only fixture contacts/grants. The default is an empty list in other checks.
    const projectSharing = params.has("project-sharing");
    const contacts: Contact[] = (projectSharing ? ["Sam", "Priya", "Maya"] : ["alice", "bob", "carol"]).map(
        (name, i) => ({
            id: "ct_" + name,
            address: i === 1 ? name + "@example.test" : name,
            peer_user: name,
            display_name: name,
            state: "active",
            accepted_at: 3 - i,
        }),
    );
    const fixtureGrant = (name: string, level: Grant["level"], state: Grant["state"]): Grant => ({
        id: "gr_" + name,
        contact_id: "ct_" + name,
        direction: "out",
        subject_kind: projectSharing ? "project" : "mission",
        level,
        state,
        grantee: { name, address: contacts.find((c) => c.peer_user === name)?.address },
    });
    let grants: Grant[] =
        params.get("share-fixture") === "shared"
            ? [
                  fixtureGrant("alice", "read", "active"),
                  fixtureGrant("bob", "contribute", "pending"),
                  { ...fixtureGrant("carol", "read", "active"), pending_level: "contribute", pending_state: "pending" },
              ]
            : params.get("share-fixture") === "remote"
              ? [fixtureGrant("bob", "contribute", "active")]
              : [];
    if (params.get("project-sharing") === "shared") {
        const grant = fixtureGrant("Sam", "read", "active");
        if (params.has("long-share-name") && grant.grantee) grant.grantee.name = "Sam".repeat(75);
        grants = [grant];
    }
    client.projectShares = async () => ({
        grants: grants.filter((row) => row.subject_kind === "project"),
        preview: { missions: 12, finished: 5, kept_out: 2 },
    });
    client.listGrants = async () => grants;
    client.createProjectMission = async () => null;
    client.keepMissionOut = async () => null;
    let sessions: SessionShare[] = [];
    client.listSubjectShares = async (kind) => grants.filter((row) => row.subject_kind === kind);
    client.listSessionShares = async () => sessions;
    client.sessionShareCandidates = async () => {
        if (params.has("defer-share-roster")) {
            await new Promise<void>((resolve) =>
                window.addEventListener("fixture-share-roster", () => resolve(), { once: true }),
            );
        }
        return client.getSnapshot().conversations.map((c) => c.id);
    };
    if (projectSharing || params.has("share-fixture")) {
        client.listContacts = async () => contacts;
        client.shareSubject = async (kind, _id, body) => {
            const row = { ...fixtureGrant(body.contact.replace("ct_", ""), body.level, "pending"), subject_kind: kind };
            grants = [...grants, row];
            return row;
        };
        client.changeMissionShare = async (_id, id, level) => {
            grants = grants.map((row) =>
                row.id !== id
                    ? row
                    : level === "contribute"
                      ? { ...row, pending_level: level, pending_state: "pending" }
                      : { ...row, level, pending_level: null, pending_state: null },
            );
            return grants.find((row) => row.id === id)!;
        };
        client.revokeGrant = async (id) => {
            grants = grants.filter((row) => row.id !== id);
        };
        client.removeMissionShare = async (_id, id) => client.revokeGrant(id);
        client.shareSession = async (convoId, contact) => {
            const row = {
                id: "ss_fixture",
                convo_id: convoId,
                title: "Example session",
                contact_id: contact,
                contact: contacts.find((c) => c.id === contact)?.address || null,
                state: "active",
            };
            sessions = [...sessions, row];
            return row;
        };
        client.unshareSession = async (id) => {
            sessions = sessions.filter((row) => row.id !== id);
        };
    }
    // The Sent fixture's first two messages were sent from this page; the rest came from elsewhere.
    if (params.get("parts") === "sent") client.sentThisSession = (id) => id === "sent-one" || id === "sent-two";
    // The fixtures carry no file bytes: use deterministic stand-ins so the detail previews
    // have something to draw, including the question's timings table.
    const realMediaUrl = client.mediaUrl.bind(client);
    const demoUrls = new Map<string, string>();
    const calls = { preview: [] as string[], full: [] as string[] };
    let resumeMedia = false;
    const pendingMedia: (() => void)[] = [];
    Object.assign(window, {
        fixtureMediaCalls: calls,
        fixtureResumeMedia: () => {
            resumeMedia = true;
            pendingMedia.splice(0).forEach((resolve) => resolve());
        },
    });
    const fixtureUrl = (blobRef: string, preview = false) => {
        if (!blobRef.startsWith("fixture-")) return realMediaUrl(blobRef, preview);
        // Exercise the same production loading/error paths without timing a real network request.
        if (blobRef === "fixture-wide-timeline.svg" || blobRef === "fixture-wakeup-runs.md") {
            if (params.get("preview") === "loading") return new Promise<string>(() => undefined);
            if (params.get("preview") === "error") return Promise.reject(new Error("Couldn't load this file"));
        }
        if (preview && blobRef === "fixture-preview-missing")
            return Promise.reject(new JournalApiError("No preview route", 404));
        if (blobRef === "fixture-preview-failed") return Promise.reject(new JournalApiError("Not found", 404));
        if (preview && blobRef === "fixture-preview-bad-bytes") {
            const key = "fixture-image-bad-bytes";
            if (!demoUrls.has(key)) demoUrls.set(key, URL.createObjectURL(chatMediaBlob(key)!));
            return Promise.resolve(demoUrls.get(key)!);
        }
        if (blobRef.startsWith("fixture-tall-")) {
            // Late, tall images: the thread grows well after the first paint, as a slow connection does.
            if (!demoUrls.has(blobRef))
                demoUrls.set(blobRef, URL.createObjectURL(new Blob([TALL_IMAGE_SVG], { type: "image/svg+xml" })));
            return new Promise<string>((resolve) => setTimeout(() => resolve(demoUrls.get(blobRef)!), 400));
        }
        if (blobRef === "fixture-clip-4" && !resumeMedia) return new Promise<string>(() => undefined);
        if (blobRef === "fixture-clip-5") return Promise.reject(new Error("Couldn't load"));
        const bytes =
            chatMediaBlob(blobRef) ??
            demoFile(blobRef) ??
            (blobRef.endsWith("-timings.csv")
                ? new Blob(["box,run,requests,failed\nbuild-1,1,50,0\nbuild-1,2,50,0\ndev1,1,50,0\ndev1,2,50,0"], {
                      type: "text/csv",
                  })
                : null) ??
            (blobRef === "fixture-item-table.tsv"
                ? new Blob(["a\tb\tc\td\te\n1\t2\t3\t4\t5\n6\t7\t8\t9\t10\n11\t12\t13\t14\t15\n16\t17\t18\t19\t20"], {
                      type: "text/tab-separated-values",
                  })
                : null) ??
            (blobRef.endsWith(".csv")
                ? new Blob(["a,b,c,d\n1,2,3,4\n5,6,7,8\n9,10,11,12"], { type: "text/csv" })
                : null);
        if (!bytes) return Promise.resolve(FIXTURE_IMAGE);
        if (!demoUrls.has(blobRef)) demoUrls.set(blobRef, URL.createObjectURL(bytes));
        if (params.get("mediaCases") === "reservation-user" && !resumeMedia) {
            return new Promise<string>((resolve) => pendingMedia.push(() => resolve(demoUrls.get(blobRef)!)));
        }
        return Promise.resolve(demoUrls.get(blobRef)!);
    };
    client.mediaUrl = (id: string, preview = false) => {
        (preview ? calls.preview : calls.full).push(id);
        return fixtureUrl(id, preview);
    };
    const stub = client as unknown as Record<string, unknown>;
    // No journal stands behind a fixture: its reads are the stand-ins below and always allowed.
    Object.defineProperty(client, "canReadTimeline", { value: true });
    for (const name of [
        "loadInbox",
        "loadInboxDone",
        "loadMissions",
        "loadItem",
        "loadMemories",
        "loadMission",
        "loadProjects",
        "loadProject",
        "loadBriefing",
        "markItemSeen",
        "answerConsentItem",
        "loadOlderHistory",
        "loadConversationMissions",
    ]) {
        stub[name] = async () => undefined;
    }
    if (params.get("box-picture") === "1") {
        const picture = new URL("./box-picture.webp", import.meta.url);
        const notifier = notificationsFor(client) as unknown as { loadSettings(): Promise<void> };
        notifier.loadSettings = async () => undefined;
        stub.api = {
            ...(stub.api as object | undefined),
            media: async (id: string, preview: boolean, signal: AbortSignal) => {
                if (id !== BOX_PICTURE || !preview) throw new JournalApiError("Media not found", 404);
                return (await fetch(picture, { signal })).blob();
            },
        };
    }
    // `ops=<mode>`: the Ops page and its Boxes from the fixtures app's made-up fleet (fixtures/ops.ts),
    // parsed as GET /devices is; a Wake finds the box booting.
    const opsMode = params.get("ops") as OpsFixtureMode | null;
    if (opsMode) {
        stub.listAgents = async () =>
            opsMode === "loading"
                ? new Promise(() => undefined)
                : opsDevices(opsMode)
                      .map((d) => {
                          const raw = d as Record<string, unknown>;
                          const status = parseBoxStatus(raw.status);
                          return status ? { ...raw, status } : raw;
                      })
                      .filter((device) =>
                          isBoxDevice(device as unknown as import("../../src/journal/types").DeviceDTO),
                      );
        stub.usageHistory = async () =>
            params.get("usageGaps") === "1"
                ? opsGapHistory()
                : params.get("usageOverview") === "1"
                  ? opsOverviewHistory()
                  : opsUsageHistory(opsMode);
        stub.usageTokens = async () => opsUsageTokens();
        stub.probeAgent = async () => "booting";
    } else {
        // The boxes the page's own agents run on, all online (the New Chat sheet's box picker).
        stub.listAgents = async () =>
            client.getSnapshot().agents.map((agent) => ({
                device_id: agent.device_id,
                name: agent.name,
                label: agent.name,
                hostname: agent.name,
                connected: true,
            }));
    }
    // The box list can stall, fail once (Retry returns the normal fixture), or be empty.
    const roster = params.get("boxPicker");
    if (roster === "ready") {
        const devices = opsDevices("fleet") as Array<Record<string, unknown>>;
        const hot = (opsDevices("problems")[0] as Record<string, unknown>).status;
        devices[0] = { ...devices[0], status: hot };
        stub.listAgents = async () =>
            devices
                .map((device) => ({ ...device, status: parseBoxStatus(device.status) }))
                .filter((device) => isBoxDevice(device as unknown as import("../../src/journal/types").DeviceDTO));
    }
    if (roster === "loading" || roster === "error" || roster === "empty") {
        const list = client.listAgents.bind(client);
        let first = true;
        client.listAgents = async () => {
            if (!first) return list();
            first = false;
            if (roster === "loading") return new Promise(() => {});
            if (roster === "error") throw new Error("Unavailable");
            return [];
        };
    }
    // The New Chat sheet's offer: made-up folders, both agents, the model and effort pickers.
    // The Display mode picker saves in memory, as the journal would answer.
    stub.setDisplayMode = async (mode: DisplayMode) => {
        const state = client.getSnapshot();
        (client as unknown as { patch(update: Partial<ClientState>): void }).patch({
            userSettings: { notices: false, ...state.userSettings, display_mode: mode },
        });
        return true;
    };
    stub.sessionOptions = async () => parseSessionOptions(newSessionDemo(Date.now()));
}

/** The harness's `view` param: unset keeps each state's own view (For you, its item open as the
 *  state has it); `list` shows For you with nothing open; `chats` shows the Chats list. */
const view = params.get("view");

/** The `pins=N` count, 0 when unset. */
function pinCount(): number {
    const count = Number.parseInt(params.get("pins") ?? "", 10);
    return Number.isFinite(count) && count > 0 ? count : 0;
}

/** `pins=N`: N journal pins on the first N fixture conversations, in that order. */
function fixturePins(conversations: Conversation[], now: number): ClientState["journalPins"] {
    const count = pinCount();
    if (count === 0) return null;
    if (count > conversations.length) {
        throw new Error(`design harness: pins=${count}, but the fixture has ${conversations.length} conversations`);
    }
    return conversations.slice(0, count).map((c, position) => ({
        convo_id: c.id,
        label: c.title,
        emoji: "",
        position,
        device_id: null,
        created_at: now,
        updated_at: now,
    }));
}

const never = <T,>(): Promise<T> => new Promise<T>(() => undefined);

/** A file on a shared item, read as `&sharedfile` says; null for any other file. */
function sharedFileUrl(id: string): Promise<string> | null {
    if (!id.startsWith("shared-")) return null;
    const mode = params.get("sharedfile");
    if (mode === "slow") return never();
    if (mode === "error") return Promise.reject(new JournalApiError("Peer unreachable", 502));
    if (mode === "gone") return Promise.reject(new JournalApiError("Not found", 404, "not_found"));
    const art = projectArtwork[id === "shared-colours" ? "fixture-docs-palette" : "fixture-docs-tile"];
    return fetch(art).then(async (response) => URL.createObjectURL(await response.blob()));
}

/** The journal's item routes for shared items: reads as `&shareditem` says, writes kept in memory. */
function sharedItemApi(now: number): ReturnType<MatronJournalClient["timelineApi"]> {
    const records = sharedItemsFixture(now);
    const find = (id: string | number) => {
        const record = records.find(({ item }) => item.id === id);
        if (!record) throw new JournalApiError("Not found", 404, "not_found");
        return record;
    };
    const add = (id: string | number, body: string, meta?: TrackerComment["meta"]) => {
        const record = find(id);
        const comment: TrackerComment = {
            id: `ic_new${record.comments.length}`,
            item_id: String(id),
            author: "agent",
            device_id: 0,
            kind: meta ? "status" : "comment",
            body,
            meta,
            attachments: [],
            created_at: now,
            contributor: { name: SESSION.username, via: "user" },
        };
        record.comments = [...record.comments, comment];
        return { item: record.item, comment };
    };
    const turn = (id: string | number, state: "open" | "closed", resolution: TrackerResolution | null) => {
        const record = find(id);
        const from = record.item;
        record.item = { ...from, state, resolution, updated_at: now };
        return add(id, "", {
            from: { state: from.state, awaiting: from.awaiting, resolution: from.resolution },
            to: { state, awaiting: from.awaiting, resolution },
        });
    };
    const api = {
        items: async () => ({
            items: records.map(({ item }) => item).filter((item) => item.state === "closed"),
            next_cursor: null,
        }),
        item: async (id: string | number) => {
            const mode = params.get("shareditem");
            if (mode === "slow") return never();
            if (mode === "error") throw new JournalApiError("Unavailable", 503);
            if (mode === "gone") throw new JournalApiError("Not found", 404, "not_found");
            return find(id);
        },
        postItemComment: async (id: string | number, { body = "" }: { body?: string }) => add(id, body),
        closeItem: async (id: string | number, { resolution }: { resolution: TrackerResolution }) =>
            turn(id, "closed", resolution),
        reopenItem: async (id: string | number) => turn(id, "open", null),
    };
    return api as unknown as ReturnType<MatronJournalClient["timelineApi"]>;
}

/** The mission or project page from its own fixture: the design repository has no frames for them yet. */
function mountMission(screen: "mission" | "project" | "projects"): void {
    const now = Date.now();
    const { detail, others } = missionFixture(now);
    const project = projectFixture(now);
    const empty = params.get("empty");
    if (params.has("mdTables")) {
        // The About panel has more room than a card. Keep a table wide enough to exercise scrolling at 320px.
        detail.mission.body = PHONE_TABLES.replace(
            "| E-commerce | Weekly report | Catalogue upkeep, promotions and checkout fixes across every sample storefront. |",
            "| Internationalization review | Weekly report | Catalogue interoperability and checkout fixes across every sample storefront. |",
        );
    }
    if (screen === "mission" && getLook("mission") === "new") {
        briefMissionFixture(detail, now, { health: params.get("health"), due: params.get("due") });
    }
    if (params.has("facts")) {
        const writer = params.get("facts") === "user" ? "user" : "agent";
        Object.assign(detail.mission, { health: "on", due: "2026-06-12", health_by: writer, due_by: writer });
        Object.assign(project.detail.project, { health: "risk", due: "2026-06-15", health_by: writer, due_by: writer });
    }
    if (params.has("track")) {
        const steps = [
            { title: "Verify reconnects after a long pause", due: "2026-06-12" },
            { title: "Compare foreground and background traces" },
            { title: "Check network usage", due: "2026-06-21" },
            { title: "Review the trace notes" },
            { title: "Record the expected wakeups" },
            { title: "Check the rollout" },
            { title: "Watch for regressions" },
            { title: "Share the result" },
        ];
        detail.mission.plan = steps.slice(0, params.get("track") === "8" ? 8 : 1);
        if (detail.mission.plan.length === 8) {
            const milestone = detail.milestones[0];
            detail.milestones.push(
                ...["Started recording", "Measured wakeups", "Reproduced the animation", "Found the poll loop"].map(
                    (title, index) => {
                        const num = milestone.num + 1 + index;
                        return {
                            ...milestone,
                            id: `ml_${num}`,
                            num,
                            kind: "progress" as const,
                            title,
                            body: "",
                            created_at: now - (index + 2) * 86_400_000,
                        };
                    },
                ),
            );
        }
    }
    if (params.has("trackNoWait")) {
        detail.items = detail.items.filter(({ awaiting }) => awaiting !== "user");
        detail.mission.needs_you = 0;
    }
    if (empty === "mission-no-milestones") detail.milestones = [];
    if (empty === "mission-completed") {
        Object.assign(detail.mission, { state: "closed", close_summary: "Finished." });
        detail.items = [];
    }
    if (empty === "projects-no-projects") {
        project.projects = [];
        project.missions = [];
    }
    if (screen === "projects" && params.get("directory") === "1") {
        // A fuller directory for the tiles check; no effect on the week-page fixture.
        const [first, second, third] = project.projects;
        second.last_activity_at = now - 60 * 60_000;
        second.needs_you = 0;
        third.last_activity_at = now - 25 * 60_000;
        for (const [id, num, title, hours] of [
            ["pj_docs", 43, "Help pages", 3],
            ["pj_search", 44, "Faster search", 13],
            ["pj_offline", 45, "Offline drafts", 96],
        ] as const) {
            project.projects.push({
                ...first,
                id,
                num,
                title,
                last_activity_at: now - hours * 3_600_000,
                needs_you: 0,
                missions: { running: 0, waiting: 0, idle: 0, quiet: 0, closed: 0 },
            });
        }
    }
    const client = designClient();
    stubClient(client);
    // The brief reads decisions on open and resolves the waiting items into live answers.
    if (getLook("mission") === "new") {
        client.fetchMissionClosedItems = async (mission) => ({
            items:
                mission.id === detail.mission.id && empty !== "mission-no-milestones"
                    ? [closedDecisionFixture(now)]
                    : [],
            cursor: null,
        });
        // The waiting card reads each waiting item for its answers and Claude's pick.
        client.readItem = async (num) => {
            const ref = detail.items.find((item) => item.num === num);
            return ref ? { item: waitingItemFixture(ref, now), comments: [] } : null;
        };
    }
    const state: ClientState = {
        ...client.getSnapshot(),
        userSettings: { notices: false, display_mode: fixtureMode },
        phase: "signed-in",
        session: SESSION,
        conversations: [],
        agents: [],
        events: [],
        pendingMessages: [],
        connection: "online",
    };
    if (params.has("project-sharing")) state.projectShareEnabled = true;
    const tracker = state as unknown as Record<string, unknown>;
    tracker.inboxItems = [];
    tracker.missions = screen === "mission" ? [] : project.missions;
    tracker.projects = screen === "projects" ? project.projects : others;
    const timeline = timelineFixture(now);
    const timelineStub = client as unknown as Record<string, unknown>;
    // Older weeks exist (so the column shows Earlier weeks), and paging finds none.
    timelineStub.fetchTimelineWeeks = async (before?: string) =>
        before ? { weeks: [], next_before: null } : { weeks: timeline.weeks, next_before: "older" };
    timelineStub.fetchTimelineWeek = async (week: string) => {
        const page = timeline.pages[week];
        if (!page) throw new Error("no such week");
        return page;
    };
    timelineStub.fetchTimelineList = async (kind: "quiet" | "long") => timeline[kind];
    timelineStub.fetchTimelineFinished = async () => timeline.finished;
    // Shared with you: none unless asked for.
    const sharedParam = params.get("shared");
    const shares = sharedParam === "legacy" ? legacySharedFixture(now) : sharedParam ? sharedFixture(now) : [];
    if (sharedParam === "project") {
        state.projectShareEnabled = true;
        const mission = shares[0];
        client.listGrants = async () => [
            {
                id: "gr_project",
                subject_kind: "project",
                direction: "in",
                state: "active",
                level: "contribute",
                owner: mission.owner,
                project: mission.owner_project!,
            },
            {
                id: "gr_empty",
                subject_kind: "project",
                direction: "in",
                state: "active",
                level: "contribute",
                owner: { name: "Sam", user_id: 22 },
                project: { id: "pj_empty", num: 23, title: "Release checklist" },
            },
        ];
        client.revokeGrant = async () => undefined;
    }
    client.fetchSharedMissions = async () => {
        if (sharedParam === "error") throw new JournalApiError("Bad request", 400);
        return shares;
    };
    client.fetchSharedMission = async (id: string) => {
        const mission = shares.find((row) => row.id === id);
        if (!mission) throw new JournalApiError("Not found", 404);
        return sharedDetailFixture(mission, now);
    };
    if (sharedParam && screen === "projects") {
        const mediaUrl = client.mediaUrl.bind(client);
        client.mediaUrl = (id, preview) =>
            projectArtwork[id] ? Promise.resolve(projectArtwork[id]) : (sharedFileUrl(id) ?? mediaUrl(id, preview));
        client.timelineApi = () => sharedItemApi(now);
    }
    if (screen === "projects") {
        tracker.trackerView = { open: true, view: "missions" };
        // A background tracker read must not reintroduce a shell bar above Projects.
        if (params.get("trackerLoading") === "1") state.trackerLoading = true;
    } else if (screen === "project") {
        tracker.trackerView = { open: true, view: "missions", selectedProjectId: project.detail.project.num };
        tracker.trackerProject = project.detail;
        if (params.has("project-sharing")) {
            state.projectShareEnabled = true;
            state.conversations = [{ id: "chat-example", title: "Plan the release" } as Conversation];
            project.detail.project.shared_with =
                params.get("project-sharing") === "shared" ? [{ name: "Sam", level: "read" }] : [];
        }
        if (params.has("psuggestions")) {
            state.features = { project_suggestions_v1: true };
            state.session = { ...SESSION, serverUrl: window.location.origin };
        }
        const patch = (change: Partial<ClientState>): void =>
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch(change);
        const emptySummary = new Set(params.get("pempty")?.split(","));
        const fixture = projectSummaryFixture(
            now,
            project.detail,
            emptySummary,
            params.has("pneeds"),
            params.has("pdone"),
            params.get("projectState"),
            params.has("pbrief"),
        );
        if (params.has("facts")) {
            project.detail.missions
                .filter((mission) => mission.state === "open")
                .forEach((mission, index) => {
                    mission.health = (["on", "risk", "off"] as const)[index % 3];
                });
        }
        client.readItem = async (num) => {
            const ref = project.detail.needs_you.find((item) => item.num === num);
            if (!ref) return null;
            const item = waitingItemFixture(ref, now);
            if (num === 330) {
                item.actions = ["Approve", "Revise"];
                item.recommended_action = "Approve";
                item.recommended_reason = "The examples now match the launch checklist.";
            } else if (num === 331) {
                item.actions = ["Light", "System"];
                item.recommended_action = "System";
            }
            return { item, comments: [] };
        };
        const selected = project.detail.project;
        selected.needs_you = fixture.summary.needs_you_total;
        state.projects = state.projects?.map((row) => (row.id === selected.id ? selected : row));
        for (const { stories, also } of Object.values(timeline.pages)) {
            for (const row of [...stories.flatMap(({ project, projects }) => [project, ...projects]), ...also]) {
                if (row.id === selected.id) row.title = selected.title;
            }
        }
        const pview = params.get("pview");
        const mediaUrl = client.mediaUrl;
        client.mediaUrl = (id, preview) =>
            projectArtwork[id] ? Promise.resolve(projectArtwork[id]) : mediaUrl(id, preview);
        if (
            project.detail.files?.next_before &&
            !params.has("pfilepage") &&
            params.get("perror") !== "files" &&
            params.get("pload") !== "files"
        ) {
            project.detail.files = {
                ...fixture.moreFiles,
                rows: [...project.detail.files.rows, ...fixture.moreFiles.rows],
            };
        }
        if (pview === "history" || pview === "missions" || pview === "files") {
            state.trackerView = { ...state.trackerView!, projectSection: pview };
        }
        if (params.get("pneeds") === "unloaded") project.detail.needs_you = project.detail.needs_you.slice(0, 10);
        const errorPart = params.get("perror");
        const decisions = project.detail.decisions;
        const earlierDecision = params.has("pdecisionpage") ? decisions?.rows.pop() : undefined;
        if (earlierDecision && decisions) decisions.next_before = "earlier";
        if (params.has("pmilestone")) {
            const mission = project.detail.missions.find((row) => row.state === "open" && !row.status);
            if (mission) {
                mission.last_milestone = {
                    num: 3,
                    title: "Published docs",
                    kind: "progress",
                    created_at: now - 7_200_000,
                };
            }
        }
        if (params.get("pload") === "sharing") {
            client.listSubjectShares = () => new Promise(() => undefined);
            client.listContacts = async () => [];
        }
        let retried = false;
        if (errorPart)
            document.addEventListener(
                "click",
                (event) => {
                    if ((event.target as HTMLElement).closest("button")?.textContent?.trim() === "Retry")
                        retried = true;
                },
                true,
            );
        const read = async (part: string): Promise<void> => {
            if (params.get("pload") === part) await new Promise<void>(() => undefined);
            if (errorPart === part && !retried) throw new Error("Fixture load failed");
        };
        client.fetchTimelineProject = async () => {
            await read("summary");
            if (params.has("pcompat")) throw new JournalApiError("Not found", 404);
            return fixture.summary;
        };
        client.fetchTimelineProjectHistory = async (_id, before) => {
            await read("history");
            return before ? fixture.earlier : fixture.history;
        };
        client.loadMoreProjectActivity = async (kind = "files") => {
            patch({ trackerProjectFeedLoading: true });
            try {
                await read(kind);
            } finally {
                patch({ trackerProjectFeedLoading: false });
            }
            const shown = client.getSnapshot().trackerProject;
            if (kind === "decisions" && shown?.decisions && earlierDecision) {
                patch({
                    trackerProject: {
                        ...shown,
                        decisions: {
                            ...shown.decisions,
                            rows: [...shown.decisions.rows, earlierDecision],
                            next_before: null,
                        },
                    },
                });
            } else if (shown?.files?.next_before)
                patch({
                    trackerProject: {
                        ...shown,
                        files: { ...fixture.moreFiles, rows: [...shown.files.rows, ...fixture.moreFiles.rows] },
                    },
                });
        };
        client.loadProject = async () => {
            if (!client.getSnapshot().trackerProject) patch({ trackerProject: project.detail });
        };
        client.loadMission = async (id) => {
            const mission = project.detail.missions.find((row) => row.num === Number(id));
            if (mission)
                patch({ trackerMission: { ...detail, mission, items: [], milestones: [], conversations: [] } });
        };
        const milestone = fixture.history.weeks[0]?.milestones[0];
        if (milestone) {
            const event: JournalEvent = {
                convo_id: milestone.convo_id,
                seq: milestone.seq,
                ts: milestone.created_at,
                sender: "agent:alice",
                type: "text",
                payload: { body: "Search is live on staging." },
            };
            state.conversations = [
                {
                    id: milestone.convo_id,
                    title: "Search rehearsal",
                    session_state: "done",
                    last_seq: milestone.seq,
                    unread_count: 0,
                    read_up_to_seq: milestone.seq,
                    snippet: "Search is live on staging.",
                    created_at: milestone.created_at,
                },
            ];
            if (params.has("pcoordinator")) state.coordinatorConvoId = milestone.convo_id;
            client.selectConversation = async (id) => {
                patch({
                    trackerView: undefined,
                    trackerProject: null,
                    trackerMission: null,
                    trackerItem: null,
                    selectedConversationId: id,
                    events: [event],
                });
            };
        }
        if (params.get("errors") === "project") {
            state.projectLoadError = { id: String(project.detail.project.num), message: "Fixture load failed" };
            let attempts = 0;
            client.loadProject = async () => {
                if (++attempts > 1)
                    (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                        projectLoadError: undefined,
                    });
            };
        }
    } else {
        tracker.trackerView = { open: true, view: "missions", selectedMissionId: detail.mission.num };
        tracker.trackerMission = detail;
        if (params.get("project-sharing") === "kept-out") {
            detail.mission.kept_out = true;
            const source = others.find((row) => row.id === detail.mission.project_id);
            if (source)
                source.shared_with = [
                    { name: "Sam", contact_id: "ct_sam", level: "read" },
                    { name: "Priya", contact_id: "ct_priya", level: "contribute" },
                ];
        }
        if (params.has("missionDocs")) {
            state.docsEnabled = true;
            state.session = { ...SESSION, serverUrl: window.location.origin };
            state.conversations = [
                {
                    id: detail.conversations[0].id,
                    title: "Reconnect trace",
                    mission_num: detail.mission.num,
                    created_at: now,
                    last_seq: 0,
                    read_up_to_seq: 0,
                    unread_count: 0,
                    snippet: "",
                    session_state: "idle",
                },
            ];
        }
        const files = params.get("missionFiles");
        client.fetchMissionFiles = async (_id, before) => {
            if (files === "loading") return new Promise(() => {});
            if (files === "failed") throw new Error("Unavailable");
            if (!files) throw new JournalApiError("Not found", 404);
            const rows =
                files === "empty"
                    ? []
                    : [
                          { blob_id: "fixture-docs-chart", name: "trace-chart.svg", content_type: "image/svg+xml" },
                          { blob_id: "fixture-soak", name: "soak-report.md", content_type: "text/markdown" },
                          { blob_id: "fixture-docs-palette", name: "trace-key.svg", content_type: "image/svg+xml" },
                          { blob_id: "fixture-log", name: "reconnect.log", content_type: "text/plain" },
                      ].map((file, index) => ({
                          ...file,
                          mission_num: detail.mission.num,
                          posted_at: now - (index + 1) * 3600000,
                          source: { item_num: detail.items[0]?.num ?? 1 },
                      }));
            return {
                rows: before ? rows.slice(3) : rows.slice(0, 3),
                total: rows.length,
                next_before: !before && rows.length > 3 ? "older" : null,
            };
        };
        if (files) client.mediaUrl = async (id) => projectArtwork[id] ?? "";
    }
    // Open the selected project or mission item through the live navigation path.
    if (params.has("edge-nav"))
        client.loadItem = async (num) => {
            const projectItem = state.trackerProject?.needs_you.find((item) => item.num === Number(num));
            const ref = projectItem ?? detail.items.find((item) => item.num === Number(num));
            if (!ref) return;
            const item: TrackerItem = {
                ...ref,
                resolution: null,
                rank: 0,
                body: "Review the proposed changes.",
                labels: [],
                links: [],
                supersedes: null,
                created_by: "agent",
                created_at: ref.updated_at,
                closed_at: null,
                mission_id: projectItem?.mission_id ?? detail.mission.id,
                mission_num: projectItem?.mission_num ?? detail.mission.num,
                comment_count: 0,
                last_comment_at: null,
                attachments: [],
                has_image: false,
            };
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                trackerItem: { item, comments: [] },
            });
        };
    if (looks === "1") shares.forEach(({ owner_project }) => dressProject(owner_project));
    if (looks) dressProjects(state, timeline, looks, params.get("directory") === "1");
    (client as unknown as { state: ClientState }).state = state;
    const container = document.getElementById("matron");
    if (!container) throw new Error("design container missing");
    createRoot(container).render(<MatronApp client={client} />);
}

/** `&long=1`: the demo thread sixty times over, so the timeline scrolls (the typing check). */
function longThread(): JournalEvent[] {
    const one = chatsDemoEvents();
    const events: JournalEvent[] = [];
    for (let round = 0; round < 60; round++)
        for (const event of one)
            events.push({ ...event, seq: events.length + 1, ts: event.ts - (59 - round) * 3_600_000 });
    return events;
}

/** ?screen=chats: the chat list and one open chat, from made-up data (chats-demo.ts). The room
 *  opens with &chat=r-1; &list=1 opens no chat. &parts=timeline|media|composer fills the open chat
 *  with every timeline card, media part or composer extra instead; &connection=offline shows the
 *  connection warning; &status=1 adds the session status and mission; &title=short a short title; &long=1 a long thread; &richText=1 the shared markdown specimen; &media=1 grouped landscapes and clips. */
function mountChats(): void {
    const docsMode = params.get("docs");
    const docsShareMode = params.get("docs-share");
    const googleMode = docsShareMode?.startsWith("google-") ? docsShareMode.slice("google-".length) : undefined;
    const editMode = docsShareMode?.startsWith("edit-") ?? false;
    const docsHome = !!docsShareMode || docsMode === "home" || docsMode === "failed" || docsMode === "confirm";
    if (Math.abs(Date.now() - CHATS_DEMO_NOW) > 60_000) {
        console.warn("design harness: clock not frozen for the chats demo");
    }
    const client = designClient();
    stubClient(client);
    if (["timeline", "lane"].includes(params.get("parts") ?? "")) client.sendQueuedReply = () => true;
    const stub = client as unknown as Record<string, unknown>;
    for (const name of ["loadConversationMissions", "selectConversation", "loadOlderEvents", "markRead"]) {
        stub[name] = async () => undefined;
    }
    if (params.has("voiceReview")) {
        stub.sendVoiceNote = async () => "sent";
    }
    // Recall exercises successful sends from the actual composer without a network journal.
    if (params.has("recall")) {
        stub.sendMessage = async () => true;
        stub.loadSettings = async () => undefined;
        stub.accountEmail = async () => ({ email: null });
    }
    // The long list's last chat gets a message and moves to the top.
    if (params.has("rows"))
        window.addEventListener("fixture-chat-arrives", () => {
            const { conversations, archivedIds } = client.getSnapshot();
            const last = conversations.findLast((chat) => !archivedIds.has(chat.id))!;
            const chats = [{ ...last, last_ts: CHATS_DEMO_NOW }, ...conversations.filter((chat) => chat !== last)];
            (client as unknown as { patch: (state: Partial<ClientState>) => void }).patch({ conversations: chats });
        });
    // The touch check opens chats through the same client action as the production rows and pins.
    // There is no journal database in the harness, so supply the selected chat locally.
    if (params.get("tap") === "1" || params.has("sidebarSubagents")) {
        stub.selectConversation = async (id: string) => {
            (client as unknown as { patch: (state: Partial<ClientState>) => void }).patch({
                selectedConversationId: id,
                trackerView: undefined,
                opsView: undefined,
                events: id === CHATS_DEMO_SELECTED ? chatsDemoEvents() : [],
            });
        };
    }
    stub.trackerLinkInfo = async (_user: string | null, num: number) => {
        // commentRefs: #12 is a mission, #13 a milestone, #99 is unknown.
        if (params.has("commentRefs") && num === 13)
            return { status: "found", hit: { kind: "milestone", id: "milestone_13", num, title: "First draft" } };
        if ((params.has("coordinatorIdentity") || params.has("itemLinkAny") || params.has("commentRefs")) && num === 12)
            return { status: "found", hit: { kind: "mission", id: "mission_12", num, title: "Release readiness" } };
        const title = params.has("itemPanel") && num === 41 ? "Review the example release" : ITEM_REF_TITLES[num];
        return title ? { status: "found", hit: { kind: "item", id: `item_${num}`, num, title } } : { status: "none" };
    };
    if (params.has("settings-screen")) {
        stub.listDevices = async () => [
            { device_id: SESSION.deviceId, kind: "client", name: "alice-laptop", connected: true, is_self: true },
        ];
        stub.loadSettings = async () => undefined;
        stub.accountEmail = async () => ({ email: "alice@example.com", reset_by_email: true });
        stub.isAdmin = async () => false;
        stub.twoFactorStatus = async () => ({
            enabled: false,
            available: true,
            recovery_codes_left: 0,
            required: false,
        });
        stub.showDefaults = () => {
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                defaults: { value: { default_model: null, default_effort: null } },
            });
        };
    }
    // `settings-full=1`: every Settings group has something to show (scripts/design/settings-sizes.mjs).
    // People chats shows Open for Priya; `&safety=custom` a mix of its own, `&safety=nobody` no one covered,
    // `&safety=waits` a choice that waits for the computer to be updated.
    if (params.has("settings-full")) {
        // The People chats page reads the settings again when it opens; keep the seeded ones.
        stub.loadSettings = async () => undefined;
        const patch = (value: Partial<ClientState>): void =>
            (client as unknown as { patch(value: Partial<ClientState>): void }).patch(value);
        const agent = { kind: "agent", connected: true, is_self: false };
        stub.listDevices = async () => [
            { device_id: SESSION.deviceId, kind: "client", name: "demo-laptop", connected: true, is_self: true },
            { ...agent, device_id: 11, name: "demo-box", tag_char: "D" },
        ];
        stub.accountEmail = async () => ({ email: "sam@example.com", reset_by_email: true });
        stub.isAdmin = async () => true;
        stub.listUsers = async () => [
            { id: 1, name: "Sam", is_admin: true, email: "sam@example.com" },
            { id: 2, name: "Priya", is_admin: false, email: null },
        ];
        stub.showBoxDefaults = () => {
            patch({
                boxDefaults: {
                    loading: false,
                    unsupported: false,
                    boxes: [
                        {
                            device_id: 11,
                            name: "demo-box",
                            connected: true,
                            defaults: { agent: null, model: null, effort: null },
                        },
                        {
                            device_id: 12,
                            name: "second-box",
                            connected: false,
                            defaults: { agent: "codex", model: null, effort: null },
                        },
                    ],
                },
            });
            return () => undefined;
        };
        stub.loadCoordinatorConsent = async () =>
            patch({
                coordinatorConvoId: CHATS_DEMO_SELECTED,
                coordinatorConsent: { enabled: true },
                coordinatorTransferConsent: { enabled: false },
                coordinatorOwnBoxTransfers: { enabled: false },
                approvalKeyLock: false,
            });
        stub.loadApprovalKeys = async () => patch({ approvalKeyLock: false });
        const fetched = window.fetch.bind(window);
        window.fetch = (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            if (url.endsWith("/notify"))
                return Promise.resolve(
                    Response.json({ mode: "custom", events: {}, has_coordinator: true, device_level: "needs_me" }),
                );
            if (url.endsWith("/coordinator")) return Promise.resolve(Response.json({}));
            return fetched(input, init);
        };
    }
    if (params.has("sheet-titles")) {
        const patch = (value: Partial<ClientState>): void =>
            (client as unknown as { patch(value: Partial<ClientState>): void }).patch(value);
        stub.loadCoordinatorConsent = async () => patch({ coordinatorConvoId: null, approvalKeyLock: false });
        stub.loadApprovalKeys = async () => patch({ approvalKeyLock: false });
        const routine = {
            id: "demo-routine",
            name: "demo",
            title: "Demo routine",
            schedule: "0 9 * * *",
            trigger: null,
            tz: "UTC",
            prompt: "Review the work",
            enabled: true,
            origin: "user",
            next_at: null,
            last_fired_at: null,
            last_outcome: null,
            created_at: Date.now(),
            updated_at: Date.now(),
        };
        stub.watchRoutines = () => {
            patch({ routines: { list: [routine] } });
            return () => undefined;
        };
        stub.loadRoutines = async () => patch({ routines: { list: [routine] } });
        stub.isAdmin = async () => true;
        stub.twoFactorStatus = async () => ({
            enabled: params.has("two-factor-enabled"),
            enabled_at: params.has("two-factor-enabled") ? Date.now() : null,
            recovery_codes_left: 8,
            required: false,
            available: true,
        });
        stub.listDevices = async () => [
            { device_id: 1, kind: "agent", name: "Demo box", connected: true, is_self: false },
            { device_id: 2, kind: "app", name: "Demo device", connected: true, is_self: true },
        ];
    }
    // People settings: in-memory journal replies for the design check.
    if (params.has("people-settings")) {
        const mode = params.get("people-settings");
        stub.loadSettings = async () => undefined;
        stub.accountEmail = async () => ({ email: null });
        const link = `https://example.com/contact#v=1&j=example.com&u=bob&t=${"A".repeat(43)}&fp=gs462nr3vwew6cbb2cxzvrtide`;
        const contact = (id: string, name: string, state: Contact["state"]): Contact => ({
            id,
            address: name + "@example.com",
            peer_user: name,
            display_name: name,
            peer_journal: "example.com",
            state,
        });
        let contacts =
            mode === "empty"
                ? []
                : [
                      contact("ct_a", "alice", "active"),
                      contact("ct_b", "bob", "pending_in"),
                      contact("ct_c", "box-a", "blocked"),
                      ...(mode === "warning" ? [{ ...contact("ct_d", "box-b", "active"), key_changed: true }] : []),
                  ];
        let invites =
            mode === "empty"
                ? []
                : [
                      {
                          id: "inv_a",
                          state: "open" as const,
                          created_at: Date.now(),
                          expires_at: Date.now() + 7 * 86400000,
                      },
                  ];
        let failed = mode === "error";
        stub.listContacts = async () => {
            if (failed) {
                failed = false;
                throw new Error("offline");
            }
            return contacts;
        };
        stub.listContactInvites = async () => invites;
        stub.contactAction = async (id: string, action: string) => {
            const row = contacts.find((c) => c.id === id)!;
            const updated = {
                ...row,
                state: action === "block" ? "blocked" : action === "approve" ? "active" : "removed",
            } as Contact;
            contacts = contacts.filter((c) => c.id !== id);
            if (updated.state !== "removed") contacts.push(updated);
            return updated;
        };
        stub.withdrawContactInvite = async () => {
            invites = [];
        };
        stub.createContactInvite = async () => {
            const invite = {
                id: "inv_new",
                state: "open" as const,
                created_at: Date.now(),
                expires_at: Date.now() + 7 * 86400000,
            };
            invites = [invite, ...invites];
            return { invite, link };
        };
        stub.openContactInviteLink = async () => ({
            inviter: { address: "bob@example.com", name: "bob", journal: "example.com", fingerprint: "GS46 2NR3" },
            key_changed: false,
            contact: null,
        });
        stub.acceptContactInvite = async () => contact("ct_b", "bob", "pending_out");
    }
    // Go to number (Ctrl+J) answers the same titles; a number with none says nothing carries it.
    stub.lookupNumber = async (num: number) => {
        if ((params.has("coordinatorIdentity") || params.has("itemLinkAny")) && num === 12)
            return { status: "found", hit: { kind: "mission", id: "mission_12", num, title: "Release readiness" } };
        const title = ITEM_REF_TITLES[num];
        return title ? { status: "found", hit: { kind: "item", id: `item_${num}`, num, title } } : { status: "none" };
    };
    // Find in chat uses the real client with an in-memory stand-in for the journal's search.
    if (params.get("find") === "1")
        stub.api = {
            searchConversation: async (conversationId: string, query: string) => ({
                hits: client
                    .getSnapshot()
                    .events.filter(
                        (event) =>
                            event.convo_id === conversationId &&
                            typeof event.payload.body === "string" &&
                            event.payload.body.toLowerCase().includes(query.toLowerCase()),
                    )
                    .map((event) => ({ convo_id: event.convo_id, seq: event.seq })),
            }),
        };
    const rowStudy = params.has("rowStudy");
    const longList = params.has("rows") ? chatsDemoLongList(Number(params.get("rows"))) : undefined;
    const coordinatorPicture = rowStudy || params.get("coordinator-picture") === "1";
    const pictureId = "fixture-coordinator-picture";
    if (coordinatorPicture) {
        const picture = new URL("./coordinator-picture.webp", import.meta.url);
        stub.api = {
            ...(stub.api as object | undefined),
            media: async (id: string, preview: boolean, signal: AbortSignal) => {
                if (id !== pictureId || !preview) throw new JournalApiError("Media not found", 404);
                const response = await fetch(picture, { signal });
                return response.blob();
            },
        };
        stub.loadApprovalKeys = async () => undefined;
        stub.loadCoordinatorConsent = async () => undefined;
    }
    // The Media, files and links sheet reads the open chat's events.
    stub.conversationEvents = async () => client.getSnapshot().events;
    const selected = params.get("chat") ?? (rowStudy ? ROW_STUDY_SELECTED : CHATS_DEMO_SELECTED);
    // `tasks=1`: the chat's Tasks & decisions open on the demo's items; with `look.tasks=new` a
    // row opens its item inside, read from the same items.
    const requestedCard = params.get("sharing-card");
    const sharingCard = ["share", "handover", "session", "room"].find((kind) => kind === requestedCard);
    const sharingState = params.get("sharing-state") || "pending";
    const sharePayload =
        sharingCard === "handover"
            ? {
                  kind: "mission_handover",
                  direction: "out",
                  grant_id: "gr_fixture",
                  level: "owner",
                  subject: { kind: "mission", title: "Release checklist" },
                  grantee: { name: "bob", address: "bob@example.test" },
                  brief: "Review the packaging steps before release.",
                  keep_level: "contribute",
                  preview: {
                      missions: 1,
                      milestones: 2,
                      items: 4,
                      attachments: [
                          { media_id: "file-a", name: "notes.md", size: 512 },
                          { media_id: "file-b", name: "checklist.txt", size: 256 },
                      ],
                  },
              }
            : sharingCard === "session"
              ? {
                    kind: "session_share",
                    direction: "out",
                    session_share_id: "ss_fixture",
                    person: { name: "bob" },
                    session_title: "Release checklist",
                }
              : sharingCard === "room"
                ? {
                      kind: "person_room",
                      direction: "in",
                      room_link_id: "pr_fixture",
                      person: { name: "bob" },
                      topic: "Release checklist",
                  }
                : {
                      kind: "mission_share",
                      direction: "in",
                      grant_id: "gr_fixture",
                      level: "read",
                      owner: { name: "bob", address: "bob@example.test" },
                      mission: { title: "Release checklist" },
                      justification: "Review the latest build.",
                  };
    if (sharingCard || params.get("parts") === "lane") {
        const grant = {
            id: "gr_fixture",
            direction: sharingCard === "handover" ? "out" : "in",
            subject_kind: "mission",
            level: sharingCard === "handover" ? "owner" : "read",
            state:
                sharingState === "pending"
                    ? sharingCard === "handover"
                        ? "awaiting_owner"
                        : "pending"
                    : sharingState === "approved"
                      ? "active"
                      : sharingState,
            keep_level: "contribute",
        };
        stub.loadGrant = async () => grant;
        stub.answerGrant = async (_id: string, body: { decision: string }) => ({
            ...grant,
            state: body.decision === "approve" ? "active" : "declined",
        });
        stub.loadPersonRoom = async () => ({
            id: "pr_fixture",
            role: "guest",
            state:
                sharingState === "pending" ? "awaiting_guest" : sharingState === "approved" ? "active" : sharingState,
        });
        stub.answerPersonRoom = async (_id: string, decision: string) => ({
            state: decision === "approve" ? "active" : "declined",
        });
        stub.findConsentItemRow = async () => null;
        stub.listSessionShares = async () => [
            {
                id: "ss_fixture",
                state:
                    sharingState === "pending"
                        ? "awaiting_owner"
                        : sharingState === "approved"
                          ? "active"
                          : sharingState,
            },
        ];
        stub.answerSessionShare = async (_id: string, decision: string) => ({
            state: decision === "approve" ? "active" : "declined",
        });
    }
    const sharingEvents: JournalEvent[] = [
        {
            convo_id: selected,
            seq: 1,
            ts: CHATS_DEMO_NOW - 60000,
            sender: "system",
            type: "permission_request",
            payload: sharePayload,
        },
    ];
    const taskState = params.get("taskState");
    const queueState = queuedReplyStates.find((state) => taskState === `detail-queue-${state}`);
    const queueOrigin = CHATS_DEMO_CONVERSATIONS.find(({ id }) => id === selected);
    const queueAgent = CHATS_DEMO_AGENTS.find(({ device_id }) => device_id === queueOrigin?.agent_device_id);
    const queuedTask =
        queueState && queueAgent
            ? queuedItem(
                  client,
                  { ...chatsDemoTasks()[0], origin_convo_id: selected, origin_device_id: queueAgent.device_id },
                  CHATS_DEMO_NOW,
                  queueState,
                  "box-a",
              )
            : undefined;
    const taskRows = params.get("taskRows");
    const taskItems = taskRows
        ? chatsDemoTaskRows(selected)
        : [
              ...(queuedTask ? [queuedTask.item] : []),
              ...chatsDemoItems(),
              ...(params.get("taskList") === "1" && !queuedTask ? chatsDemoTasks() : []),
          ];
    if (taskRows && params.has("recommend")) {
        const question = taskItems.find(({ num }) => num === 53);
        if (question) {
            question.actions = ["Review now", "Review later"];
            question.recommended_action = "Review now";
        }
    }
    if (secretState) {
        Object.assign(taskItems[0], { origin_convo_id: selected }, secretItem);
        stubSecretViewer(CHATS_DEMO_NOW);
    }
    if (params.get("railProjectBadge") === "1") taskItems[0] = { ...taskItems[0], mission_id: "rail-demo" };
    if (params.has("back-history")) {
        stub.loadItem = async (num: number) => {
            const item = taskItems.find((entry) => entry.num === num);
            if (item)
                (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                    trackerItem: { item, comments: [] },
                });
        };
    }
    const composerState = params.get("composer-state");
    if (composerState === "working") {
        for (const [index, item] of taskItems.entries()) {
            taskItems[index] = { ...item, working: { state: "running", since: CHATS_DEMO_NOW, until: null } };
        }
    }
    if (params.get("tasks") === "1" || params.get("taskList") === "1") {
        stub.loadChatTasks = async () => undefined;
        stub.readItem = async (num: number) => {
            if (taskState === "detail-loading") return new Promise(() => undefined);
            if (taskState === "detail-failure") throw new Error("Item unavailable");
            if (num === queuedTask?.item.num) return queuedTask;
            const item = taskItems.find((entry) => entry.num === num);
            return item ? { item, comments: [] } : null;
        };
    }
    if (taskRows) {
        client.readItem = async (num) => {
            const item = taskItems.find((row) => row.num === num);
            return item ? { item, comments: [] } : null;
        };
    }
    const coordinatorQuietVariant = params.get("coordinatorQuiet");
    if (coordinatorQuietVariant === "spacing") {
        const item = { ...chatsDemoTasks()[0], id: "it_upstream_bridge", num: 7, title: "Upstream bridge" };
        stub.readItem = async (num: number) => (num === item.num ? { item, comments: [] } : null);
    }
    const integrations = params.get("integrations");
    if (integrations) mockIntegrations(client, integrations);
    const state: ClientState = {
        ...client.getSnapshot(),
        userSettings: {
            notices: false,
            display_mode: fixtureMode,
            ...(params.has("settings-full") && {
                auto_archive_days: 30,
                time_zone: "America/Argentina/Buenos_Aires",
                coordinator_avatar: null,
                auto_approve_coordinator_spawns: false,
                people_chats: {
                    people_chat: {
                        own: params.get("safety") === "waits" ? "asks" : "anything",
                        theirs: params.get("safety") === "custom" ? "never" : "files",
                        posts: "itself",
                    },
                    people_chat_with: params.get("safety") === "nobody" ? [] : ["Priya"],
                    people_chat_needs_update: params.get("safety") === "waits",
                },
            }),
        },
        ...((integrations || params.has("settings-full")) && {
            features: {
                ...(params.has("settings-full") && { people_chat_settings: 1 }),
                ...(integrations && {
                    integrations_v1: true,
                    integrations_settings_v1: ["switch", "saving", "waiting", "save-error"].includes(integrations),
                }),
            },
        }),
        phase: "signed-in",
        session: params.has("settings-screen")
            ? { ...SESSION, username: "alice", serverUrl: "https://example.com" }
            : SESSION,
        // `&usage=1` also gives the open chat a summary, so Find in chat has something to sit above;
        // `&title=short`: the open chat's title fits one line at every width.
        ...(longList && { archivedIds: longList.archivedIds }),
        conversations: [...CHATS_DEMO_CONVERSATIONS, ...(longList?.conversations ?? [])].map((convo) =>
            convo.id !== CHATS_DEMO_SELECTED
                ? params.has("missionRows") && convo.id === "c-e1"
                    ? {
                          ...convo,
                          auto_title: convo.title,
                          title: "Release documentation and verification checklist for the next example package",
                          mission_num: 13,
                      }
                    : params.has("missionRows") && convo.id === "c-f1"
                      ? { ...convo, mission_num: 14 }
                      : convo
                : {
                      ...convo,
                      ...(params.get("parts") === "steps"
                          ? {
                                title: "Example package",
                                session_state:
                                    params.get("steps") === "working" ? ("running" as const) : ("idle" as const),
                            }
                          : {}),
                      ...(params.has("media") ? { title: "Landscapes", session_state: "idle" as const } : {}),
                      ...(docsHome
                          ? {
                                title: googleMode ? "Bloom Bakery" : "Summer by the sea",
                                snippet: googleMode ? proposalTitle : "Packing plan",
                                session_state: "idle" as const,
                            }
                          : {}),
                      ...(params.has("systemDay") ||
                      params.has("coordinatorSpawns") ||
                      coordinatorQuietVariant === "answers"
                          ? { title: "Coordinator", session_state: "idle" as const }
                          : {}),
                      ...(params.has("eventRows")
                          ? {
                                title: "Release checks",
                                session_state: ["1", "steps"].includes(params.get("eventRows") || "")
                                    ? "idle"
                                    : "running",
                                ...(params.has("eventRoom")
                                    ? { participants: [11, 12], participant_convos: [selected, "room-bob"] }
                                    : {}),
                            }
                          : {}),
                      ...(params.get("title") === "short" ? { title: "🐣 [3b] Release desk" } : {}),
                      // `&title=long`: the header ladder's long title, cut at every narrow width.
                      ...(params.get("title") === "long"
                          ? { title: "Port the digest prompt to v2 and rerun the 20-digest eval on the studio box" }
                          : {}),
                      ...(params.has("codex") ? { agent_kind: "codex" as const } : {}),
                      ...(queuedTask ? { title: "Release desk" } : {}),
                      ...(params.has("richTextChips")
                          ? {
                                summary:
                                    params.get("richTextChips") === "multi"
                                        ? "• The release is ready. The verification team has checked the package, reviewed the notes, confirmed the build, and recorded the outcome. The next step is to wait for the final decision." +
                                          "\n• Record the result."
                                        : "- Status\n\nThe release is ready.",
                                summary_updated_at: CHATS_DEMO_NOW - 9 * 60_000,
                            }
                          : params.get("usage") === "1"
                            ? {
                                  summary: "\u2022 The beta build is out and six of six testers have it installed.",
                                  summary_updated_at: CHATS_DEMO_NOW - 9 * 60_000,
                              }
                            : {}),
                  },
        ),
        agents: CHATS_DEMO_AGENTS.filter((agent) => agent.device_id !== 12 && agent.device_id !== 17).map((agent) => {
            if (taskRows === "panel-long-box" && agent.device_id === 11)
                return { ...agent, name: "release engineering" };
            return (queuedTask && agent.device_id === queueAgent?.device_id) ||
                (agent.device_id === 11 && params.get("parts") === "steps")
                ? { ...agent, name: "box-a" }
                : agent.device_id === 11 && params.get("phoneHeader") === "long-box"
                  ? { ...agent, name: "release-verification-studio-box-for-the-example-package" }
                  : docsHome && agent.device_id === 11
                    ? { ...agent, name: "home-box" }
                    : params.get("header") === "reference" && agent.device_id === 11
                      ? { ...agent, name: "box-blue" }
                      : agent;
        }),
        ...(taskRows
            ? {
                  missions: [
                      {
                          id: "sample-release",
                          num: 8,
                          state: "open" as const,
                          title: "Release checklist",
                          body: "",
                          created_at: CHATS_DEMO_NOW,
                          updated_at: CHATS_DEMO_NOW,
                          open_items: 4,
                          needs_you: 3,
                          close_summary: null,
                          closed_by: null,
                          closed_over_open_items: 0,
                          origin_convo_id: selected,
                          created_by: "agent" as const,
                          last_milestone_at: null,
                          closed_at: null,
                          conversations: 1,
                          milestones: 0,
                          last_milestone: null,
                      },
                  ],
                  ...(taskRows === "for-you" ? { trackerView: { open: true, view: "inbox" as const } } : {}),
              }
            : {}),
        ...(queuedTask ? { missions: [queuedTask.mission] } : {}),
        ...(params.get("box-picture") === "1" ? { boxAvatars: { 11: BOX_PICTURE } } : {}),
        agentDevices: CHATS_DEMO_AGENTS.filter((agent) => agent.device_id !== 17).map((agent) =>
            agent.device_id === 11 && params.get("parts") === "steps" ? { ...agent, name: "box-a" } : agent,
        ),

        selectedConversationId: params.has("list") ? undefined : selected,
        events: docsHome
            ? homeDocsChat(selected, CHATS_DEMO_NOW, !!googleMode)
            : params.has("media")
              ? chatMediaEvents(CHATS_DEMO_NOW, CHATS_DEMO_SELECTED, params.get("mediaCases"))
              : params.has("richText") ||
                  params.has("richTextChips") ||
                  params.has("linkWrap") ||
                  params.has("inlinePills") ||
                  params.has("scrollStress") ||
                  params.has("codeOverflow")
                ? [
                      {
                          seq: 1,
                          convo_id: CHATS_DEMO_SELECTED,
                          ts: CHATS_DEMO_NOW,
                          sender: "agent:alice",
                          type: "text",
                          payload: {
                              body: params.has("richTextChips")
                                  ? "- Fix the compat layer ([#21](matron://item/21)) before Friday."
                                  : params.has("scrollStress")
                                    ? [
                                          "Scroll stress: " + "unbrokenword".repeat(32),
                                          "https://example.com/" + "longpath".repeat(48),
                                          "```js\nconst value = '" + "longcode".repeat(48) + "';\n```",
                                          "| Name | Value | Details |\n| --- | --- | --- |\n| " +
                                              "widecell".repeat(24) +
                                              " | value | details |",
                                      ].join("\n\n")
                                    : params.has("codeOverflow")
                                      ? overflowMarkdown(params.get("codeOverflow")!)
                                      : params.has("linkWrap")
                                        ? LINK_WRAP
                                        : params.has("inlinePills")
                                          ? INLINE_PILLS
                                          : RICH_TEXT,
                              from: "assistant",
                          },
                      },
                  ]
                : sharingCard
                  ? sharingEvents
                  : selected === CHATS_DEMO_SELECTED
                    ? params.has("long")
                        ? longThread()
                        : chatsDemoEvents(params.has("quiet"), params.has("previewImage"), params.has("systemDay"))
                    : [],
        ...(params.has("commandReply")
            ? {
                  events: [
                      { body: "!restart --auto" },
                      { body: "🔄 Restarting this chat...", from: "assistant" },
                      {
                          body: "Claude Code session restarted.\nSession: 12345678...\nWorkdir: /example/demo · 🛡 auto permissions",
                          from: "assistant",
                          notice: { kind: "restart", icon: "🔄", summary: "Claude Code session restarted." },
                      },
                  ].map((payload, i) => ({
                      seq: i + 1,
                      convo_id: selected,
                      ts: CHATS_DEMO_NOW + i * 1000,
                      sender: i === 0 ? `user:${SESSION.username}` : "agent:alice",
                      type: "text",
                      payload,
                  })),
              }
            : {}),
        ...(params.has("olMarkers")
            ? {
                  events: [
                      {
                          seq: 1,
                          convo_id: selected,
                          ts: CHATS_DEMO_NOW,
                          sender: params.get("olMarkers") === "own" ? "user:alice" : "agent:alice",
                          type: "text" as const,
                          payload: { body: ORDERED_LISTS },
                      },
                  ],
              }
            : {}),
        ...(params.has("coordinatorIdentity")
            ? { events: coordinatorIdentityEvents(selected, window.location.origin) }
            : {}),
        ...(params.has("coordinatorQuiet")
            ? { events: coordinatorQuietEvents(selected, SESSION.username, coordinatorQuietVariant) }
            : {}),
        ...(params.has("coordinatorSpawns")
            ? {
                  events: coordinatorSpawnEvents(
                      selected,
                      SESSION.username,
                      params.get("coordinatorSpawns") === "waiting",
                  ),
              }
            : {}),
        pendingMessages: [],
        connection: "online",
        journalPins: params.get("pins") === "0" ? [] : CHATS_DEMO_PINS,
        ...(params.get("toast") === "1"
            ? { feedback: { kind: "archived", id: "fixture-archived", message: "Archived" } }
            : {}),
        // taskBadge=1 adds a needs-you item to the selected chat without opening the Tasks pane.
        inboxItems: taskRows
            ? taskItems.filter((item) => item.state === "open")
            : params.get("taskBadge") === "1"
              ? [...taskItems, { ...taskItems[0], id: "it_demo_badge", num: 45, origin_convo_id: selected }]
              : taskItems,
        // `&status=1` gives the open chat (or, with `&chat=c-coord`, the Coordinator) its session status.
        ...(params.get("status") === "1" && (selected === CHATS_DEMO_SELECTED || selected === CHATS_DEMO_COORDINATOR)
            ? chatsDemoHeaderData(params.get("usage") === "1", params.get("header") === "reference", {
                  ladder: params.has("ladder"),
                  codex: params.has("codex") && selected === CHATS_DEMO_SELECTED,
                  phoneHeader: params.get("phoneHeader"),
              })
            : {}),
        ...(params.get("usage") === "1"
            ? {
                  boxStatuses: {
                      11: {
                          reported_at: CHATS_DEMO_NOW,
                          vitals: { cpu_pct: 34, ram_pct: 62, sampled_at_ms: CHATS_DEMO_NOW },
                          ...(params.has("codex") && {
                              limits: {
                                  as_of: CHATS_DEMO_NOW,
                                  codex: CHATS_DEMO_NOW,
                                  lines: chatsDemoCodexLines(params.get("codex") !== "weekly"),
                              },
                          }),
                          ...(params.has("boxUsage") && {
                              limits: {
                                  as_of: CHATS_DEMO_NOW,
                                  lines: [
                                      {
                                          id: "codex:codex:secondary",
                                          label: "Codex · Weekly",
                                          percent: 41,
                                          resets_at: new Date(CHATS_DEMO_NOW + 2 * 86400000).toISOString(),
                                      },
                                  ],
                              },
                          }),
                      },
                  },
              }
            : {}),
        coordinatorConvoId:
            params.has("coordinator") || params.has("coordinatorQuiet") || params.has("coordinatorSpawns")
                ? selected
                : CHATS_DEMO_COORDINATOR,
        ...(coordinatorPicture
            ? {
                  userSettings: { notices: false, display_mode: fixtureMode, coordinator_avatar: pictureId },
                  approvalKeyLock: false,
                  coordinatorConsent: { enabled: false },
                  coordinatorTransferConsent: { enabled: false },
              }
            : {}),
        ...chatsPartsState(params.get("parts"), selected),
        ...(params.get("browser-confirm") === "1" ? { sessionStatus: { extras: [] } } : {}),
        ...(params.get("tasks") === "1" || params.get("taskList") === "1"
            ? {
                  chatTasks: {
                      open: params.get("tasks") === "1",
                      scope: selected,
                      items:
                          taskState === "empty"
                              ? []
                              : taskState === "loading" || taskState === "failure"
                                ? undefined
                                : taskItems,
                      loading: taskState === "loading",
                      error: taskState === "failure" ? "Items unavailable" : undefined,
                  },
              }
            : {}),
        ...(params.get("connection") === "offline" ? { connection: "offline" as const } : {}),
        ...(params.get("connection") === "reconnecting" ? { connection: "connecting" as const } : {}),
        ...(params.get("tapLink") === "1"
            ? {
                  events: [
                      {
                          seq: 1,
                          convo_id: selected,
                          ts: CHATS_DEMO_NOW,
                          sender: "agent:alice",
                          type: "text",
                          payload: { body: "[Fixture link](#tap-destination)" },
                      },
                  ],
              }
            : {}),
        ...(params.get("blockedLink") === "1"
            ? {
                  events: [
                      {
                          seq: 1,
                          convo_id: selected,
                          ts: CHATS_DEMO_NOW - 1000,
                          sender: "agent:claude",
                          type: "text",
                          payload: { body: "[Blocked fixture](example:blocked)" },
                      },
                  ],
              }
            : {}),
    };
    if (rowStudy) {
        state.conversations = chatsRowStudy();
        state.agents = ROW_STUDY_AGENTS;
        state.agentDevices = ROW_STUDY_AGENTS;
        state.journalPins = [];
        state.inboxItems = chatsRowStudyItems();
        state.newConversationIds = new Set([ROW_STUDY_NEW]);
        if (selected === ROW_STUDY_NEW) {
            const { conversationMissions } = chatsDemoHeaderData(false, false);
            state.conversationMissions = {
                convoId: selected,
                links: conversationMissions.links.map((link) => ({
                    ...link,
                    num: 23,
                    title: "Ops",
                    origin_convo_id: selected,
                })),
            };
        }
    }
    if (params.has("eventRows")) {
        let seq = 0;
        const event = (type: string, payload: JournalEvent["payload"]): JournalEvent => ({
            seq: ++seq,
            ts: CHATS_DEMO_NOW - (20 - seq) * 60_000,
            convo_id: selected,
            sender: "agent:alice",
            type,
            payload,
        });
        const message = (body: string) => event("text", { body, from: "assistant" });
        const notice = (kind: string, summary: string) => event("text", { body: summary, notice: { kind, summary } });
        state.events = [
            message("I’ll run the release checks on box-a."),
            notice("handoff", "Idle 51 min — asked this session to refresh…"),
            notice("compact", "Compacted — context now 3.7k/1m"),
            notice("queue", "Delivered 1 queued message"),
            message("The checks are back. I’ll review the results next."),
            event("memory", { action: "saved", name: "Release checklist" }),
            event("permission_request", { description: "Review the release?", request_id: "review-example" }),
            event("text", { body: "⚠️ Could not deliver your message" }),
        ];
        const variant = params.get("eventRows");
        const health = () => notice("routine", "Routine session-health");
        const queue = () => notice("queue", "Delivered 1 queued message");
        const fail = () => notice("error", "Bash failed");
        const slow = (summary: string, id: string, description?: string, file?: string) =>
            event("text", {
                body: summary,
                notice: { kind: "slow_tool", summary, tool_use_id: id, description, file },
            });
        if (variant === "steps") {
            seq = 0;
            state.events = [
                health(),
                ...[0, 45, 90, 135].map((seconds, i) => ({
                    ...event("tool_output", { command: "check " + i, exit_code: 0 }),
                    ts: CHATS_DEMO_NOW - 180_000 + seconds * 1000,
                })),
                queue(),
            ];
            state.events.at(-1)!.ts = CHATS_DEMO_NOW;
        } else if (variant === "failed") {
            seq = 0;
            state.events = [
                message("I’ll retry the release check."),
                slow("Bash running (2m)", "retry"),
                health(),
                queue(),
                message("The retry is in progress."),
                health(),
                fail(),
                message("I’ll keep going."),
                fail(),
                queue(),
            ];
        } else if (variant === "live" || variant === "expanded") {
            seq = 0;
            const rename = (title: string) => event("mission", { action: "updated", num: 12, title });
            state.events = [
                { ...message("Can you check box-b as well?"), sender: "user:alice" },
                message("I’m checking the release there now."),
                variant === "live"
                    ? slow("Read running (45s)", "read", undefined, "index.js")
                    : slow("Bash running (45s)", "tests", "Running the tests"),
                rename("Draft"),
                health(),
                health(),
                rename("Release review"),
                variant === "live"
                    ? slow("Read STILL running (6m 5s)", "read")
                    : slow("Bash STILL running (6m 5s)", "tests", "Running the tests"),
                notice("steps", "Ran 4 steps · 2 min"),
            ];
            if (variant === "expanded")
                state.events.push(
                    message("The laptop is ready for the next check."),
                    event("memory", { action: "saved", name: "Release checklist" }),
                    message("I’ll keep the checklist handy."),
                    event("permission_request", { description: "Review the release?", request_id: "review-example" }),
                    event("text", { body: "⚠️ Could not deliver your message" }),
                );
            // The harness can deliver a session completion without remounting the disclosure.
            window.addEventListener("fixture-event-finished", () => {
                const next = { ...client.getSnapshot() };
                next.conversations = next.conversations.map((c) =>
                    c.id === selected ? { ...c, session_state: "idle" } : c,
                );
                const fixture = client as unknown as { state: ClientState; emit(): void };
                fixture.state = next;
                fixture.emit();
            });
        }
        if (variant !== "1") {
            const lastSlow = [...state.events]
                .reverse()
                .find((e) => (e.payload.notice as { kind?: string })?.kind === "slow_tool");
            if (lastSlow) {
                const offset = CHATS_DEMO_NOW - lastSlow.ts;
                state.events = state.events.map((e) => ({ ...e, ts: e.ts + offset }));
            }
        }
    }
    if (params.has("sidebarSubagents")) {
        const template = state.conversations.find((conversation) => conversation.id === selected)!;
        const rows = [
            "Parent chat",
            "Next chat",
            "Third chat",
            "Fourth chat",
            "Done helpers",
            "Long metadata",
            "Long metadata with helpers",
            "Review workspace",
            "No preview",
            "Pinned conversation",
            "No text",
            "Documentation implementation compatibility configuration",
        ].map((title, i) => ({
            ...template,
            id: i === 0 ? selected : `sidebar-chat-${i}`,
            title,
            snippet: "Review the notes.",
            created_at: CHATS_DEMO_NOW - (i + 1) * 60000,
            last_ts: CHATS_DEMO_NOW - (i + 1) * 60000,
            unread_count: i === 0 || i === 1 ? 1 : 0,
            session_state: i === 4 || i === 8 ? "done" : i === 0 || i === 5 || i === 6 || i === 7 ? "running" : "idle",
            agent_device_name: "box-a",
        }));
        rows[0].snippet = "↪️ Your assistant will see this after its current step.";
        rows[2].snippet = "⏳ Waiting. Your assistant is busy.";
        rows[3].snippet = "The notes are ready 🎉 for review.";
        rows[4].snippet = "📌 New task: Review the notes";
        const longBox = "box-a-extraordinarily-long-build-and-review-workspace-with-a-very-long-name";
        const longModel = "model-a-extraordinarily-long-experimental-review-model-with-a-very-long-name";
        for (const row of rows.slice(5, 7)) {
            row.agent_device_id = template.agent_device_id! + 100;
            row.agent_device_name = longBox;
            row.unread_count = 1;
            row.snippet = "Review the notes and check the build results before preparing a detailed release checklist.";
        }
        stub.cachedSessionStatus = (id: string) =>
            rows.slice(5, 7).some((row) => row.id === id) ? { model: longModel } : undefined;
        const reviewBox = "box-a-build-and-review-workspace-example-lab";
        rows[7].agent_device_id = template.agent_device_id! + 101;
        rows[7].agent_device_name = reviewBox;
        rows[7].unread_count = 1;
        rows[7].snippet = "Review the notes and check the build results before preparing a detailed release checklist.";
        rows[8].snippet = "";
        rows[10].snippet = "";
        rows[10].unread_count = 1;
        rows[11].unread_count = 1;
        state.conversations = rows;
        state.journalPins = [
            {
                convo_id: rows[9].id,
                label: "Pinned review",
                emoji: "",
                position: 0,
                device_id: null,
                created_at: CHATS_DEMO_NOW,
                updated_at: CHATS_DEMO_NOW,
            },
        ];
        state.agents = [
            { device_id: template.agent_device_id!, name: "box-a" },
            { device_id: template.agent_device_id! + 100, name: longBox },
            { device_id: template.agent_device_id! + 101, name: reviewBox },
        ];
        state.agentDevices = state.agentDevices
            ?.filter((agent) => agent.device_id === template.agent_device_id)
            .map((agent) => ({ ...agent, name: "box-a" }));
        state.inboxItems = [{ ...taskItems[0], origin_convo_id: rows[0].id }];
        state.newConversationIds = new Set([rows[4].id]);
        state.events = [];
        state.collapsedSubagentParentIds = new Set();
        if (params.get("sidebarSubagents") !== "plain") {
            for (const [parent, count] of [
                [rows[0], 10],
                [rows[4], 2],
                [rows[6], 1],
                [rows[7], 3],
                [rows[8], 4],
                [rows[9], 5],
                [rows[10], 6],
                [rows[11], 7],
            ] as const) {
                for (let i = 0; i < count; i++) {
                    state.conversations.push({
                        ...parent,
                        id: `${parent.id}-helper-${i}`,
                        title: `Helper ${i + 1}`,
                        parent_convo_id: parent.id,
                        created_at: parent.created_at + i,
                        unread_count: count === 10 && i === 0 ? 2 : 0,
                        session_state: count === 10 && i === 9 ? "running" : "done",
                    });
                }
            }
        }
    }
    // Header stack comparisons: vary the helper count without changing the transcript or summary.
    if (params.has("headerHelpers")) {
        const parent = state.conversations.find((conversation) => conversation.id === selected)!;
        const names = [
            "Review the notes",
            "Run the tests",
            "Explore the timers",
            "Check the build",
            "Review accessibility",
            "Verify the layout",
            "Check the docs",
            "Review the styles",
            "Test the release",
            "Inspect the logs",
            "Check the fixtures",
            "Verify the results",
        ];
        const count = Math.min(24, Number(params.get("headerHelpers")));
        const titles = Array.from(
            { length: count },
            (_, index) => names[index] ?? `Verify helper ${index + 1} results`,
        );
        for (const [index, title] of titles.entries()) {
            state.conversations.push({
                ...parent,
                id: `fixture-header-helper-${index}`,
                title,
                parent_convo_id: selected,
                created_at: CHATS_DEMO_NOW - 10_000,
                last_ts: CHATS_DEMO_NOW - 2_000,
                session_state: index === 1 ? "running" : "done",
                session_outcome: index === 1 ? null : index === 2 ? "failed" : "completed",
            });
        }
        const pinnedHelper = state.conversations.find((conversation) => conversation.id === "fixture-header-helper-0");
        if (pinnedHelper && params.has("pinHeaderHelper")) {
            state.journalPins = [
                {
                    convo_id: pinnedHelper.id,
                    label: pinnedHelper.title,
                    emoji: "",
                    position: 0,
                    device_id: null,
                    created_at: CHATS_DEMO_NOW,
                    updated_at: CHATS_DEMO_NOW,
                },
                ...(state.journalPins ?? []).map((pin) => ({ ...pin, position: pin.position + 1 })),
            ];
        }
        stub.cachedSessionStatus = (id: string) =>
            id.startsWith("fixture-header-helper-") ? { model: "Sonnet" } : undefined;
        if (params.has("helperLinks")) {
            const helperId = "fixture-header-helper-0";
            const item = { ...taskItems[0], title: "Verify the release notes" };
            const fileText = "Check the summary and confirm the dates.";
            const fileName = "release-notes.txt";
            // Equal-height messages make the chat's reading position comparable across widths.
            state.events = Array.from({ length: 60 }, (_, i) => ({
                convo_id: selected,
                seq: i + 1,
                ts: CHATS_DEMO_NOW + i,
                sender: i % 2 ? "agent:helper" : "user:operator",
                type: "text",
                payload: {
                    body:
                        `Review note ${i + 1}` +
                        (params.has("wrappingNotes")
                            ? " Please compare the time of each reported observation with the projected results of the other observations.".repeat(
                                  (i % 4) + 1,
                              )
                            : ""),
                },
            }));
            stub.conversationEvents = async (id: string): Promise<JournalEvent[]> =>
                id === helperId
                    ? [
                          {
                              convo_id: id,
                              seq: 1,
                              ts: CHATS_DEMO_NOW,
                              sender: "agent:helper",
                              type: "text",
                              payload: {
                                  body: `[Open the release checklist](matron://item/${item.num}) and [read the notes](#files=%2Fexample%2F${fileName}).`,
                              },
                          },
                          {
                              convo_id: id,
                              seq: 2,
                              ts: CHATS_DEMO_NOW + 1,
                              sender: "agent:helper",
                              type: "file",
                              payload: {
                                  blob_ref: "fixture-wakeup-runs.md",
                                  name: "release-summary.md",
                                  content_type: "text/markdown",
                                  size: 128,
                              },
                          },
                      ]
                    : state.events;
            stub.readItem = async (num: number) => (num === item.num ? { item, comments: [] } : null);
            stub.filesApi = () => ({
                fileMeta: async () => ({
                    kind: "file",
                    size: fileText.length,
                    mtime: 0,
                    mime: "text/plain",
                    isText: true,
                }),
                textContent: async () => fileText,
            });
        }
    }
    if (params.has("helperCard")) {
        const parent = state.conversations.find((conversation) => conversation.id === selected)!;
        const childId = "fixture-helper";
        const ts = CHATS_DEMO_NOW - 10000;
        const message = (id: string, seq: number, body: string, sender = "agent:claude"): JournalEvent => ({
            convo_id: id,
            seq,
            ts: ts + seq * 100,
            sender,
            type: "text",
            payload: { body },
        });
        state.conversations.push({
            ...parent,
            id: childId,
            parent_convo_id: selected,
            title: "Review the notes",
            created_at: ts + 200,
            session_state: "done",
            session_outcome: "completed",
            ...(params.has("subagents") ? { last_ts: ts + 3200 } : {}),
        });
        if (params.has("subagents")) {
            for (const [id, title, session_state, session_outcome] of [
                ["fixture-helper-2", "Run the tests", "running", null],
                ["fixture-helper-3", "Explore the timers", "done", "failed"],
            ] as const) {
                state.conversations.push({
                    ...parent,
                    id,
                    title,
                    parent_convo_id: selected,
                    session_state,
                    session_outcome,
                    created_at: ts,
                    last_ts: ts + 8000,
                });
            }
            state.collapsedSubagentParentIds = new Set([selected]);
            stub.cachedSessionStatus = (id: string) =>
                id.startsWith("fixture-helper")
                    ? {
                          model: params.has("mixedHelpers") && id === "fixture-helper-2" ? "gpt-5-codex" : "Sonnet",
                          context: { tokens: 42000, window: 200000, pct: 21 },
                      }
                    : undefined;
        }
        state.events = [
            message(selected, 1, "Review the release", "user:operator"),
            message(selected, 2, "🔀 Subtask: Review the notes"),
            message(selected, 3, "Review finished."),
        ];
        stub.conversationEvents = async (id: string) =>
            id === childId
                ? [
                      message(childId, 4, "📖 Release notes"),
                      ...(params.has("subagents")
                          ? [
                                {
                                    ...message(childId, 5, ""),
                                    type: "tool_output",
                                    payload: { command: "cat release-notes.md", output: "Release notes", exit_code: 0 },
                                } as JournalEvent,
                            ]
                          : []),
                      message(
                          childId,
                          params.has("subagents") ? 6 : 5,
                          "The release notes are complete and ready for review.",
                      ),
                  ]
                : id.startsWith("fixture-helper-")
                  ? [message(id, 4, id.endsWith("2") ? "Running the suite." : "The file was unavailable.")]
                  : state.events;
        stub.refreshConversationTail = async () => false;
    }
    // The same wrapping task list in agent and user messages.
    if (params.has("taskBox") && !params.has("replyCards") && !params.has("itemPanel")) {
        state.events = ["agent:alice", "user:alice"].map((sender, index) => ({
            seq: index + 1,
            convo_id: selected,
            ts: CHATS_DEMO_NOW + index,
            sender,
            type: "text",
            payload: { body: TASK_LIST, from: index ? "user" : "assistant" },
        }));
    }
    // A covering sub-chat, with a real child conversation and a local transcript.
    if (params.get("subchat") === "1") {
        const parent = state.conversations.find((conversation) => conversation.id === selected)!;
        const childId = "fixture-subchat";
        state.conversations.push({ ...parent, id: childId, parent_convo_id: selected, title: "Review the notes" });
        state.subChatPane = { parentId: selected, childId };
        stub.conversationEvents = async (id: string) =>
            id === childId
                ? [
                      {
                          seq: 1,
                          convo_id: childId,
                          ts: CHATS_DEMO_NOW,
                          sender: "agent:alice",
                          type: "text",
                          payload: { body: params.has("taskBox") ? TASK_LIST : "Review complete." },
                      },
                  ]
                : state.events;
    }
    // Opt-in live turn, started by the browser check after the initial layout settles.
    if (params.has("stream")) {
        const events: JournalEvent[] = Array.from({ length: 64 }, (_, index) => ({
            seq: index + 1,
            convo_id: selected,
            ts: CHATS_DEMO_NOW - (64 - index) * 1000,
            sender: index % 2 ? "agent:ash" : "user:alice",
            type: "text",
            payload: { body: index % 2 ? "The example is ready for review." : "Please check the next example." },
        }));
        state.events = [...events];
        document.addEventListener(
            "fixture-stream",
            () => {
                let tick = 0;
                let text = "";
                const timer = setInterval(() => {
                    tick++;
                    events.push({
                        seq: events.length + 1,
                        convo_id: selected,
                        ts: CHATS_DEMO_NOW + tick * 100,
                        sender: "agent:ash",
                        type: "tool_output",
                        payload: { command: `Check example ${tick}`, exit_code: 0, snippet: "Passed" },
                    });
                    text += "The next example has passed the review. ";
                    (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                        events: [...events],
                        textStreams: { "example-stream": text },
                    });
                    document.documentElement.dataset.streamTick = String(tick);
                    if (tick === 60) clearInterval(timer);
                }, 100);
            },
            { once: true },
        );
    }
    // Opt-in send fixture: a long chat whose composer appends the sent message, and a reply on demand.
    const copySpot = params.get("copySpot");
    if (params.has("stay") || docsHome || copySpot !== null) {
        const events: JournalEvent[] = docsHome
            ? [...state.events]
            : Array.from({ length: 64 }, (_, index) => ({
                  seq: index + 1,
                  convo_id: selected,
                  ts: CHATS_DEMO_NOW - (64 - index) * 1000,
                  sender: index % 2 ? "agent:ash" : "user:alice",
                  type: "text",
                  payload: { body: index % 2 ? "The example is ready for review." : "Please check the next example." },
              }));
        const patch = (changes: Partial<ClientState>): void =>
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch(changes);
        const append = (sender: string, body: string): void => {
            events.push({
                seq: events.length + 1,
                convo_id: selected,
                ts: CHATS_DEMO_NOW + events.length * 1000,
                sender,
                type: "text",
                payload: { body },
            });
        };
        if (copySpot !== null) {
            const sender = params.has("copySpotSender") ? "user:alice" : "agent:ash";
            append(sender, "I checked the example against the notes.");
            append("agent:ash", copySpot);
        }
        state.events = [...events];
        stub.loadSettings = async () => undefined;
        stub.accountEmail = async () => ({ email: null });
        stub.sendMessage = async (body: string) => {
            const sendAfterSeq = Math.max(...events.map((event) => event.seq));
            append("user:alice", body);
            patch({
                events: [...events],
                sendTick: client.getSnapshot().sendTick + 1,
                sendAfterSeq,
                ...(params.get("stay") === "thinking" && { activity: { state: "thinking" } }),
            });
            return true;
        };
        document.addEventListener("fixture-reply", () => {
            append("agent:ash", "Checked. The next example passes.");
            patch({ events: [...events] });
        });
    }
    // Delayed history delivery for the post-jump scroll check.
    if (params.has("scrollResize")) {
        const makeEvent = (seq: number): JournalEvent => ({
            seq,
            convo_id: selected,
            ts: CHATS_DEMO_NOW + seq * 1000,
            sender: seq % 2 ? "agent:ash" : "user:alice",
            type: "text",
            payload: { body: "The example is ready for review." },
        });
        state.events = Array.from({ length: 64 }, (_, index) => makeEvent(index + 10));
        state.hasOlderHistory = params.has("delayedHistory");
        const patch = (changes: Partial<ClientState>): void =>
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch(changes);
        stub.loadOlderHistory = async () => {
            patch({ loadingHistory: true });
            document.addEventListener(
                "fixture-history",
                () => {
                    patch({
                        events: [...[6, 7, 8, 9].map(makeEvent), ...state.events],
                        loadingHistory: false,
                        hasOlderHistory: false,
                    });
                },
                { once: true },
            );
        };
    }
    if (secretState) state.config = { secret_viewer_origins: [secretOrigin] };
    if (params.has("itemPanel") || params.has("replyCards") || params.get("parts") === "lane") {
        state.conversations = state.conversations.map((conversation) =>
            conversation.id === selected
                ? { ...conversation, title: "Example release", session_state: "idle", snippet: "Ready for review" }
                : conversation,
        );
        state.agents = state.agents.map((agent) => (agent.device_id === 11 ? { ...agent, name: "box-a" } : agent));
        const lane = params.get("parts") === "lane";
        if (lane) {
            state.textStreams = {
                "example-stream": "The next example has passed the review. ".repeat(14),
            };
            const parent = state.conversations.find((conversation) => conversation.id === selected)!;
            state.conversations.push({
                ...parent,
                id: "example-helper",
                parent_convo_id: selected,
                title: "Review the notes",
                snippet: "The notes are ready.",
                created_at: CHATS_DEMO_NOW + 904,
                session_state: "done",
                session_outcome: "completed",
            });
        }
        const mode = lane ? "long" : params.get("replyCards");
        const approvalFollowUp = params.has("approval-follow-up");
        const item = {
            ...chatsDemoItems()[0],
            ...(approvalFollowUp
                ? { labels: ["consent"], actions: ["Approve", "Decline"], recommended_action: "Approve" }
                : {}),
            ...(params.has("taskBox") ? { body: TASK_LIST } : {}),
            ...(mode === "closed" ? { state: "closed" as const, resolution: "answered" as const, awaiting: null } : {}),
            title:
                mode === "long"
                    ? "Review the example release and verify the remaining checklist"
                    : "Review the example release",
        };
        const comment = {
            id: "example-comment",
            item_id: item.id,
            author: "agent" as const,
            device_id: 1,
            kind: "comment" as const,
            body: params.has("commentRefs")
                ? COMMENT_REFS
                : params.has("taskBox")
                  ? TASK_LIST
                  : params.has("linkWrap")
                    ? LINK_WRAP
                    : mode === "headings"
                      ? "The example release is ready for review. ".repeat(5) +
                        "\n\n## What it confirms:\n\n- The checks passed.\n- " +
                        "The remaining checklist is ready. ".repeat(25)
                      : mode === "long"
                        ? "The example release is ready for review. ".repeat(25)
                        : "The example release is ready. Shall we proceed?",
            attachments:
                mode === "images"
                    ? [1, 2, 3].map((i) => ({
                          blob_ref: `fixture-landscape-360-320-${i}`,
                          name: `Study ${i}.png`,
                          mime: "image/png",
                          size: 84000,
                          width: 360,
                          height: 320,
                      }))
                    : mode === "tables"
                      ? [
                            {
                                blob_ref: "fixture-item-table.tsv",
                                name: "table.tsv",
                                mime: "text/tab-separated-values",
                                size: 100,
                            },
                        ]
                      : [],
            created_at: CHATS_DEMO_NOW,
            actions: ["Approve", "Wait"],
            recommended_action: approvalFollowUp ? "Wait" : params.has("recommend") ? "Approve" : null,
            chosen_action: mode === "answered" || params.has("chosen") ? "Approve" : null,
            retired: params.has("chosen"),
        };
        client.readItem = async (num) => {
            if (secretState) return { item: { ...taskItems[0], num }, comments: [] };
            if (!params.has("itemPanel") || num === item.num) return { item, comments: [comment] };
            const id = `example-item-${num}`;
            return {
                item: {
                    ...item,
                    id,
                    num,
                    title: ITEM_REF_TITLES[num] ?? "Example item",
                    mission_num: 12,
                    origin_convo_id: selected,
                    origin_convo_title: "Example release",
                },
                comments: [
                    {
                        ...comment,
                        id: `example-comment-${num}`,
                        item_id: id,
                        body: params.has("commentRefs")
                            ? COMMENT_REFS
                            : params.has("linkWrap")
                              ? LINK_WRAP
                              : "The example checklist is ready. Shall we proceed?",
                    },
                ],
            };
        };
        state.events =
            mode === "milestone"
                ? [
                      {
                          seq: 1,
                          ts: CHATS_DEMO_NOW,
                          convo_id: selected,
                          sender: "agent:alice",
                          type: "milestone",
                          payload: {
                              num: 42,
                              mission_num: 10,
                              kind: "progress",
                              title: "Report checked against benchmarks",
                              body: "The data confirms the results.",
                              mission_title: "Example release",
                          },
                      },
                  ]
                : [
                      ...(lane ? state.events : []),
                      ...(lane
                          ? [
                                { ...sharingEvents[0], seq: 1500, ts: CHATS_DEMO_NOW + 1500 },
                                {
                                    ...sharingEvents[0],
                                    seq: 1501,
                                    ts: CHATS_DEMO_NOW + 1501,
                                    payload: {
                                        kind: "person_room",
                                        direction: "in",
                                        room_link_id: "pr_fixture",
                                        person: { name: "bob" },
                                        topic: "Example review",
                                    },
                                },
                            ]
                          : []),
                      {
                          seq: lane ? 2000 : 1,
                          ts: CHATS_DEMO_NOW + (lane ? 2000 : 0),
                          convo_id: selected,
                          sender: "agent:alice",
                          type: "item",
                          payload: {
                              action: "commented",
                              by: "agent",
                              num: item.num,
                              item_id: item.id,
                              kind: item.kind,
                              title: item.title,
                              comment,
                          },
                      },
                      ...(lane
                          ? [
                                {
                                    seq: 2001,
                                    ts: CHATS_DEMO_NOW + 2001,
                                    convo_id: selected,
                                    sender: "user:alice",
                                    type: "item",
                                    payload: {
                                        action: "commented",
                                        by: "user",
                                        num: item.num,
                                        item_id: item.id,
                                        kind: item.kind,
                                        title: item.title,
                                        comment: { body: "Approved", chosen_action: "Approve" },
                                    },
                                },
                            ]
                          : []),
                  ];
    }
    if (params.has("chatFix")) {
        const sample = params.get("chatFix");
        const ts = Date.parse("2026-06-10T13:27:00Z");
        const item = { ...chatsDemoItems()[0], title: "Review the release notes", awaiting: "user" as const };
        const comment = {
            id: "sample-comment",
            item_id: item.id,
            author: "agent" as const,
            device_id: 1,
            kind: "comment" as const,
            body: "The updated release notes are ready for review.",
            created_at: ts,
            attachments: [],
        };
        client.readItem = async () => ({ item, comments: [comment] });
        const event = (seq: number, type: string, payload: JournalEvent["payload"], sender = "agent:alice") => ({
            seq,
            ts: ts + seq * 1000,
            convo_id: selected,
            sender,
            type,
            payload,
        });
        const marker = {
            num: item.num,
            item_id: item.id,
            title: item.title,
            kind: item.kind,
            awaiting: item.awaiting,
            by: "agent",
        };
        state.coordinatorConvoId = selected;
        state.conversations = state.conversations.map((conversation) =>
            conversation.id === selected
                ? { ...conversation, title: "Coordinator", session_state: "idle" }
                : conversation,
        );
        state.events =
            sample === "cards" || sample === "body"
                ? [
                      event(1, "item", { ...marker, action: "reopened" }),
                      ...(sample === "cards" ? [event(2, "item", { ...marker, action: "commented", comment })] : []),
                  ]
                : [
                      event(1, "text", { body: "Can you check the notes?", from: "user" }, "user:" + SESSION.username),
                      event(2, "text", { body: "I checked the release notes.", from: "assistant" }),
                      event(3, "text", { body: "The examples are ready to review.", from: "assistant" }),
                      event(4, "memory", { action: "saved", name: "Release review summary" }),
                  ];
    }
    if (params.has("itemLinkAny")) {
        state.events = [
            {
                seq: 1,
                ts: CHATS_DEMO_NOW,
                convo_id: selected,
                sender: "agent:alice",
                type: "text",
                payload: {
                    body: "Review [#12](matron://item/12) before the release. [#99](matron://item/99) is no longer available.",
                    from: "assistant",
                },
            },
        ];
        client.readItem = async () => {
            throw new JournalApiError("Not found", 404, "not_found");
        };
        client.loadMission = async (num) => {
            if (Number(num) !== 12) return;
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                trackerMission: {
                    mission: {
                        id: "mission_12",
                        num: 12,
                        state: "open",
                        title: "Release readiness",
                        body: "Review the checklist and confirm the release is ready.",
                        close_summary: null,
                        closed_by: null,
                        closed_over_open_items: 0,
                        origin_convo_id: selected,
                        created_by: "agent",
                        created_at: CHATS_DEMO_NOW,
                        updated_at: CHATS_DEMO_NOW,
                        last_milestone_at: null,
                        closed_at: null,
                        open_items: 0,
                        needs_you: 0,
                        conversations: 0,
                        milestones: 0,
                        last_milestone: null,
                    },
                    milestones: [],
                    items: [],
                    conversations: [],
                },
            });
        };
    }
    if (params.has("itemPanel")) {
        const reply = state.events[0];
        state.events = [
            ...Array.from({ length: 18 }, (_, i): JournalEvent => ({
                seq: i + 1,
                ts: CHATS_DEMO_NOW + i,
                convo_id: selected,
                sender: "agent:alice",
                type: "text",
                payload: { body: "Example review note " + (i + 1), from: "assistant" },
            })),
            {
                seq: 19,
                ts: CHATS_DEMO_NOW + 19,
                convo_id: selected,
                sender: "agent:alice",
                type: "file",
                payload: {
                    blob_ref: "fixture-wide-timeline.svg",
                    name: "timeline-wide.svg",
                    content_type: "image/svg+xml",
                    size: 5200,
                },
            },
            { ...reply, seq: 20, ts: CHATS_DEMO_NOW + 20 },
            { ...itemRefsEvent(selected), seq: 21, ts: CHATS_DEMO_NOW + 21 },
            {
                seq: 22,
                ts: CHATS_DEMO_NOW + 22,
                convo_id: selected,
                sender: "agent:alice",
                type: "text",
                payload: { body: "See matron://item/24 for details.", from: "assistant" },
            },
        ];
    }
    if (params.get("parts") === "lane") {
        const reply = state.events.find((event) => event.seq === 2000)!;
        const queue = state.events.find((event) => event.type === "prompt" && event.payload.kind === "queued_release")!;
        const message = (seq: number, body: string, model?: string): JournalEvent => ({
            seq,
            ts: CHATS_DEMO_NOW + seq,
            convo_id: selected,
            sender: "agent:alice",
            type: "text",
            payload: { body, from: "assistant", ...(model ? { model } : {}) },
        });
        state.events.push(
            {
                ...message(2999, "Please review the example."),
                sender: "user:alice",
                payload: { body: "Please review the example.", from: "user" },
            },
            {
                ...reply,
                seq: 3000,
                ts: CHATS_DEMO_NOW + 3000,
                sender: "user:alice",
                payload: {
                    ...reply.payload,
                    by: "user",
                    comment: {
                        ...(reply.payload.comment as object),
                        id: "example-user-comment",
                        author: "user",
                        body: "Ready",
                        actions: [],
                    },
                },
            },
            { ...reply, seq: 3001, ts: CHATS_DEMO_NOW + 3001 },
            { ...queue, seq: 3002, ts: CHATS_DEMO_NOW + 3002 },
            message(3003, "The example release is ready for review. ".repeat(24)),
            message(
                3004,
                "Review the notes:\n\n- " +
                    "Check the example notes and record the results. ".repeat(8) +
                    "\n- Confirm the summary.\n\n1. " +
                    "Review the examples. ".repeat(12) +
                    "\n2. Record the results.\n\nThe notes are ready.",
            ),
            message(3005, "All ready."),
            {
                ...message(3099, "Please review the notes."),
                sender: "user:alice",
                payload: { body: "Please review the notes.", from: "user" },
            },
            message(3100, "alice: Starting the review.", "claude-fable-5"),
            {
                ...reply,
                seq: 3101,
                ts: CHATS_DEMO_NOW + 3101,
                sender: "agent:bob",
                payload: {
                    ...reply.payload,
                    comment: {
                        ...(reply.payload.comment as object),
                        id: "example-run-comment",
                        body: "The notes are ready.",
                    },
                },
            },
            {
                ...reply,
                seq: 3102,
                ts: CHATS_DEMO_NOW + 3102,
                sender: "user:alice",
                payload: { ...reply.payload, by: "user", comment: { body: "Approved", chosen_action: "Approve" } },
            },
            { ...queue, seq: 3103, ts: CHATS_DEMO_NOW + 3103, sender: "agent:bob" },
            {
                ...message(3104, ""),
                type: "tool_output",
                sender: "agent:bob",
                payload: { command: "Check example", exit_code: 0, snippet: "Passed" },
            },
            message(3105, "alice: Review complete.", "claude-fable-5"),
            { ...message(3106, "bob: Notes confirmed.", "claude-opus-5-5"), sender: "agent:bob" },
            message(3107, "alice: Thanks for checking."),
            {
                ...message(3108, "Please record the results."),
                sender: "user:alice",
                payload: { body: "Please record the results.", from: "user" },
            },
            { ...message(3109, "alice: Results recorded."), sender: "agent:box-a" },
        );
        // `&laneRoom`: a room of the user's own agents, two of them on the same model.
        // `&laneWork`: an agent at work and writing, before the turn's first message has landed.
        if (params.has("laneRoom") || params.has("laneWork")) {
            const model = "claude-opus-5-6";
            const longBox = "agent:build-box-for-the-nightly-release-checks-and-reports";
            state.events = params.has("laneRoom")
                ? [
                      message(1, "The notes are ready for review.", model),
                      { ...message(2, "Thanks. I’ll check them now.", model), sender: "agent:bob" },
                      { ...message(3, "The nightly checks pass.", model), sender: longBox },
                      { ...message(4, "Then the release can go out.", "gpt-5.6-sol"), sender: "agent:bob" },
                  ]
                : [
                      message(1, "The notes are ready for review.", model),
                      { ...message(2, "Please run the checks."), sender: "user:alice" },
                      {
                          ...message(3, ""),
                          type: "tool_output",
                          payload: { command: "Check example", exit_code: 0, snippet: "Passed" },
                      },
                  ];
            if (params.has("laneRoom")) {
                state.textStreams = {};
                state.conversations = state.conversations.map((convo) =>
                    convo.id === selected ? { ...convo, participant_convos: [selected, "room-bob"] } : convo,
                );
            } else state.textStreams = { lane: "The checks pass so far." };
        }
    }
    if (composerState !== null) {
        const session_state = composerState === "working" ? "running" : "idle";
        state.conversations = state.conversations.map((convo) =>
            convo.id === selected || convo.id === state.subChatPane?.childId ? { ...convo, session_state } : convo,
        );
        if (state.events.length === 0) {
            state.events = [
                {
                    seq: 1,
                    convo_id: selected,
                    ts: CHATS_DEMO_NOW,
                    sender: "agent:alice",
                    type: "text",
                    payload: { body: "The notes are ready for review." },
                },
            ];
        }
    }
    if (secretState && params.has("secret-child")) {
        const parent = state.conversations.find((conversation) => conversation.id === selected)!;
        const id = "fixture-secret-child";
        state.conversations.push({ ...parent, id, parent_convo_id: selected, title: "Verify incoming events" });
        state.selectedConversationId = id;
        state.events = state.events.map((event) => ({ ...event, convo_id: id }));
        taskItems[0].origin_convo_id = id;
    }
    const requestsCase = params.get("quietreq");
    if (requestsCase) coordinatorRequestsFixture(client, state, selected, requestsCase);
    if (params.has("harmony")) (params.get("harmony") === "work" ? harmonyWork : harmonyChat)(state, selected);
    // The Chats entry's number, and a For you count of any size to measure it against.
    const chatsUnread = params.get("chatsUnread");
    if (chatsUnread) state.peopleChatUnread = Number(chatsUnread);
    const forYou = params.get("forYou");
    if (forYou) {
        state.inboxItems = Array.from({ length: Number(forYou) }, (_, index) => ({
            ...taskItems[0],
            id: `fixture-for-you-${index}`,
            state: "open" as const,
            awaiting: "user" as const,
        }));
    }
    const peopleChat = params.get("peopleChat");
    if (peopleChat) {
        if (peopleChat.startsWith("session-")) peopleSessionFixture(client, state, peopleChat);
        else peopleChatFixture(state, peopleChat, params.has("list"));
        if (["open", "cards", "start", "no-contacts"].includes(peopleChat)) {
            const setState = (value: Partial<ClientState>): void =>
                (client as unknown as { patch(value: Partial<ClientState>): void }).patch(value);
            client.listContacts = async () =>
                peopleChat === "no-contacts"
                    ? []
                    : [
                          { id: "ct_sam", address: "sam@north.test", peer_user: "Sam", state: "active" },
                          { id: "ct_priya", address: "priya@harbor.test", peer_user: "Priya", state: "active" },
                      ];
            client.listContactInvites = async () => [];
            if (peopleChat === "start") {
                client.selectConversation = async (id) => {
                    document.documentElement.dataset.peopleOpened = id;
                    if (state.conversations.some((row) => row.id === id))
                        setState({ selectedConversationId: id, trackerView: undefined });
                };
            }
            if (peopleChat === "cards") {
                const cards = peopleChatCards();
                state.inboxItems = cards;
                if (params.get("look.for-you") === "new") state.trackerView = { open: true, view: "inbox" };
                for (const [index, item] of cards.entries())
                    state.events.push({
                        seq: 100 + index,
                        ts: CHATS_DEMO_NOW + index,
                        convo_id: item.origin_convo_id,
                        sender: "journal",
                        type: "item",
                        payload: {
                            item_id: item.id,
                            num: item.num,
                            kind: item.kind,
                            consent: item.consent,
                            title: item.title,
                            action: "created",
                        },
                    });
                client.readItem = async (num) => {
                    const item = cards.find((row) => row.num === num);
                    return item ? { item, comments: [] } : null;
                };
                client.tapItem = async ({ label }) => {
                    document.documentElement.dataset.peopleCardAction = label;
                    return true;
                };
            }
        }
        if (peopleChat === "open") {
            const setConnection = (connection: ClientState["connection"]): void =>
                (client as unknown as { patch(value: Partial<ClientState>): void }).patch({ connection });
            window.addEventListener("offline", () => setConnection("offline"));
            window.addEventListener("online", () => setConnection("online"));
        }
    }
    const fixtureDocs = homeDocs(
        selected,
        CHATS_DEMO_NOW,
        docsMode === "failed",
        !!googleMode || editMode,
        googleMode ? googleVersion(googleMode) : editMode ? (docsShareMode !== "edit-shared" ? 6 : 7) : undefined,
        editMode
            ? params.has("edit-page")
                ? () =>
                      // A page of the check's own, or the launch plan with or without its title.
                      ({ "": launchPlan, untitled: launchPlan.replace(/^# .+\n+/, "") })[params.get("edit-page")!] ??
                      params.get("edit-page")!
                : proposalEditMarkdown
            : undefined,
        params.has("edit-page") ? "Launch plan" : undefined,
    );
    if (editMode) state.conversations = state.conversations.map((chat) => ({ ...chat, agent_kind: "claude" }));
    if (docsShareMode && state.session) {
        state.session = {
            ...state.session,
            username:
                docsShareMode.startsWith("received") || docsShareMode === "edit-received-card"
                    ? "Priya"
                    : editMode
                      ? "Sam"
                      : "Alex",
        };
        Object.assign(
            state,
            googleMode
                ? installGoogleShare(
                      client,
                      state.session,
                      googleMode,
                      selected,
                      CHATS_DEMO_NOW,
                      fixtureDocs.setProposalVersion,
                  )
                : installDocsShare(
                      client,
                      state.session,
                      docsShareMode,
                      CHATS_DEMO_NOW,
                      editMode ? fixtureDocs : undefined,
                  ),
        );
    }
    if (looks) nameChats(client, state, looks);
    (client as unknown as { state: ClientState }).state = state;
    if (params.has("menu-portal")) {
        const record = (action: string): void => {
            document.documentElement.dataset.menuAction = action;
        };
        client.sendMessage = async (body, id) => {
            record(body + ":" + (id ?? selected));
            return true;
        };
        client.selectConversation = async (id) => {
            record("select:" + id);
        };
        client.removePin = async (id) => {
            record("unpin:" + id);
        };
        // Simulate the journal's read acknowledgement for a row that already has unread events.
        const markRead = client.markConversationRead.bind(client);
        client.markConversationRead = (id) => {
            const saved = markRead(id);
            if (saved) {
                const conversations = client
                    .getSnapshot()
                    .conversations.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c));
                (client as unknown as { patch(p: Partial<ClientState>): void }).patch({ conversations });
            }
            return saved;
        };
        const notifier = notificationsFor(client);
        notifier.setConvoLevel = async (_id, level) => record("level:" + level);
        notifier.muteConvo = async (_id, duration) => record("mute:" + duration);
        notifier.unmuteConvo = async () => record("unmute");
    }
    if (params.has("menu-notifications")) {
        const notifier = notificationsFor(client) as unknown as {
            view: unknown;
            emitSettings(): void;
            loadSettings(): Promise<void>;
        };
        notifier.loadSettings = async () => {
            notifier.view = {
                mode: "all",
                events: {},
                device_level: "all",
                convos: params.has("menu-muted")
                    ? [{ convo_id: selected, level: null, mute_until: Date.now() + 3600000 }]
                    : [],
            };
            notifier.emitSettings();
        };
    }
    const container = document.getElementById("matron");
    if (!container) throw new Error("design container missing");
    createRoot(container).render(
        <VoiceReviewContext.Provider
            value={params.has("voiceReview") ? params.get("voiceReview") === "1" : VOICE_REVIEW_DEFAULT}
        >
            {docsHome ? (
                <DocsSourceContext.Provider
                    value={{
                        source: fixtureDocs.source,
                        cardDocId: fixtureDocs.cardDocId,
                        confirmDelete: docsMode === "confirm",
                        enabled: true,
                    }}
                >
                    <MatronApp client={client} />
                </DocsSourceContext.Provider>
            ) : (
                <MatronApp client={client} />
            )}
        </VoiceReviewContext.Provider>,
    );
}

function chatsPartsState(parts: string | null, convoId: string): Partial<ClientState> {
    const now = CHATS_DEMO_NOW;
    if (parts === "sent") {
        const event = (seq: number, sender: string, body: string, localId?: string): JournalEvent => ({
            seq,
            convo_id: convoId,
            ts: now + seq * 1000,
            sender,
            type: "text",
            payload: { body, ...(localId ? { local_id: localId } : {}) },
        });
        return {
            session: { ...SESSION, username: "alice" },
            events: [
                event(1, "user:alice", "Earlier imported message"),
                event(2, "user:alice", "First fixture message", "sent-one"),
                event(3, "user:alice", "Second fixture message", "sent-two"),
                event(6, "user:alice", "Sent on an earlier visit", "earlier-visit"),
                event(4, "agent:bob", "Both messages received", "agent-one"),
                event(5, "user:bob", "Another reader's message", "other-one"),
            ],
            connection: params.has("offline") ? "offline" : "online",
            pendingMessages: [
                { localId: "pending-one", convoId, body: "Still on this device", createdAt: now + 6000 },
                {
                    localId: "failed-one",
                    convoId,
                    kind: "file",
                    body: "",
                    filename: "example.txt",
                    createdAt: now + 7000,
                    attachState: "error",
                    errorKind: "send_failed",
                    canRetry: true,
                },
            ],
        };
    }
    if (parts === "steps") {
        const working = params.get("steps") === "working";
        const failed = params.get("steps") === "fail";
        const event = (seq: number, type: string, payload: JournalEvent["payload"], self = false): JournalEvent => ({
            seq,
            ts: now - 30000 + seq * 2000,
            convo_id: convoId,
            sender: self ? "user:alice" : "agent:bob",
            type,
            payload,
        });
        if (params.get("steps") === "gap") {
            // Three agent turns that open with a steps row, a media card and a bubble: the gap
            // under each sender line must be the same.
            const later = (e: JournalEvent, minutes: number): JournalEvent => ({ ...e, ts: e.ts + minutes * 60000 });
            return {
                events: [
                    event(1, "text", { body: "Please inspect the example package.", from: "user" }, true),
                    event(3, "tool_output", { command: "rg sample", exit_code: 0 }),
                    event(4, "tool_output", { command: "cat example.txt", exit_code: 0 }),
                    later(
                        event(5, "image", {
                            blob_ref: "fixture-landscape-640-480-1",
                            dims: { width: 640, height: 480 },
                            content_type: "image/svg+xml",
                        }),
                        3,
                    ),
                    later(event(6, "text", { body: "The sample inspection is complete.", from: "assistant" }), 6),
                ],
            };
        }
        return {
            events: [
                event(1, "text", { body: "Please inspect the example package.", from: "user" }, true),
                event(2, "text", { body: "I will inspect the sample files.", from: "assistant" }),
                event(3, "tool_output", { command: "rg sample", exit_code: 0 }),
                event(4, "tool_output", { command: "cat example.txt", exit_code: 0 }),
                event(5, "tool_output", { command: "cat notes.txt", exit_code: 0 }),
                event(6, "tool_output", { command: "node example.js", exit_code: failed ? 1 : 0 }),
                ...(!working
                    ? [event(7, "text", { body: "The sample inspection is complete.", from: "assistant" })]
                    : []),
            ],
            activity: working ? { state: "tool", detail: "node verify.js" } : undefined,
        };
    }
    if (parts === "lane") {
        const timeline = chatsPartsState("timeline", convoId);
        const cards = chatsPartsState("cards", convoId);
        const message = (seq: number, body: string, self = false): JournalEvent => ({
            seq,
            ts: now + seq,
            convo_id: convoId,
            sender: self ? "user:alice" : "agent:alice",
            type: "text",
            payload: { body, from: self ? "user" : "assistant" },
        });
        return {
            ...timeline,
            events: [
                ...(timeline.events ?? []),
                ...(cards.events ?? []).filter((event) => event.seq > 100),
                ...mediaPartsEvents(now, convoId).map((event, index) => ({
                    ...event,
                    seq: 900 + index,
                    ts: now + 900 + index,
                })),
                {
                    ...message(950, "The example review is ready."),
                    payload: {
                        body: "The example review is ready.",
                        notice: { kind: "room_message", icon: "💬", summary: "bob: The example review is ready." },
                    },
                },
                message(951, "Bare prose starts at the same text edge."),
                message(
                    952,
                    "List alignment example:\n\n- " +
                        "The review checklist should remain easy to scan when a long item wraps onto another line. ".repeat(
                            4,
                        ) +
                        "\n  - Nested checklist item\n- A short item\n\n" +
                        "1. " +
                        "The numbered checklist uses the same hanging indent for every line of its description. ".repeat(
                            4,
                        ) +
                        "\n2. A second numbered item",
                ),
                message(
                    953,
                    "Long numbered list:\n\n" +
                        Array.from({ length: 12 }, (_, i) => `${i + 1}. Example step ${i + 1}`).join("\n"),
                ),
                message(1000, "Short example", true),
                message(1001, "Please review the example release and report the results. ".repeat(14), true),
                message(
                    1002,
                    "The example release is ready. ".repeat(40) +
                        "\n\n" +
                        RICH_TEXT +
                        "\n\n| Name | Status |\n| --- | --- |\n| alice | Ready |" +
                        "\n\n| " +
                        Array.from({ length: 16 }, (_, i) => "Verification stage " + (i + 1)).join(" | ") +
                        " |\n| " +
                        Array(16).fill("---").join(" | ") +
                        " |\n| " +
                        Array(16).fill("Ready for review").join(" | ") +
                        " |",
                ),
            ],
        };
    }
    if (parts === "timeline")
        return {
            events: [...timelinePartsEvents(now, convoId), itemRefsEvent(convoId)],
            toolStreams: { [timelinePartsToolStream.messageRef]: timelinePartsToolStream },
            sessionStatus: { context: timelinePartsContext },
        };
    if (parts === "permissions") {
        const command = 'printf "%s\\n" "' + "example-".repeat(12) + 'report"';
        const tools = [
            ["Read", '{"file_path":"docs/release-notes.md"}'],
            ["mcp__Work_Calendar__list_calendars", '{"pageSize":1}'],
            ["Bash", command],
            ["Glob", "{}"],
            ["Bash", "[ ]"],
        ];
        if (params.has("permissionTargets")) {
            tools.push(
                ["Read", JSON.stringify({ file_path: "docs/" + "unbroken".repeat(12) + ".md" })],
                ["Read", JSON.stringify({ file_path: "docs/no\rtes.md", limit: 10 })],
                ["Grep", JSON.stringify({ pattern: "release.*", path: "docs" })],
                ["Grep", JSON.stringify({ pattern: "release.*", path: "docs", type: "md" })],
            );
        }
        return {
            events: tools.map(([tool, input], index) => ({
                seq: index + 1,
                ts: now + index,
                convo_id: convoId,
                sender: "agent:alice",
                type: "prompt",
                payload: {
                    question: `Permission: Assistant wants to run ${tool}\n${
                        tool === "Read" && params.has("permissionProse") ? "Please approve this read." : input
                    }`,
                    permission: { tool, input },
                    options: [
                        { label: "Allow once", value: `perm:01234567-89ab-cdef-0123-456789abcde${index}:allow` },
                        { label: "Deny", value: `perm:01234567-89ab-cdef-0123-456789abcde${index}:deny` },
                    ],
                },
            })),
        };
    }
    if (parts === "cards") {
        const events = timelinePartsEvents(now, convoId).filter((e) => e.type === "permission_request");
        let seq = 100;
        const event = (type: string, payload: JournalEvent["payload"]): JournalEvent => ({
            seq: ++seq,
            ts: now + seq,
            convo_id: convoId,
            sender: "agent:alice",
            type,
            payload,
        });
        events.push(
            event("permission_request", { description: "Read the example folder?" }),
            event("prompt", { question: "Continue reviewing the examples?", options: ["Yes", "No"] }),
            event("permission_request", {
                kind: "agent_chat",
                request: "join",
                room_id: "example-join",
                from_device_id: 1,
                target_device_id: 2,
                from_name: "alice",
                to_name: "bob",
                topic: "Example review",
            }),
            ...["question", "decision", "notice", "task"].map((kind, i) =>
                event("item", {
                    item_id: "example-item-" + i,
                    num: i + 1,
                    kind,
                    title: "Review example " + kind,
                    action: "created",
                    awaiting: "user",
                }),
            ),
            event("item", {
                item_id: "example-handover",
                num: 5,
                kind: "decision",
                consent: "handover",
                title: "Review the example handover",
                action: "created",
                awaiting: "user",
            }),
        );
        const settled = event("permission_request", { description: "Read the example notes?" });
        events.push(settled, event("prompt_reply", { target_seq: settled.seq, choice: "Allow" }));
        return { events };
    }
    if (parts === "filecards")
        return {
            events: [
                ...["plan.docx", "bundle.zip", "notes.md", "budget.csv", "budget-large.csv"].map((name, index) => ({
                    type: "file",
                    seq: index + 1,
                    convo_id: convoId,
                    sender: "agent:bob",
                    ts: now + index * 1000,
                    payload: {
                        blob_ref: `fixture-${name}`,
                        name,
                        size: name === "budget-large.csv" ? 300_000 : 3000,
                        ...(name === "notes.md" ? { caption: "Random pick: docs/notes.md" } : {}),
                    },
                })),
                {
                    type: "text",
                    seq: 6,
                    convo_id: convoId,
                    sender: "agent:bob",
                    ts: now + 6000,
                    payload: { body: "Random pick: docs/notes.md" },
                },
            ],
        };
    if (parts === "media") return { events: mediaPartsEvents(now, convoId) };
    if (parts === "composer") return { events: [], ...composerPartsState(now, convoId) };
    return {};
}

function mountMemories(): void {
    const now = Date.now();
    const empty = params.get("empty");
    const client = designClient();
    stubClient(client);
    const memories = memoriesDemo(now);
    const boxNotes = params.get("box-notes");
    if (boxNotes) Object.assign(client, boxNotesDemo(now, boxNotes));
    if (params.has("taskBox")) memories[0].body = TASK_LIST;
    const state: ClientState = {
        ...client.getSnapshot(),
        userSettings: { notices: false, display_mode: fixtureMode },
        phase: "signed-in",
        session: SESSION,
        conversations: [],
        agents: [],
        events: [],
        pendingMessages: [],
        connection: "online",
        memories: empty === "memories-unavailable" ? undefined : empty === "memories-first-use" ? [] : memories,
        memoriesError: empty === "memories-unavailable",
        trackerView: {
            open: true,
            view: "memories",
            ...(empty === "memories-empty-preview" ? { selectedMemoryName: "" } : {}),
        },
    };
    (client as unknown as { state: ClientState }).state = state;
    createRoot(document.getElementById("matron")!).render(<MatronApp client={client} />);
}

const secretGate = params.get("secret-gate");
const secretSend = params.get("secret-send");
const secretState = params.get("secret-sheet") ?? params.get("secret") ?? (secretGate || secretSend ? "card" : null);
const secretOrigin = params.get("secret-viewer") ?? "https://box-a.example.com";
const secretHref = `${secretOrigin}/secret?token=fixture`;
const secretLinks = (url: string, title = "Enter secret"): TrackerItem["links"] => [{ title, url }];
const secretBody = "I need the webhook signing secret to verify the example shop’s invoice events.";
const secretGates: Record<string, Partial<TrackerItem>> = {
    closed: { state: "closed" },
    task: { kind: "task" },
    human: { created_by: "user" },
    shared: { contributor: { name: "alice", via: "agent" } },
    "no-origin": { origin_convo_id: "" },
    "wrong-label": { labels: ["Secret"] },
    "wrong-title": { links: secretLinks(secretHref, "Enter Secret") },
    "body-only": { links: [], body: `${secretBody} [Enter secret](${secretHref})` },
    http: { links: secretLinks(secretHref.replace("https:", "http:")) },
    "no-host": { links: secretLinks("https://") },
    untrusted: { links: secretLinks("https://example.com/secret?token=fixture") },
    short: { links: secretLinks(`${secretOrigin}/l/fixture`) },
    "no-token": { links: secretLinks(`${secretOrigin}/secret`) },
    credentials: { links: secretLinks(secretHref.replace("https://", "https://alice@")) },
    "first-link": {
        links: [...secretLinks(`${secretOrigin.replace("https:", "http:")}/secret`), ...secretLinks(secretHref)],
    },
};
const secretItem = {
    title: "Send the example shop webhook signing secret",
    body: secretBody,
    kind: "question",
    state: "open",
    awaiting: "user",
    created_by: "agent",
    contributor: undefined,
    step_up: false,
    consent: null,
    labels: ["secret"],
    actions: [],
    links: secretLinks(secretHref),
    ...(secretGate && secretGates[secretGate]),
} satisfies Partial<TrackerItem>;

function stubSecretViewer(now: number): void {
    const fetch = window.fetch.bind(window);
    let read = false;
    let sent = false;
    let outcome = secretSend ?? secretState;
    const metadata = {
        token: "fixture",
        label:
            params.get("secret-label") ??
            (secretState === "multiline" ? "TLS configuration" : "Webhook signing secret"),
        multiline: secretState === "multiline",
        ...(secretState !== "no-metadata" && {
            context:
                secretState === "multiline"
                    ? "Paste the PEM certificate or the JSON configuration for the example shop’s webhook."
                    : "I’ll use it to verify that invoice events came from the example shop.",
            expires_at: now + 2 * 60 * 60_000,
        }),
    };
    window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === `${SESSION.serverUrl}/notify` || url === `${SESSION.serverUrl}/coordinator`) {
            return Promise.resolve(Response.json({}));
        }
        if (url !== secretHref || params.has("secret-viewer")) return fetch(input, init);
        const post = init?.method === "POST";
        if (secretState === "opening" || (secretState === "sending" && post)) {
            return new Promise((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
                    once: true,
                });
            });
        }
        if (sent || (outcome === "answered" && (post || !secretSend))) {
            sent = true;
            return Promise.resolve(Response.json({ code: "answered" }, { status: 409 }));
        }
        if (outcome === "expired" && (post || !secretSend)) {
            return Promise.resolve(Response.json({ code: "expired" }, { status: 403 }));
        }
        if (post) {
            if (outcome === "retry" || outcome === "send-retry") {
                outcome = null;
                return Promise.resolve(Response.json({}, { status: 502 }));
            }
            if (outcome === "toolarge" || outcome === "too-large") {
                outcome = null;
                return Promise.resolve(Response.json({}, { status: 413 }));
            }
            sent = true;
            return Promise.resolve(Response.json({ ok: true }));
        }
        if (!read) {
            read = true;
            switch (secretState) {
                case "open-retry":
                    return Promise.resolve(Response.json({}, { status: 502 }));
                case "old-box":
                    return Promise.resolve(new Response("<form/>"));
                case "redirect":
                    return Promise.resolve(Response.redirect(secretHref, 307));
                case "http-error":
                    return Promise.resolve(Response.json({}, { status: 400 }));
            }
        }
        return Promise.resolve(Response.json(metadata));
    };
}

async function openSecretFixture(): Promise<void> {
    if (!secretState || secretGate || secretState === "card" || params.has("secret-manual")) return;
    await waitFor(".mn_SecretRequest button");
    document.querySelector<HTMLButtonElement>(".mn_SecretRequest button")!.click();
    if (!["sending", "sent", "retry", "send-retry", "toolarge", "too-large"].includes(secretState)) return;
    await waitFor(".mn_SecretEntry_field");
    const field = document.querySelector<HTMLInputElement>(".mn_SecretEntry_field")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "fixture value saved");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const submit = '[role="dialog"] button[type="submit"]:enabled';
    await waitFor(submit);
    document.querySelector<HTMLButtonElement>(submit)!.click();
}

const LONG_QUESTION_BODY = `The offline mode checklist is ready for review. Should we schedule the pilot for next week or leave another week for feedback?

**Pilot preparation**

- Confirm that the sample workspace opens on desktop and phone.
- Check that the release notes cover the changes from the last review.
- Ask each reviewer to try the setup from a fresh workspace.
- Record any steps that required help from the release team.
- Leave an example configuration in the shared folder.

The pilot can go ahead once reviewers can complete the basic setup independently. Each participant should have a short guide and a place to record what they see.

**During the pilot**

- Check the setup instructions against a fresh installation.
- Open the sample workspace and run through the first task.
- Write down any terms that are unfamiliar to new participants.
- Collect a screenshot when the instructions and the screen differ.
- Meet at the end of the week to review the feedback together.

Please include the device and browser with each note. That will help us group related findings and reproduce them during the review.

**Questions for reviewers**

- Was it clear which workspace to open?
- Could you follow the guide without asking for an example?
- Which step took the longest to complete?
- Was there a point where you expected a confirmation?
- Did the layout make it easy to find the next step on a phone?
- Which part of the guide should we rewrite before the next round?

**Review meeting**

- Read through the participant notes before the meeting.
- Group feedback by setup, navigation, and writing.
- Flag the steps where several participants ran into the same problem.
- Assign each follow-up to a reviewer.
- Add the revised guide to the shared folder for the next round.
- Leave a short summary for anyone who could not attend.

**After the pilot**

- Summarize the feedback in the release notes draft.
- Confirm which changes should ship in the first public release.
- Send the revised checklist to the reviewers for a second pass.
- Set aside time for any follow-up questions.

Once we agree on the dates, I can put together a sample schedule for the reviewers.`;

function mountDocs(): void {
    const client = designClient();
    stubClient(client);
    const state: ClientState = {
        ...client.getSnapshot(),
        userSettings: { notices: false, display_mode: fixtureMode },
        phase: "signed-in",
        session: SESSION,
        conversations: [],
        agents: [],
        events: [],
        pendingMessages: [],
        connection: "online",
        ...docsPageState(client, SESSION, params.get("view") ?? "docs"),
    };
    (client as unknown as { state: ClientState }).state = state;
    createRoot(document.getElementById("matron")!).render(<MatronApp client={client} />);
}

async function mountScreen(): Promise<void> {
    const screen = params.get("screen") ?? "for-you";
    if (screen === "chats") return mountChats();
    if (screen === "mission" || screen === "project" || screen === "projects") return mountMission(screen);
    if (screen === "memories") return mountMemories();
    if (screen === "docs") return mountDocs();
    const stateName = params.get("state") ?? "list";
    const queueState = queuedReplyStates.find((state) => stateName === `detail-queue-${state}`);
    const [data, st] = await Promise.all([
        getJson<DesignItems>(`/design/fixtures/${screen}/items.json`),
        getJson<DesignState>(`/design/fixtures/${screen}/state-${queueState ? "detail-question" : stateName}.json`),
    ]);
    if (screen === "for-you" && approvalSetupMode === "empty") {
        data.items = data.items.filter(({ status }) => status !== "needs-you" && status !== "read");
        st.selected_id = null;
    }
    const spawnState = screen === "for-you" ? params.get("detail-spawn") : null;
    const approval = spawnState && data.items.find((item) => item.approval);
    if (approval) {
        st.selected_id = approval.id;
        if (spawnState !== "waiting") approval.status = "done";
    }
    const questionBody = screen === "for-you" ? params.get("detail-question-body") : null;
    const longQuestion = questionBody === "long" || questionBody === "permalink";
    if (longQuestion) {
        const question = data.items.find((item) => item.id === st.selected_id && item.kind === "question");
        if (question) {
            question.status = "done";
            question.title = "Should we pilot offline mode next week?";
            question.agent = "Release checklist";
            question.created_at = new Date(Date.parse(st.clock.now) - 9 * 60 * 60_000).toISOString();
            question.body = LONG_QUESTION_BODY;
            question.latest_message = LONG_QUESTION_BODY;
        }
    }
    if (params.has("row-cases")) {
        const body = "# **Verdict:** re-check `box_a` and [notes](https://example.com). " + "More context. ".repeat(40);
        const longLabel = "Go: re-check, then cut over after confirming all checks and reviewing the results ".repeat(
            3,
        );
        const split = params.get("row-cases") === "split";
        data.missions.push({
            id: "row-case",
            number: 99,
            name: "Review the release checklist and follow-up checks ".repeat(12),
        });
        data.items = (split ? ["Approve", longLabel, longLabel] : ["Approve", longLabel]).map((label, index) => ({
            id: index + 1,
            kind: "question",
            status: "needs-you",
            title: ["Short recommended answer", "Long recommended answer", "Review the full release checklist today"][
                index
            ],
            body: index === 2 ? "" : body,
            latest_message: index === 2 ? "" : body,
            mission_id: "row-case",
            box: "box-a",
            agent: "alice",
            created_at: st.clock.now,
            comment_count: 3,
            options: [label, "Wait"],
            recommended_index: 0,
        }));
    }
    for (const { item_id, recommended_index } of st.overrides ?? []) {
        const item = data.items.find(({ id }) => id === item_id);
        if (item) item.recommended_index = recommended_index;
    }
    const now = Date.parse(st.clock.now);
    if (Math.abs(Date.now() - now) > 60_000) {
        // The driver freezes the clock; a free-running clock means ages drift between runs.
        console.warn(`design harness: clock not frozen at ${st.clock.now}`);
    }
    const ctx = makeContext(data, now);
    const items = data.items.map((d, i) => toTrackerItem(d, i, ctx));
    if (secretState && items[0]) {
        Object.assign(items[0], secretItem);
        stubSecretViewer(now);
    }
    const byNum = new Map(items.map((it) => [it.num, it]));
    const open = items.filter((it) => it.state === "open");
    const done = items.filter((it) => it.state === "closed");
    // The empty state carries no open items at all.
    const inboxItems = st.item_ids.length === 0 && st.tab === "needs-you" ? [] : open;

    const itemPermalink = questionBody === "permalink" && st.selected_id != null;
    if (itemPermalink) {
        // Serve the harness at its usual URL, then let the shell resolve the item address at boot.
        history.replaceState(null, "", `/u/${encodeURIComponent(SESSION.username)}/${st.selected_id}`);
    }
    const client = designClient();
    stubClient(client);
    stubSpawnRequests(client, data, spawnState);
    if (approvalSetupMode) {
        const enabled = approvalSetupMode !== "no-2fa";
        client.twoFactorStatus = async () => ({
            enabled,
            enabled_at: enabled ? now : null,
            recovery_codes_left: enabled ? 8 : 0,
            required: false,
            available: true,
        });
    }
    if (params.has("row-cases")) {
        client.readItem = async (num) => {
            const item = byNum.get(num);
            return item ? { item, comments: [] } : null;
        };
    } else if (params.has("answer-rows")) {
        const followUp = params.get("answer-rows") === "follow-up";
        client.readItem = async (num) => {
            if (num !== 102 && (num !== 106 || followUp)) return null;
            const item = byNum.get(num);
            const source = data.items.find(({ id }) => id === num);
            if (!item || !source) return null;
            const comments: TrackerComment[] =
                fixtureTrackerItem(data as unknown as FixtureItems, num)?.comments.map((comment) => ({
                    ...comment,
                    item_id: item.id,
                })) ?? [];
            if (num === 102) {
                comments.push({
                    id: "fixture-answer-row-reply",
                    item_id: item.id,
                    author: "agent",
                    device_id: item.origin_device_id,
                    kind: "comment",
                    body: followUp ? "We can try a pilot first. Which approach should we take?" : source.latest_message,
                    attachments: [],
                    created_at: now - 60_000,
                    ...(followUp
                        ? { actions: ["Roll out to everyone", "Pilot first"], recommended_action: "Pilot first" }
                        : {}),
                });
            } else {
                // In this scenario the last agent reply re-offers the options after the user's question.
                const latest = comments.at(-1);
                if (latest) {
                    latest.actions = item.actions;
                    latest.recommended_action = item.recommended_action;
                }
            }
            return { item, comments };
        };
    }
    if (params.has("edge-nav"))
        client.loadItem = async (num) => {
            const item = byNum.get(Number(num));
            if (item)
                (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                    trackerItem: { item, comments: [] },
                });
        };
    // The current look shows the list or one item, never both: only its detail states open one.
    // The new look shows the selected item beside the list on Mac and web, as the frames do, where
    // the two fit side by side (SH-15: from 760 wide); narrower, the list alone, as on iPhone.
    const newLook = params.get("look.for-you") === "new";
    const sideBySide = window.innerWidth >= 760;
    const selected =
        view === null &&
        st.selected_id != null &&
        (stateName.startsWith("detail") || (newLook && platform !== "iphone" && sideBySide));
    const selectedItem = secretState ? items[0] : selected ? byNum.get(st.selected_id as number) : undefined;
    const state: ClientState = {
        ...client.getSnapshot(),
        userSettings: { notices: false, display_mode: fixtureMode },
        phase: "signed-in",
        session: SESSION,
        conversations: ctx.conversations,
        agents: ctx.agents,
        events: [],
        pendingMessages: [],
        connection: "online",
        ...(params.get("box-picture") === "1" ? { boxAvatars: { 31: BOX_PICTURE, 32: null, 33: null } } : {}),
    };
    const pins = fixturePins(ctx.conversations, now);
    // `memories=demo`: made-up memories for the Memories screen (screens-demo.ts).
    if (params.get("memories") === "demo") state.memories = memoriesDemo(now);
    // `search=demo`: Search answers every query with made-up hits (screens-demo.ts).
    if (params.get("search") === "demo") {
        const answer = searchDemo(now);
        (client as unknown as Record<string, unknown>).searchEverything = async (query: string) => {
            const q = query.trim();
            const patch = q
                ? { query: q, results: answer.results, chats: answer.chats ?? [], loading: false, failed: false }
                : undefined;
            (client as unknown as { patch(p: Partial<ClientState>): void }).patch({ globalSearch: patch });
        };
    }
    if (pins) state.journalPins = pins;
    const tracker = state as unknown as Record<string, unknown>;
    Object.assign(state, approvalSetupFixture(approvalSetupMode, SESSION));
    if (params.get("project-sharing") === "offer" && open[0]) {
        state.projectShareEnabled = true;
        Object.assign(open[0], {
            consent: "share",
            title: "Sam wants to share the whole project “Release checklist” with you.",
            body: "Sam wants to share the whole project “Release checklist” with you.\n\nYou will see its 12 missions, and new ones as they are added.",
            latest_message: "You will see its 12 missions, and new ones as they are added.",
            actions: ["Accept", "Decline"],
            mission_id: null,
            mission_num: null,
            origin_device_id: undefined,
            comment_count: 0,
        });
    }
    tracker.inboxItems = params.get("project-sharing") === "offer" ? open.slice(0, 1) : inboxItems;
    tracker.inboxDone = { items: st.item_ids.length === 0 ? [] : done, nextCursor: null, loading: false };
    tracker.missions = data.missions.map((m) => ({
        id: `ms_${m.number}`,
        num: m.number,
        state: "open",
        title: m.name,
        name: m.name,
        body: "",
        created_at: now,
        updated_at: now,
        open_items: 0,
        needs_you: 0,
    }));
    tracker.trackerView =
        view === "chats"
            ? { open: false, view: "inbox" }
            : selectedItem
              ? { open: true, view: "inbox", selectedItemId: selectedItem.num }
              : { open: true, view: "inbox" };
    if (selectedItem) {
        // The whole thread as the design fixture has it: the opening message with its files, then
        // every reply (the user's included), each at its own age. Items without a thread fall back
        // to the opening message and the latest message.
        const opened = longQuestion ? undefined : fixtureTrackerItem(data as unknown as FixtureItems, selectedItem.num);
        const source = data.items.find((d) => d.id === selectedItem.num);
        const threaded: TrackerComment[] = (opened?.comments ?? []).map((comment) => ({
            ...comment,
            item_id: selectedItem.id,
            device_id: comment.author === "agent" ? selectedItem.origin_device_id : 0,
            meta: null,
        }));
        if (spawnState === "auto-approved" && source?.approval) {
            threaded.push({
                id: "cm_approval",
                item_id: selectedItem.id,
                author: "agent",
                device_id: selectedItem.origin_device_id,
                kind: "status",
                body: `Approved automatically: ${SPAWN_REASON}. Starting the new chat on ${source.approval.box}. If that computer is asleep, it is woken first, which can take a few minutes.`,
                attachments: [],
                meta: { to: { state: "closed", resolution: "decided", awaiting: null } },
                created_at: now - 60_000,
            });
        }
        const comments = params.has("olMarkers")
            ? [
                  {
                      id: "fixture-ordered-lists",
                      item_id: selectedItem.id,
                      author: params.get("olMarkers") === "own" ? ("user" as const) : ("agent" as const),
                      device_id: selectedItem.origin_device_id,
                      kind: "comment" as const,
                      body: ORDERED_LISTS,
                      attachments: [],
                      meta: null,
                      created_at: now - 60_000,
                  },
              ]
            : threaded.length > 0 || !source?.latest_message || source.latest_message === source.body
              ? threaded
              : [
                    {
                        id: "cm_1",
                        item_id: selectedItem.id,
                        author: "agent" as const,
                        device_id: selectedItem.origin_device_id,
                        kind: "comment" as const,
                        body: source.latest_message,
                        attachments: [],
                        meta: null,
                        created_at: now - 60_000,
                    },
                ];
        // Late tall images and a very long body in the thread, for the reply-bar check (&tall-images=N).
        const tallCount = Number.parseInt(params.get("tall-images") ?? "", 10);
        if (tallCount > 0) {
            for (let n = 0; n < tallCount; n++) {
                const ref = `fixture-tall-${n}.png`;
                comments.push({
                    id: `fixture-tall-${n}`,
                    item_id: selectedItem.id,
                    author: "agent" as const,
                    device_id: selectedItem.origin_device_id,
                    kind: "comment" as const,
                    body: `Screenshot ${n + 1}: ${"A long line of context. ".repeat(n === 0 && params.get("tall-text") !== "short" ? 120 : 1)}\n\n![shot](attachment:${ref.replace(".", "_")})`,
                    attachments: [
                        {
                            blob_ref: ref.replace(".", "_"),
                            mime: "image/png",
                            name: `shot-${n}.png`,
                            size: 90_000,
                            ...(params.has("tall-dims") ? { width: 1170, height: 2532 } : {}),
                        },
                    ],
                    meta: null,
                    created_at: now - 50_000 + n * 1000,
                });
            }
        }
        // Synthetic thread cases for the answer-row layout check.
        const answerCase = params.get("answer-case");
        const answerBodies: Record<string, string> = {
            short: "Which option?",
            long: "We can take either approach. ".repeat(24) + "Which should we choose?",
            bullets:
                "Here are the options:\n\n- " +
                "The first option fits the next release. ".repeat(8) +
                "\n- Another option needs more review.",
            numbered:
                "Choose a plan:\n\n1. " +
                "Review the proposed changes first. ".repeat(8) +
                "\n2. Ship the smaller change.",
            mission: "Choose a plan for [the mission](matron://mission/21).",
            code: "Choose a format:\n\n```js\nconst example = " + "'sample'.repeat(10);".repeat(5) + "\n```",
            table:
                "Choose an option:\n\n| Option | Notes |\n| --- | --- |\n| A | " +
                "A longer description ".repeat(12) +
                " |\n| B | Short |",
        };
        const codeOverflow = params.get("codeOverflow");
        if (codeOverflow || (answerCase && answerBodies[answerCase])) {
            const body = codeOverflow ? overflowMarkdown(codeOverflow) : answerBodies[answerCase!];
            const opening = !codeOverflow && params.get("answer-at") === "opening";
            const approvalFollowUp = params.has("approval-follow-up");
            const actions = codeOverflow ? [] : approvalFollowUp ? ["Approve", "Wait"] : ["Keep it", "Split it"];
            tracker.trackerItem = {
                item: {
                    ...selectedItem,
                    body: opening ? body : "Initial context.",
                    actions: opening ? actions : [],
                    ...(params.has("approval-edge") ? { step_up: true } : {}),
                    attachments: [],
                },
                comments: opening
                    ? []
                    : [
                          {
                              id: "fixture-question",
                              item_id: selectedItem.id,
                              author: "agent",
                              device_id: 0,
                              kind: "comment",
                              body,
                              attachments: [],
                              created_at: now - 60_000,
                              actions,
                              ...(approvalFollowUp ? { recommended_action: "Wait" } : {}),
                          },
                      ],
            };
        } else
            tracker.trackerItem = {
                item: {
                    ...selectedItem,
                    ...(params.get("composer-state") === "working"
                        ? { working: { state: "running", since: now, until: null } }
                        : {}),
                    body: params.has("taskBox")
                        ? TASK_LIST
                        : params.has("richText")
                          ? RICH_TEXT
                          : (opened?.item.body ?? selectedItem.body),
                    attachments: opened?.item.attachments ?? selectedItem.attachments,
                    comment_count: comments.length || selectedItem.comment_count,
                    last_comment_at: opened?.item.last_comment_at ?? selectedItem.last_comment_at,
                },
                comments,
            };
    }
    if (secretState && selectedItem) {
        state.config = { secret_viewer_origins: [secretOrigin] };
        state.trackerItem = { item: selectedItem, comments: [] };
    }
    if (queueState && selectedItem) {
        const origin = ctx.conversations.find(({ id }) => id === selectedItem.origin_convo_id);
        if (origin) {
            origin.agent_device_id = selectedItem.origin_device_id;
            origin.title = "Release desk";
        }
        const box = ctx.agents.find(({ device_id }) => device_id === selectedItem.origin_device_id);
        if (box) box.name = "box-a";
        const { item, comments, mission } = queuedItem(client, selectedItem, now, queueState, box?.name);
        state.trackerItem = { item, comments };
        tracker.missions = [...(state.missions ?? []).filter(({ num }) => num !== mission.num), mission];
        tracker.inboxItems = inboxItems.map((row) => (row.id === item.id ? item : row));
    }
    if (params.get("errors") === "inline" && selectedItem) {
        const detail = state.trackerItem;
        state.trackerItem = undefined;
        state.itemLoadError = { id: String(selectedItem.num), message: "Fixture load failed" };
        let attempts = 0;
        client.loadItem = async () => {
            if (++attempts > 1)
                (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
                    trackerItem: detail,
                    itemLoadError: undefined,
                });
        };
    }
    if (itemPermalink) {
        const detail = state.trackerItem;
        client.readItem = async (num) => (detail?.item.num === num ? detail : null);
        state.trackerItem = undefined;
        tracker.trackerView = { open: true, view: "inbox" };
    }
    (client as unknown as { state: ClientState }).state = state;
    const container = document.getElementById("matron");
    if (!container) throw new Error("design container missing");
    createRoot(container).render(<MatronApp client={client} />);
}

// ---- gallery: one entry per component in the design repo's components/components.md ----

/** Gallery entries, keyed by the component id the design repo uses. Each `probe` names the
 *  element the fingerprint check reads computed styles from. */
function Gallery({ items }: { items: TrackerItem[] }): React.ReactElement {
    const client = designClient();
    stubClient(client);
    const noop = (): void => undefined;
    const question = items.find(
        (it) => it.kind === "question" && it.awaiting === "user" && !it.labels.includes("consent"),
    );
    const approval = items.find((it) => it.labels.includes("consent"));
    const notice = items.find((it) => it.kind === "notice");
    const closed = items.find((it) => it.state === "closed");
    const spare = items.find((it) => it.labels.includes("spare-allowance"));
    const entry = (id: string, name: string, body: React.ReactNode): React.ReactElement => (
        <section className="mdg_Entry" data-component={id} key={id}>
            <h2 className="mdg_Name">
                {name} <code>{id}</code>
            </h2>
            <div className="mdg_Body">{body}</div>
        </section>
    );
    const state = (label: string, node: React.ReactNode): React.ReactElement => (
        <div className="mdg_State" data-state={label} key={label}>
            <div className="mdg_StateLabel">{label}</div>
            <div className="mdg_StateBody">{node}</div>
        </div>
    );
    const row = (
        it: TrackerItem | undefined,
        extra: Partial<React.ComponentProps<typeof ItemRow>> = {},
    ): React.ReactNode =>
        it ? (
            <ItemRow item={it} scope="all" onOpen={noop} onSeen={noop} onAnswer={noop} {...extra} />
        ) : (
            <em>no fixture</em>
        );
    return (
        <main className="mdg_Gallery">
            <h1>
                Component gallery · look {look} · {theme}
            </h1>
            {entry("item-row", "Item row", [
                state("default", <div className="mj_TrackerList">{row(question)}</div>),
                state("closed", <div className="mj_TrackerList">{row(closed)}</div>),
                state("spare", <div className="mj_TrackerList">{row(spare)}</div>),
                state("urgent", <div className="mj_TrackerList">{row(approval)}</div>),
            ])}
            {entry(
                "kind-glyph",
                "Kind glyph",
                (["question", "task", "decision", "notice"] as const).map((k) =>
                    state(k, <span className="mj_TrackerItemRow_glyph">{<TrackerGlyph kind={k} />}</span>),
                ),
            )}
            {entry("count-badge", "Count badge", [
                state("zero", <NeedsYouBadge count={0} />),
                state("1 to 99", <NeedsYouBadge count={13} />),
                state("100 and over", <NeedsYouBadge count={140} />),
            ])}
            {entry("list-tabs", "List tabs", [
                state(
                    "default",
                    <ItemsInbox
                        items={items.filter((it) => it.state === "open").slice(0, 3)}
                        client={client}
                        onOpenItem={noop}
                    />,
                ),
            ])}
            {entry("search-field", "Search field", [
                state("empty", <ItemsInbox items={[]} client={client} onOpenItem={noop} />),
            ])}
            {entry("row-button", "Row button", [
                state("filled", <div className="mj_TrackerList">{row(approval)}</div>),
                state("outline", <div className="mj_TrackerList">{row(notice)}</div>),
            ])}
            {entry("box-chip", "Box chip", [state("default", <div className="mj_TrackerList">{row(question)}</div>)])}
            {entry("empty-state", "Empty state", [
                state("default", <ItemsInbox items={[]} client={client} onOpenItem={noop} />),
            ])}
            {entry("row-menu", "Row menu", [
                state("open", <em className="mdg_Missing">Not in the current look: the app has no row menu yet.</em>),
            ])}
        </main>
    );
}

/** The new look's gallery: the primitives' own entries (src/journal/new/primitives/gallery.tsx)
 *  plus the For you row, which is screen-local. Overlay states draw into document.body, so the
 *  page lists them and `?overlay=<entry>/<state>` shows one alone. */
function NewGallery({
    data,
    list,
    needsYouBanner,
}: {
    data: DesignItems;
    list: FixtureState;
    needsYouBanner?: React.ReactNode;
}): React.ReactElement {
    const overlay = params.get("overlay");
    if (overlay) {
        const [entryId, stateId] = overlay.split("/");
        const st = GALLERY.find((e) => e.id === entryId)?.states.find((x) => x.id === stateId);
        if (!st) throw new Error(`design harness: no gallery state ${overlay}`);
        return (
            <main className="mdg_Gallery" data-look="new" data-component={entryId}>
                <div data-state={stateId}>
                    <GalleryStateView state={st} />
                </div>
            </main>
        );
    }
    const noop = (): void => undefined;
    const screen = fixtureScreen(data as unknown as FixtureItems, list);
    return (
        <main className="mdg_Gallery" data-look="new">
            <h1>Component gallery · look new · {theme}</h1>
            <section className="mdg_Entry" data-component="item-row">
                <h2 className="mdg_Name">
                    For you rows <code>item-row</code>
                </h2>
                <div className="mdg_Body">
                    <div className="mdg_State mdg_State_screen" data-state="list">
                        <div className="mdg_StateLabel">list</div>
                        <ForYouScreen
                            items={screen.items}
                            now={screen.now}
                            counts={screen.counts}
                            needsYouBanner={needsYouBanner}
                            onOpen={noop}
                            onAnswer={noop}
                            onMenu={noop}
                        />
                    </div>
                </div>
            </section>
            {GALLERY.map((entry) => (
                <section className="mdg_Entry" data-component={entry.id} key={entry.id}>
                    <h2 className="mdg_Name">
                        {entry.title} <code>{entry.id}</code>
                    </h2>
                    <div className="mdg_Body">
                        {entry.states.map((st) => (
                            <div className="mdg_State" data-state={st.id} key={st.id}>
                                <div className="mdg_StateLabel">{st.title}</div>
                                {st.overlay ? (
                                    <em className="mdg_Missing" data-overlay={`${entry.id}/${st.id}`}>
                                        Overlay: shot alone at ?overlay={entry.id}/{st.id}
                                    </em>
                                ) : (
                                    <GalleryStateView state={st} />
                                )}
                            </div>
                        ))}
                    </div>
                </section>
            ))}
        </main>
    );
}

async function mountGallery(): Promise<void> {
    const data = await getJson<DesignItems>("/design/fixtures/for-you/items.json");
    if (look === "new") {
        const list = await getJson<FixtureState>("/design/fixtures/for-you/state-list.json");
        const container = document.getElementById("matron");
        if (!container) throw new Error("design container missing");
        container.classList.add("mdg_Host");
        document.documentElement.setAttribute("data-gallery", "1");
        const approvalSetup = approvalSetupFixture(approvalSetupMode, SESSION);
        const banner = approvalSetup.approvalSetupEligible && (
            <ApprovalKeySetupBanner
                storageKey={approvalSetupStorageKey(approvalSetup.session ?? SESSION)}
                twoFactorOff={approvalSetupMode === "no-2fa"}
            />
        );
        if (approvalSetupMode === "empty") {
            data.items = [];
            list.tab_counts = { "needs-you": 0, "all-open": 0, done: 0, spare: 0 };
        }
        createRoot(container).render(<NewGallery data={data} list={list} needsYouBanner={banner} />);
        return;
    }
    const ctx = makeContext(data, Date.parse(data.clock.now));
    const items = data.items.map((d, i) => toTrackerItem(d, i, ctx));
    const container = document.getElementById("matron");
    if (!container) throw new Error("design container missing");
    container.classList.add("mdg_Host");
    document.documentElement.setAttribute("data-gallery", "1");
    createRoot(container).render(<Gallery items={items} />);
}

/** Resolves once `selector` is in the page: the tracker pane is a lazy chunk, and its fallback
 *  carries the same title, so the page is not ready until the real pane body is there. */
function waitFor(selector: string, timeoutMs = 15_000): Promise<void> {
    const started = performance.now();
    return new Promise((resolve, reject) => {
        const tick = (): void => {
            if (document.querySelector(selector)) resolve();
            else if (performance.now() - started > timeoutMs)
                reject(new Error(`design harness: ${selector} never rendered`));
            else setTimeout(tick, 25);
        };
        tick();
    });
}

/**
 * The new frame's tab bar, and its rail pins when there are any, on the page. Their chunks having
 * loaded is not enough: when a chunk lands just after its fallback showed, React holds the
 * content back for up to 300 ms, so the page would be called ready without them.
 */
function shellChunksRendered(): Promise<void> {
    if (getLook("shell") !== "new") return Promise.resolve();
    const shown = [waitFor('[data-testid="shell-tab-bar"]')];
    if (pinCount() > 0) shown.push(waitFor('[data-testid="rail-pins"]'));
    return Promise.all(shown).then(() => undefined);
}

/** What shows once the screen has rendered. */
function readySelector(): string {
    const screen = params.get("screen");
    if (screen === "chats") {
        return params.get("look.chats") === "new"
            ? '.mj_ConversationListPanel[data-look="new"]'
            : ".mj_ConversationListPanel";
    }
    return view === "chats" ? ".mj_ConversationListPanel" : ".mj_TrackerPane_body";
}

async function mountErrorFixture(): Promise<void> {
    const mode = params.get("errors");
    if (mode === "inline" || mode === "project") {
        await mountScreen();
        await waitFor(".mn_ErrorContent");
        return;
    }
    const { ErrorView } = await import("../../src/journal/error-view");
    const { ApprovalKeySheet } = await import("../../src/journal/tracker/ApprovalKeySheet");
    const { ChunkUpdatePrompt } = await import("../../src/journal/update-check");
    const { reportChunkError } = await import("../../src/journal/chunk-error");
    const root = createRoot(document.getElementById("matron")!);
    const retry = (): void => root.render(<p>Recovered</p>);
    if (mode === "chunk") {
        reportChunkError(new Error("ChunkLoadError"));
        root.render(<ChunkUpdatePrompt />);
    } else if (mode === "approve") {
        root.render(<ApprovalKeySheet title="Review request" body="Allow the requested change?" onBack={retry} />);
    } else {
        root.render(<ErrorView page={mode === "page"} retry={retry} />);
    }
    await waitFor(mode === "chunk" ? ".mn_Toast" : mode === "approve" ? ".mn_ApprovalSheet" : ".mn_ErrorContent");
}

(params.has("errors")
    ? mountErrorFixture()
    : params.has("gallery")
      ? mountGallery()
      : mountScreen()
            .then(() => waitFor(readySelector()))
            // The new frame's rail pins and tab bar are lazy chunks too.
            .then(() => preloadShellChunks())
            .then(() => shellChunksRendered())
            .then(() => openSecretFixture())
)
    .then(
        () =>
            new Promise<void>((resolve) =>
                // Two frames: React's commit, then layout.
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
    )
    .then(() => document.fonts.ready)
    .then(() => document.documentElement.setAttribute("data-ready", "1"))
    .catch((err: unknown) => {
        document.documentElement.setAttribute("data-ready", "error");
        document.body.textContent = String(err);
        throw err;
    });

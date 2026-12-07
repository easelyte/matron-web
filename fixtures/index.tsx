/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Visual-fidelity fixture entry — NOT shipped. Mounts the REAL MatronApp with a fake
 * signed-in client (mirrors test/unit-tests/journal/components-test.ts `signedInClient`)
 * so the Playwright driver in scripts/visual/ can screenshot real components — real
 * icons, real layout, real CSS pipeline (this builds through the app's own postcss-loader
 * via webpack.fixtures.mjs) — in every state, both themes, without a login or live server.
 *
 * Playwright reaches the client via window.__matron to drive states (stage a file →
 * attachment tray, etc.). Theme comes from ?theme=dark on <html data-theme>.
 */

import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/fira-code/latin-400.css";
import "@fontsource/inter/latin-400.css";
// Inter 500 (labels, menu rows, card titles): without it the browser matches 500 to 400.
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";

import { JournalApi, JournalApiError, parseBoxStatus } from "../src/journal/api";
import { archiveStore, favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../src/journal/client";
import { MatronApp } from "../src/journal/components";
import type { FileMeta, FilesApiLike } from "../src/journal/files/filesApi";
import type { Routine } from "../src/journal/routines";
import type {
    ClientState,
    Conversation,
    JournalEvent,
    Mission,
    MissionDetail,
    Session,
    SessionStatus,
    TrackerComment,
    TrackerItem,
} from "../src/journal/types";
import { SHOW_THE_WORK_KEY } from "../src/journal/show-the-work";
import { v6Fixture, type V6Scenario } from "./v6-thread";
import { ROOM_TITLE, roomFixture } from "./room";
import { opsDevices, opsMetrics, opsReply, opsUsageHistory, opsUsageTokens, type OpsFixtureMode } from "./ops";
import { parseMetrics, sectionStateFromReply, type OpsSection } from "../src/journal/ops/model";
import { REAL_STATUS, subagentFixture, type SubagentScenario } from "./subagents";
import "../src/design/matron-tokens.css";
import "../src/journal/shell.pcss";
import "../src/journal/controls.pcss";
import "../src/journal/journal.pcss";
import "../src/journal/tracker.pcss";
import "../src/journal/ops.pcss";
import "../src/journal/subagents.pcss";
import "../src/journal/mobile.pcss";
import "../src/journal/coordinator.pcss";

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "fixture",
    deviceId: 1,
    userId: 2,
    username: "operator@example.com",
};

// The pinned digest arrives as the bridge's raw wire text: one "\u2022 "-prefixed
// line per pass. The last bullet is deliberately >160 chars so the fixture shows the clamp +
// Expand affordance alongside short ones. c2/c3 carry none, which is the "renders nothing" case.
const PINNED_SUMMARY_TEXT = [
    "\u2022 Reskinned the journal client end to end; bubbles, sidebar and header now share one scale.",
    "\u2022 Cut the deploy to a versioned release dir with a current-release pointer, so rollback is a repoint.",
    "\u2022 Restarted nginx after the cert rotation and watched the error rate for ten minutes: it held at 0.02% with no 5xx spike, no upstream resets, and no change to p99 latency, so the rotation is considered clean.",
].join("\n");

const conversations: Conversation[] = [
    {
        id: "c1",
        title: "🐣 [dc] matron-web · deploy",
        agent_device_id: 1,
        session_state: "running",
        last_seq: 6,
        unread_count: 0,
        snippet: "Restarted nginx; error rate steady at 0.02%",
        created_at: 1,
        read_up_to_seq: 6,
        summary: PINNED_SUMMARY_TEXT,
        summary_updated_at: Date.now() - 7 * 60_000,
    },
    {
        id: "c2",
        title: "🐣 [b2] infra: backup rotation",
        agent_device_id: 2,
        session_state: "idle",
        last_seq: 3,
        unread_count: 3,
        snippet: "Cron entry added for 03:15 UTC daily",
        created_at: 1,
        read_up_to_seq: 0,
    },
    {
        id: "c3",
        title: "🐣 [e9] postgres upgrade dry-run",
        agent_device_id: 2,
        session_state: "idle",
        last_seq: 2,
        unread_count: 0,
        snippet: "pg_upgrade finished · 0 errors",
        created_at: 1,
        read_up_to_seq: 2,
    },
    // Subagents of the selected conversation (c1) — drive the header SUBAGENTS strip.
    {
        id: "s1",
        title: "🐣 [7a] test triage",
        agent_device_id: 1,
        session_state: "running",
        last_seq: 4,
        unread_count: 0,
        snippet: "32 tests fixed, 1 quarantined",
        created_at: 1,
        parent_convo_id: "c1",
        read_up_to_seq: 4,
    },
    {
        id: "s2",
        title: "docs sweep",
        session_state: "done",
        last_seq: 2,
        unread_count: 0,
        snippet: "swept 14 files",
        created_at: 1,
        parent_convo_id: "c1",
        read_up_to_seq: 2,
    },
];

// A representative thread that exercises EVERY content renderer so the harness shows the
// real shapes/fonts/bubbles: fenced code, plain markdown, exec tool_output card, doc-edit
// diff card, permission card, agent-spawn card + its resolved spawn_outcome row, and own
// (user) bubbles. ts is epoch-seconds.
const T = 1_782_000_000;
const DAY_MS = 86_400_000;
const events: JournalEvent[] = [
    {
        // A prior-calendar-day event so the timeline renders TWO date dividers (one before this
        // opening turn, one when the day rolls over to the main T-day thread below).
        seq: 0,
        convo_id: "c1",
        ts: T - DAY_MS - 3600,
        sender: "user:operator",
        type: "text",
        payload: { body: "kicking this off — reskin the journal client end to end" },
    },
    {
        seq: 1,
        convo_id: "c1",
        ts: T,
        sender: "agent:claude",
        type: "text",
        payload: {
            body: "```nginx\nlocation /journal/ {\n    proxy_pass http://127.0.0.1:9810/;\n    proxy_read_timeout 3600s;  # websocket frames\n}\n```",
        },
    },
    {
        seq: 2,
        convo_id: "c1",
        ts: T + 60,
        sender: "agent:claude",
        type: "text",
        payload: { body: "To swap prod I need to restart nginx." },
    },
    {
        seq: 3,
        convo_id: "c1",
        ts: T + 120,
        sender: "agent:claude",
        type: "permission_request",
        payload: {
            description: "Run `systemctl restart nginx` on prod?",
            question: "Run `systemctl restart nginx` on prod?",
            options: ["Allow", "Always allow", "Deny"],
        },
    },
    { seq: 4, convo_id: "c1", ts: T + 180, sender: "user:operator", type: "text", payload: { body: "yes" } },
    {
        seq: 5,
        convo_id: "c1",
        ts: T + 240,
        sender: "user:operator",
        type: "text",
        payload: { body: "and watch the error rate for 10 minutes after" },
    },
    {
        seq: 6,
        convo_id: "c1",
        ts: T + 300,
        sender: "agent:claude",
        type: "tool_output",
        payload: {
            command: "systemctl restart nginx && systemctl status nginx",
            exit_code: 0,
            snippet:
                "● nginx.service - A high performance web server\n     Active: active (running) since Fri 10:06:02 UTC\n     Process: 24518 ExecReload (code=exited, status=0/SUCCESS)",
        },
    },
    {
        seq: 7,
        convo_id: "c1",
        ts: T + 360,
        sender: "agent:claude",
        type: "diff",
        payload: {
            tool: "Edit",
            file_path: "nginx/conf.d/journal.conf",
            added: 2,
            removed: 1,
            diff: "@@ -1,3 +1,4 @@\n location /journal/ {\n     proxy_pass http://127.0.0.1:9810/;\n-    proxy_read_timeout 60s;\n+    proxy_read_timeout 3600s;\n+    proxy_buffering off;\n }",
        },
    },
    {
        seq: 8,
        convo_id: "c1",
        ts: T + 420,
        sender: "agent:claude",
        type: "text",
        payload: {
            body: "Restarted. Error rate steady at **0.02%** over the last 10 minutes — dashboards clean, websocket reconnects normal.\n\n```nginx\nlocation /journal/ {\n    proxy_pass http://127.0.0.1:9810/;\n    proxy_read_timeout 3600s;\n}\n```\n\nBackups rotated: oldest three pruned, latest verified with a test restore. Kept [webapp.bak.20260724T100212Z](https://example.test/bak) as the rollback point.",
        },
    },
    {
        // Unrecognised event type → diagnostic .mj_Unknown card (dashed border on raised).
        seq: 9,
        convo_id: "c1",
        ts: T + 480,
        sender: "agent:claude",
        type: "telemetry_snapshot",
        payload: { cpu: 0.42, mem: "1.8GB", note: "unrecognised event → diagnostic card, never hidden" },
    },
    // A user message so the prompt below starts a NEW section (first-in-section) — this is
    // the case where a duplicate timestamp (profile row + card header) would show if the
    // card didn't own its timestamp.
    { seq: 10, convo_id: "c1", ts: T + 520, sender: "user:operator", type: "text", payload: { body: "go ahead" } },
    {
        // Question card — UNANSWERED (label+time / gutter mail icon + body / Send now·Cancel).
        seq: 11,
        convo_id: "c1",
        ts: T + 540,
        sender: "agent:claude",
        type: "prompt",
        payload: {
            question: "Queued (1) — send these now, or cancel and keep editing?",
            options: ["Send now", "Cancel"],
        },
    },
    {
        // Question card — ANSWERED (green check + resolution line); seq 13 reply resolves it.
        seq: 12,
        convo_id: "c1",
        ts: T + 600,
        sender: "agent:claude",
        type: "prompt",
        payload: { question: "Which environment should I deploy to?", options: ["Staging", "Production"] },
    },
    {
        seq: 13,
        convo_id: "c1",
        ts: T + 660,
        sender: "user:operator",
        type: "prompt_reply",
        payload: { target_seq: 12, choice: "Staging" },
    },
    {
        // Agent-spawn consent card, resolved (see seq 15's spawn_outcome below) — Started +
        // Open chrome. room_id points at s1, an existing fixture conversation, so the Open
        // button is a genuine navigable target in the harness.
        seq: 14,
        convo_id: "c1",
        ts: T + 720,
        sender: "agent:claude",
        type: "permission_request",
        payload: {
            kind: "agent_spawn",
            request_id: "spawn-fixture-1",
            from_device_id: 1,
            from_name: "claude",
            from_convo_id: "c1",
            from_convo_title: "matron-web · deploy",
            target_device_id: 4,
            target_name: "elm",
            workdir: "/srv/app/web",
            task: "Chase down the flaky upload-timeout test and either fix it or quarantine it with a linked issue.",
            topic: "Flaky test triage",
        },
    },
    {
        // Durable resolution of the ask above. Renders twice: the card at seq 14 flips to its
        // resolved Started+Open state, and this event itself renders the standalone
        // spawn_outcome timeline row (for once the card has scrolled out of view).
        seq: 15,
        convo_id: "c1",
        ts: T + 780,
        sender: "journal",
        type: "spawn_outcome",
        payload: { request_id: "spawn-fixture-1", outcome: "started", room_id: "s1", child_convo_id: "s1" },
    },
    // Coordinator notices: one quiet line each, never the raw-JSON fallback. The rolling
    // `summary` event is bookkeeping and never occupies a row.
    {
        seq: 16,
        convo_id: "c1",
        ts: T + 800,
        sender: "journal",
        type: "coordinator",
        payload: { role: "assigned" },
    },
    {
        seq: 17,
        convo_id: "c1",
        ts: T + 810,
        sender: "journal",
        type: "consent_decision",
        payload: {
            kind: "spawn",
            decision: "approve",
            request_id: "spawn-fixture-1",
            reason: "Test triage on box-a follows the box rules",
        },
    },
    {
        seq: 18,
        convo_id: "c1",
        ts: T + 820,
        sender: "journal",
        type: "routine",
        payload: { routine_id: "r-1", name: "morning-sweep", action: "fired", outcome: "applied now" },
    },
    {
        seq: 19,
        convo_id: "c1",
        ts: T + 830,
        sender: "journal",
        type: "routine",
        payload: { routine_id: "r-2", name: "evening-sweep", action: "fired", outcome: "failed agent_unreachable" },
    },
    {
        seq: 20,
        convo_id: "c1",
        ts: T + 835,
        sender: "journal",
        type: "summary",
        payload: { text: "Rolling summary of this conversation" },
    },
    {
        // File events as the bridge and the native apps send them: the name rides in `name`
        // (the media-send key), not the older `filename`.
        seq: 21,
        convo_id: "c1",
        ts: T + 840,
        sender: "agent:claude",
        type: "file",
        payload: { blob_ref: "fixture-log", name: "deploy-2026-07-25.log", content_type: "text/plain", size: 18_432 },
    },
    {
        seq: 22,
        convo_id: "c1",
        ts: T + 860,
        sender: "agent:claude",
        type: "file",
        payload: { blob_ref: "fixture-pdf", name: "rollback-runbook.pdf", size: 96_256 },
    },
    // Tracker item markers. Each item shows ONE card, at its latest created/closed marker, in its
    // latest state: #41 was asked, answered and closed, so only the closing "Closed · Answered"
    // card shows (no stale "Needs you" card above it); #42 was filed for the agent and then handed
    // to the user in a reply, so its one card now reads "Needs you".
    {
        seq: 23,
        convo_id: "c1",
        ts: T + 870,
        sender: "journal",
        type: "item",
        payload: {
            item_id: "it_41",
            num: 41,
            kind: "question",
            title: "Which region should the staging bucket use?",
            action: "created",
            by: "agent",
            awaiting: "user",
        },
    },
    {
        seq: 24,
        convo_id: "c1",
        ts: T + 875,
        sender: "journal",
        type: "item",
        payload: {
            item_id: "it_42",
            num: 42,
            kind: "task",
            title: "Rotate the staging deploy key",
            action: "created",
            by: "agent",
            awaiting: "agent",
        },
    },
    {
        seq: 25,
        convo_id: "c1",
        ts: T + 880,
        sender: "journal",
        type: "item",
        payload: {
            item_id: "it_41",
            num: 41,
            kind: "question",
            title: "Which region should the staging bucket use?",
            action: "commented",
            by: "user",
            awaiting: "agent",
            comment: { id: "cm_1", body: "Same region as production." },
        },
    },
    {
        seq: 26,
        convo_id: "c1",
        ts: T + 890,
        sender: "journal",
        type: "item",
        payload: {
            item_id: "it_41",
            num: 41,
            kind: "question",
            title: "Which region should the staging bucket use?",
            action: "closed",
            by: "agent",
            resolution: "answered",
            comment: { id: "cm_2", body: "Created the bucket in the production region." },
        },
    },
    {
        seq: 27,
        convo_id: "c1",
        ts: T + 900,
        sender: "journal",
        type: "item",
        payload: {
            item_id: "it_42",
            num: 42,
            kind: "task",
            title: "Rotate the staging deploy key",
            action: "commented",
            by: "agent",
            awaiting: "user",
            comment: { id: "cm_3", body: "Needs an admin to approve the new key." },
        },
    },
    // Agent-chat consent card, waiting on the user: who asks whom, about what and why, with
    // Decline / Approve answered over the journal's answer route.
    {
        seq: 28,
        convo_id: "c1",
        ts: T + 910,
        sender: "agent:claude",
        type: "permission_request",
        payload: {
            kind: "agent_chat",
            request: "invite",
            room_id: "room-fixture-1",
            from_device_id: 1,
            from_name: "box-a",
            from_convo_id: "c1",
            from_convo_title: "matron-web · deploy",
            target_device_id: 2,
            to_name: "box-b",
            to_convo_id: "c2",
            to_convo_title: "infra: backup rotation",
            topic: "Rotate the backup credentials",
            justification: "box-b owns the backup job and needs the new nginx config path.",
        },
    },
    // A chat card already decided — settled by its consent item's closing marker (seq 30).
    {
        seq: 29,
        convo_id: "c1",
        ts: T + 960,
        sender: "agent:claude",
        type: "permission_request",
        payload: {
            kind: "agent_chat",
            request: "invite",
            room_id: "room-fixture-2",
            from_device_id: 1,
            from_name: "box-a",
            from_convo_id: "c1",
            from_convo_title: "matron-web · deploy",
            target_device_id: 2,
            to_name: "box-b",
            to_convo_id: "c2",
            to_convo_title: "infra: backup rotation",
            topic: "Share the deploy checklist",
            justification: "",
        },
    },
    {
        seq: 30,
        convo_id: "c1",
        ts: T + 990,
        sender: "agent:claude",
        type: "item",
        payload: {
            item_id: "it_fixture_chat",
            num: 12,
            kind: "question",
            title: "box-a wants to start a chat with box-b",
            action: "closed",
            by: "user",
            resolution: "decided",
            consent: "chat",
            consent_ask: "room-fixture-2/2",
            consent_outcome: "denied",
            comment: { id: "cm_fixture_chat", body: "Declined." },
        },
    },
    {
        // A malformed agent-chat payload (no room_id) → an inert notice, never dead buttons.
        seq: 31,
        convo_id: "c1",
        ts: T + 1020,
        sender: "agent:claude",
        type: "permission_request",
        payload: { kind: "agent_chat", request: "invite", topic: "Compare the test logs" },
    },
    {
        // A voice note: plays in the inline audio player (blob stubbed below).
        seq: 32,
        convo_id: "c1",
        ts: T + 1040,
        sender: "user:operator",
        type: "file",
        payload: { blob_ref: "fixture-voice", filename: "voice-note.m4a", content_type: "audio/mp4", size: 48_128 },
    },
    {
        // Reaped by the server's media reaper: payload tombstone.
        seq: 33,
        convo_id: "c1",
        ts: T + 1060,
        sender: "agent:claude",
        type: "image",
        payload: { blob_ref: "fixture-reaped-image", content_type: "image/png", expired: true },
    },
    {
        seq: 34,
        convo_id: "c1",
        ts: T + 1080,
        sender: "agent:claude",
        type: "file",
        payload: { blob_ref: null, filename: "deploy-2026-07-01.log", size: 18_432, expired: true },
    },
    {
        // Synced before the reap (no tombstone): the 404 on fetch flips it to expired.
        seq: 35,
        convo_id: "c1",
        ts: T + 1100,
        sender: "agent:claude",
        type: "image",
        payload: { blob_ref: "fixture-gone", content_type: "image/png" },
    },
    {
        // Multi-select question (mode: pick_many): options toggle, one Send answers with them all.
        seq: 36,
        convo_id: "c1",
        ts: T + 1120,
        sender: "agent:claude",
        type: "prompt",
        payload: {
            question: "Which checks should I run before the deploy?",
            mode: "pick_many",
            options: [
                { id: "opt_a", label: "Lint", value: "Lint" },
                { id: "opt_b", label: "Unit tests", value: "Unit tests" },
                { id: "opt_c", label: "Visual screenshots", value: "Visual screenshots" },
                { id: "opt_d", label: "Smoke test on staging", value: "Smoke test on staging" },
            ],
        },
    },
    // A chat card the Coordinator answered: the consent_decision (seq 38) settles it, and the
    // card's outcome line carries the Coordinator's reason. (The spawn card at seq 14 is answered
    // the same way by seq 17, and offers Stop session for the session it started.)
    {
        seq: 37,
        convo_id: "c1",
        ts: T + 1140,
        sender: "agent:claude",
        type: "permission_request",
        payload: {
            kind: "agent_chat",
            request: "invite",
            room_id: "room-fixture-3",
            from_device_id: 1,
            from_name: "box-a",
            from_convo_id: "c1",
            from_convo_title: "matron-web · deploy",
            target_device_id: 2,
            to_name: "box-b",
            to_convo_id: "c2",
            to_convo_title: "infra: backup rotation",
            topic: "Compare the nginx configs",
            justification: "box-b runs the same proxy and changed its timeouts last week.",
        },
    },
    {
        seq: 38,
        convo_id: "c1",
        ts: T + 1160,
        sender: "journal",
        type: "consent_decision",
        payload: {
            kind: "chat",
            room_id: "room-fixture-3",
            target_device_id: 2,
            decision: "approve",
            by: "coordinator",
            convo_id: "c1",
            reason: "Both boxes work on the same deploy",
        },
    },
];

// ?notices swaps c1's thread for a Coordinator-style one: the bridge's tagged notices about the
// turns it injected (payload.notice) between the agent's own replies.
if (new URLSearchParams(window.location.search).has("notices")) {
    const at = (
        seq: number,
        minutes: number,
        payload: Record<string, unknown>,
        sender = "agent:ash",
    ): JournalEvent => ({
        seq,
        convo_id: "c1",
        ts: T + minutes * 60_000,
        sender,
        type: "text",
        payload: { from: "assistant", ...payload },
    });
    events.splice(
        0,
        events.length,
        at(1, 0, { body: "Run the morning sweep when it fires.", from: "user" }, "user:operator"),
        at(2, 1, {
            body: "🔔 Routine morning-sweep: Morning status sweep",
            notice: { kind: "routine", icon: "🔔", summary: "Routine morning-sweep: Morning status sweep" },
        }),
        at(3, 2, { body: "Sweep done: two missions moved, nothing waiting on you." }),
        at(4, 5, {
            body:
                "🤝 A consent request is waiting for the user: \n" +
                'chat ch_8f2 (tracker #12) — just now: alice — session "Release prep" [c_9] asks to chat with birch about "artwork render" (box awake)\n' +
                "  why, in alice's words: needs the render settings before the export\n" +
                '  consent_decide(kind: "chat", id: "ch_8f2", decision: approve|decline, reason: …)\n' +
                "The user has the card too and may answer first. Decide with consent_decide if it follows your rules and give your reason; otherwise leave it, or decline with a reason. Say in one line what you did.",
            notice: { kind: "consent", icon: "🤝", summary: "alice → birch chat · artwork render · #12" },
        }),
        at(5, 6, { body: "Approved alice's chat with birch: both boxes are ours and the topic is the release." }),
        at(6, 9, {
            body: '💬 "birch" in "ash ↔️ birch — disk": Disk clean-up done: 41 GB free, nothing in use was touched.',
            notice: {
                kind: "room",
                icon: "💬",
                summary: "birch: Disk clean-up done: 41 GB free, nothing in use was touched.",
            },
        }),
        at(7, 10, {
            body: "🚀 Spawn approved — started a session on birch (detached).",
            notice: { kind: "spawn", icon: "🚀", summary: "Spawn approved — started a session on birch (detached)." },
        }),
        at(8, 11, { body: "Noted: the clean-up on birch finished and the new session is running." }),
    );
}

// ?people=out swaps c1's thread for the user's own agent asking for a room with bob's agent;
// ?people=talk for the card alice's talk request draws in the People conversation. Both are
// answered on their tracker item, which the fixture client "finds" as #31.
const peopleParam = new URLSearchParams(window.location.search).get("people");
// ?people=handover-out: the user's agent asks to hand a mission over to bob (the owner's card,
// with the files to tick); ?people=handover-in: alice's hand-over waiting in the People
// conversation. Neither answer is sent anywhere: the fixture client answers as the journal would.
if (peopleParam === "handover-out" || peopleParam === "handover-in") {
    const out = peopleParam === "handover-out";
    const brief = [
        "**Where it stands.** The docs site ships colour themes and the palette tokens are final.",
        "",
        "**Next.** The search page: results load, the filter still drops the last page.",
        "",
        "**Watch out.** The dark theme looks dimmer on older screens; compare against the reference screenshot.",
    ].join("\n");
    const card: JournalEvent = {
        seq: 3,
        convo_id: "c1",
        ts: T + 2 * 60_000,
        sender: "journal",
        type: "permission_request",
        payload: {
            kind: "mission_handover",
            direction: out ? "out" : "in",
            grant_id: out ? "gr_1" : "gr_2",
            level: "owner",
            owner: { user_id: out ? 1 : 2, name: out ? "operator" : "alice" },
            grantee: out ? { name: "bob", address: "bob" } : { name: "operator", address: "operator" },
            subject: out
                ? { kind: "mission", id: "ms_1", num: 4, title: "Docs site colour themes" }
                : { kind: "mission", title: "Docs site colour themes" },
            brief,
            preview: {
                missions: 1,
                milestones: 6,
                items: 4,
                comments: 11,
                attachments: out
                    ? [
                          {
                              media_id: "md_1",
                              name: "palette-tokens.png",
                              mime: "image/png",
                              size: 182_000,
                              item_num: 12,
                          },
                          {
                              media_id: "md_2",
                              name: "theme-light.pdf",
                              mime: "application/pdf",
                              size: 2_400_000,
                              item_num: 14,
                          },
                          {
                              media_id: "md_3",
                              name: "theme-dark.pdf",
                              mime: "application/pdf",
                              size: 2_300_000,
                              item_num: 14,
                          },
                      ]
                    : 3,
            },
            ...(out ? { from_device_id: 1, from_name: "box-a", from_convo_id: "c1" } : {}),
        },
    };
    const lead: JournalEvent[] = out
        ? [
              {
                  seq: 1,
                  convo_id: "c1",
                  ts: T,
                  sender: "user:operator",
                  type: "text",
                  payload: { body: "bob is taking over the docs site. Hand the mission over to him.", from: "user" },
              },
              {
                  seq: 2,
                  convo_id: "c1",
                  ts: T + 60_000,
                  sender: "agent:box-a",
                  type: "text",
                  payload: {
                      body: "I wrote a brief and asked to hand it over; it needs your OK below.",
                      from: "assistant",
                  },
              },
          ]
        : [];
    events.splice(0, events.length, ...lead, card);
}
if (peopleParam === "out" || peopleParam === "talk") {
    const out = peopleParam === "out";
    const card: JournalEvent = {
        seq: 3,
        convo_id: "c1",
        ts: T + 2 * 60_000,
        sender: out ? "agent:box-a" : "journal",
        type: "permission_request",
        payload: {
            kind: "person_room",
            direction: out ? "out" : "in",
            room_link_id: out ? "rl_1" : "rl_2",
            person: { name: out ? "bob" : "alice" },
            session_title: out ? "Docs site" : null,
            topic: "Docs site colours",
            justification: out
                ? "bob's session owns the palette tokens the site reads."
                : "We need the palette tokens before the docs site ships.",
            mission: null,
            ...(out
                ? { from_device_id: 1, from_name: "box-a" }
                : {
                      talk: true,
                      contact_pending: true,
                      choices: ["New session", "My Coordinator", "Pick a session", "Decline"],
                  }),
        },
    };
    const lead: JournalEvent[] = out
        ? [
              {
                  seq: 1,
                  convo_id: "c1",
                  ts: T,
                  sender: "user:operator",
                  type: "text",
                  payload: { body: "Can you check the docs site colours with bob's agent?", from: "user" },
              },
              {
                  seq: 2,
                  convo_id: "c1",
                  ts: T + 60_000,
                  sender: "agent:box-a",
                  type: "text",
                  payload: { body: "Asking for a room with bob's session now.", from: "assistant" },
              },
          ]
        : [];
    events.splice(0, events.length, ...lead, card);
}

// ?people=invite-ask: the user's agent asks for a contact invite link, answered on the card itself
// (Approve mints the link, which the card then shows once).
if (peopleParam === "invite-ask") {
    const card: JournalEvent = {
        seq: 3,
        convo_id: "c1",
        ts: T + 2 * 60_000,
        sender: "agent:box-a",
        type: "permission_request",
        payload: {
            kind: "contact_invite",
            direction: "out",
            ask_id: "ask_1",
            justification: "carol is on another Matron and wants to share the docs site mission.",
            from_device_id: 1,
            from_name: "box-a",
        },
    };
    events.splice(0, events.length, card);
}

// ?people=share-in: alice's new read share waiting in the People conversation; ?people=share-raise:
// alice asking to raise the read share the user already has to contribute.
if (peopleParam === "share-in" || peopleParam === "share-raise") {
    const raise = peopleParam === "share-raise";
    const card: JournalEvent = {
        seq: 3,
        convo_id: "c1",
        ts: T + 2 * 60_000,
        sender: "journal",
        type: "permission_request",
        payload: {
            kind: "mission_share",
            direction: "in",
            grant_id: raise ? "gr_4" : "gr_3",
            level: raise ? "contribute" : "read",
            owner: { user_id: null, name: "alice", address: "alice" },
            mission: { id: null, num: 4, title: "Docs site" },
            preview: { milestones: 3, items: 5, comments: 2, attachments: 1 },
            ...(raise ? { raise: true, from_level: "read" } : {}),
        },
    };
    events.splice(0, events.length, card);
}

// ?toolstream adds a running tool_stream tile with more output than its collapsed pane shows.
const toolStreams: ClientState["toolStreams"] = {};
if (new URLSearchParams(window.location.search).has("toolstream")) {
    toolStreams["stream-1"] = {
        messageRef: "stream-1",
        command: "pnpm lint",
        content: Array.from({ length: 40 }, (_, i) => `\x1b[90m[${i + 1}/40]\x1b[0m checked src/file-${i + 1}.ts`).join(
            "\n",
        ),
        offset: 0,
        headTruncated: false,
    };
}

const client = new MatronJournalClient();
const state: ClientState = {
    ...client.getSnapshot(),
    phase: "signed-in",
    session: SESSION,
    conversations,
    // Two boxes so the Mac-style box letters render ahead of titles.
    agents: [
        { device_id: 1, name: "ash", tag_char: null },
        { device_id: 2, name: "birch", tag_char: "B" },
    ],
    selectedConversationId: "c1",
    events,
    toolStreams,
    pendingMessages: [],
    connection: "online",
    // Needs-you badge on the header tracker button (desktop) and the mobile nav Tracker tab.
    trackerNeedsYou: 2,
    sessionStatus: {
        model: "claude-sonnet",
        // A current bridge reporting no MCP extras: the browser-tools row shows "Enable".
        extras: [],
        effort: "high",
        // The composer's /model and /effort arguments, as the bridge offers them.
        model_options: [
            { value: "default", label: "Default" },
            { value: "opus", label: "Opus" },
            { value: "opus[1m]", label: "Opus 1M" },
            { value: "sonnet", label: "Sonnet" },
            { value: "haiku", label: "Haiku" },
        ],
        effort_levels: [
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
            { value: "xhigh", label: "X-High" },
            { value: "max", label: "Max" },
        ],
        workdir: "/srv/app/web",
        email: "alice@example.com",
        context: { tokens: 144_000, window: 200_000, pct: 72 },
        // id-driven limits (v5+ bridge): ctx is synthesized from context; the rest carry
        // stable ids → short tags 5h/fbl/wk/cpu/ram + column-first 3×2 grid order.
        limits: [
            {
                id: "week_all",
                label: "Week (all models)",
                percent: 63,
                resets: "4d",
                resets_at: new Date(Date.now() + 4 * 86_400_000).toISOString(),
            },
            {
                id: "session",
                label: "Session",
                percent: 41,
                resets: "3h20",
                resets_at: new Date(Date.now() + 200 * 60_000 + 30_000).toISOString(),
            },
            // host_ram: FRESH sample (10s old) → renders normally. host_cpu: STALE (4m old,
            // past HOST_VITALS_STALE_MS=60s) → renders dimmed with "last sampled 4m ago" in the
            // accessible name. Contact sheet shows the fresh vs stale host-vital states together.
            { id: "host_ram", label: "Host RAM", percent: 55, unit: "%", sampled_at_ms: Date.now() - 10_000 },
            {
                id: "week_fable",
                label: "Week (Fable)",
                percent: 22,
                resets: "4d",
                resets_at: new Date(Date.now() + 4 * 86_400_000).toISOString(),
            },
            { id: "host_cpu", label: "Host CPU", percent: 34, unit: "%", sampled_at_ms: Date.now() - 240_000 },
        ],
    },
    archivedIds: archiveStore.read(SESSION).ids,
    pinnedIds: pinnedStore.read(SESSION).ids,
    favoriteIds: favoriteStore.read(SESSION).ids,
    unreadOverrideIds: unreadStore.read(SESSION).ids,
};
// Redesign v6: `?v6=<scenario>` swaps in the design's six-turn thread built from real journal
// shapes; `?work=on` turns Show the work on (the pre-v6 rendering).
const v6Params = new URLSearchParams(window.location.search);
const v6Scenario = v6Params.get("v6") as V6Scenario | null;
if (v6Params.get("work") === "on") localStorage.setItem(SHOW_THE_WORK_KEY, "true");
else localStorage.removeItem(SHOW_THE_WORK_KEY);
if (v6Scenario) {
    const fixture = v6Fixture(v6Scenario);
    state.events = fixture.events;
    state.toolStreams = fixture.toolStreams;
    state.activity = fixture.activity;
    state.conversations = state.conversations.map((conversation) =>
        conversation.id === "c1" ? { ...conversation, session_state: fixture.sessionState, summary: "" } : conversation,
    );
    // `&browser=queued|restarting|on|codex` layers a browser-tools restart onto the scenario.
    const browser = v6Params.get("browser");
    if (browser) {
        const last = state.events.at(-1)!;
        const text = (offset: number, sender: string, body: string): JournalEvent => ({
            seq: last.seq + offset,
            convo_id: "c1",
            ts: last.ts + offset * 1000,
            sender,
            type: "text",
            payload: { body },
        });
        if (browser !== "codex") state.events = [...state.events, text(1, "user:operator", "/restart --browser")];
        if (browser === "restarting")
            state.events = [...state.events, text(2, "agent:claude", "🔄 Restarting Claude session...")];
        if (browser === "on")
            state.events = [
                ...state.events,
                text(2, "agent:claude", "🔄 Restarting Claude session..."),
                text(
                    3,
                    "agent:claude",
                    "Claude session restarted.\nSession: 1a2b3c4d...\nWorkdir: /repo\nExtras: browser",
                ),
            ];
        // On/off is read from the status frame's extras, not the restart notice above.
        if (browser === "on" && state.sessionStatus)
            state.sessionStatus = { ...state.sessionStatus, extras: ["browser"] };
        state.conversations = state.conversations.map((conversation) =>
            conversation.id === "c1"
                ? {
                      ...conversation,
                      session_state: browser === "queued" ? "running" : conversation.session_state,
                      agent_kind: browser === "codex" ? "codex" : conversation.agent_kind,
                  }
                : conversation,
        );
    }
}

// `?room=1`: an agent-chat room with another person's agent (fixtures/room.ts).
if (v6Params.get("room")) {
    state.session = { ...SESSION, username: "operator" };
    state.events = roomFixture();
    state.toolStreams = {};
    state.activity = {};
    state.conversations = state.conversations.map((conversation) =>
        conversation.id === "c1"
            ? { ...conversation, title: ROOM_TITLE, session_state: "waiting", summary: "" }
            : conversation,
    );
}

// Subagent cards + sidebar child rows: `?sub=thread|child|codex` swaps in a parent session with
// Claude subagents and a Codex exec child (fixtures/subagents.ts).
const subScenario = v6Params.get("sub") as SubagentScenario | null;
if (subScenario) {
    const fixture = subagentFixture(subScenario);
    state.conversations = fixture.conversations;
    state.selectedConversationId = fixture.selected;
    state.events = fixture.events;
    state.activity = fixture.activity;
    state.toolStreams = {};
    (client as unknown as { conversationEvents: (id: string) => Promise<JournalEvent[]> }).conversationEvents = async (
        id: string,
    ) => fixture.childEvents[id] ?? [];
    (client as unknown as { refreshConversationTail: () => Promise<boolean> }).refreshConversationTail = async () =>
        false;
}

// ?files=1: the files on item 1755 for the file preview (see the mediaUrl override below).
const FIXTURE_FILES = [
    {
        blob_ref: "fixture-file-notes",
        mime: "text/markdown",
        name: "divider-notes.md",
        text: "# Divider notes\n\nThe divider keeps **8 px** of hit area on each side.\n\n- Drag to resize\n- Double-click to reset\n- Arrow keys when focused\n",
    },
    {
        blob_ref: "fixture-file-table",
        mime: "text/csv",
        name: "benchmark.csv",
        text: "run,width,list,detail,ms\n1,1280,435,465,12\n2,1100,280,420,11\n3,1000,280,320,13\n4,900,280,240,12\n",
    },
    {
        blob_ref: "fixture-file-log",
        mime: "text/plain",
        name: "build-output.log",
        text: "[09:14:01] build started\n[09:14:03] 412 modules\n[09:14:07] ERROR one chunk over budget\n[09:14:08] build finished\n",
    },
    // Not a PDF, so the preview's "Couldn't show this PDF" state shows.
    { blob_ref: "fixture-file-pdf", mime: "application/pdf", name: "release-notes.pdf", text: "not a pdf" },
];

// ?screen=login mounts the signed-out sign-in screen instead (unify step 2); ?fixed adds a
// config.json-style fixed server so the hidden-server-field variant can be shot too.
const fixtureParams = new URLSearchParams(window.location.search);
const signedOutState: ClientState = {
    ...client.getSnapshot(),
    phase: "signed-out",
    config: fixtureParams.has("fixed") ? { journal_server_url: "/" } : {},
};
// The client keeps its state private; mirror the test harness's internal override.
(client as unknown as { state: ClientState }).state = fixtureParams.get("screen") === "login" ? signedOutState : state;
// With ?screen=login: &forgot=1 says the server sends mail (Forgot password? shows), and
// &twofactor=1 answers a right password with the two-factor code step. ?welcome=1 opens the
// signed-in app with no chat selected: the welcome screen.
if (fixtureParams.get("forgot") === "1") {
    (client as unknown as { forgotPasswordEnabled: () => Promise<boolean> }).forgotPasswordEnabled = async () => true;
}
if (fixtureParams.get("twofactor") === "1") {
    (client as unknown as { login: () => Promise<unknown> }).login = async () => ({
        kind: "code",
        serverUrl: window.location.origin,
        username: "alice",
        ticket: "t".repeat(64),
    });
}
if (fixtureParams.get("welcome") === "1") state.selectedConversationId = undefined;
// Sign-in steps, with ?screen=login (fixtures only; no mail is sent and no secret is real):
//   &reset=new|used opens the reset link page (/reset-password#token=…): the new-password form, or
//     (used) the one whose link the server has already spent, which ends on the expired step.
//     &forgot=1 plus the Forgot password? link reaches the request and sent steps.
//   &twofactor=enrol answers a right password with the forced two-factor setup step; &tfaexpire=1
//     makes its challenge expire, and a code of 000000 is wrong. Any other 6-digit code enrols.
if (fixtureParams.get("screen") === "login") {
    const stub = client as unknown as Record<string, unknown>;
    const reset = fixtureParams.get("reset");
    if (reset)
        window.history.replaceState(
            null,
            "",
            "/reset-password" + window.location.search + (reset === "used" ? "#token=spent" : "#token=fixture"),
        );
    stub.forgotPassword = async () => undefined;
    stub.resetPassword = async (_server: string, token: string) => {
        if (token === "spent") throw new JournalApiError("Invalid token.", 400, "invalid_token");
    };
    if (fixtureParams.get("twofactor") === "enrol") {
        const expired = () => new JournalApiError("Sign-in timed out.", 401, "two_factor_ticket_invalid");
        stub.login = async () => ({
            kind: "enrol",
            serverUrl: window.location.origin,
            username: "alice",
            ticket: "t".repeat(64),
        });
        stub.loginTwoFactorSetup = async () => {
            if (fixtureParams.get("tfaexpire") === "1") throw expired();
            return {
                secret: "JBSWY3DPEHPK3PXP",
                otpauth_uri: "otpauth://totp/Matron:alice?secret=JBSWY3DPEHPK3PXP&issuer=Matron",
                issuer: "Matron",
                account: "alice",
            };
        };
        stub.loginTwoFactorEnable = async (_challenge: unknown, code: string) => {
            if (code.trim() === "000000") throw new JournalApiError("That code is wrong.", 401, "bad_code_retry");
            return {
                recoveryCodes: Array.from({ length: 10 }, (_, i) => `ab${i}k-${i}xq${9 - i}`),
                finish: async () => {
                    (client as unknown as { patch: (p: ClientState) => void }).patch(state);
                },
            };
        };
    }
}

// ?links=1: an agent message whose tracker links show what each number points at — a bare link
// (title shown), a link that carries the right title (kind only), one whose title belongs to
// another number (flagged), and a number that does not exist (flagged).
if (fixtureParams.get("links") === "1") {
    const own = `${window.location.origin}/u/${encodeURIComponent(SESSION.username)}`;
    state.events = [
        ...state.events,
        {
            seq: 40,
            convo_id: "c1",
            ts: T + 900,
            sender: "agent:claude",
            type: "text",
            payload: {
                body: [
                    `Filed the follow-ups: [#412](${own}/412) for the backup check, and [#415 Rotate the API keys](${own}/415).`,
                    "",
                    `The merge question is [#418 Merge: nginx config](${own}/418). The old runbook was [#9999](${own}/9999).`,
                ].join("\n"),
            },
        },
    ];
    const titles: Record<number, { kind: "item" | "mission"; title: string }> = {
        412: { kind: "item", title: "Verify last night's backup with a test restore" },
        415: { kind: "item", title: "Rotate the API keys before Friday" },
        418: { kind: "mission", title: "Postgres upgrade dry-run" },
    };
    (client as unknown as Record<string, unknown>).trackerLinkInfo = async (_user: string | null, num: number) => {
        const row = titles[num];
        return row
            ? { status: "found", hit: { kind: row.kind, id: `x${num}`, num, title: row.title } }
            : { status: "none" };
    };
}

// ?missions=1 puts the selected conversation on missions, so the header shows its mission chip
// (current one, +2 for an also-on and an earlier one).
{
    const stub = client as unknown as Record<string, unknown>;
    stub.loadConversationMissions = async () => undefined;
    if (peopleParam) stub.findConsentItem = async () => 31;
    if (peopleParam === "handover-out" || peopleParam === "handover-in") {
        const out = peopleParam === "handover-out";
        const grant = (state: string) => ({
            id: out ? "gr_1" : "gr_2",
            direction: out ? "out" : "in",
            subject_kind: "mission",
            level: "owner",
            state,
        });
        // ?answered=1 draws the card as the journal reports it after the answer.
        const answered = fixtureParams.get("answered") === "1";
        stub.loadGrant = async () =>
            grant(answered ? (out ? "pending" : "active") : out ? "awaiting_owner" : "pending");
        stub.answerGrant = async (_id: string, answer: { decision: string }) =>
            grant(answer.decision === "decline" ? "declined" : out ? "pending" : "active");
    }
    if (fixtureParams.get("missions") === "1") {
        const now = Date.now();
        const link = (
            num: number,
            title: string,
            over: { current?: boolean; active?: boolean; state?: string; joinedDaysAgo: number; endedDaysAgo?: number },
        ) => ({
            id: `ms_${num}`,
            num,
            state: over.state ?? "open",
            title,
            body: "",
            close_summary: null,
            closed_by: null,
            closed_over_open_items: 0,
            origin_convo_id: "c1",
            created_by: "agent",
            created_at: now - 30 * 86_400_000,
            updated_at: now,
            last_milestone_at: now,
            closed_at:
                over.endedDaysAgo != null && over.state === "closed" ? now - over.endedDaysAgo * 86_400_000 : null,
            open_items: 1,
            needs_you: 0,
            conversations: 1,
            milestones: 3,
            last_milestone: null,
            current: over.current ?? false,
            active: over.active ?? true,
            how: "joined",
            joined_at: now - over.joinedDaysAgo * 86_400_000,
            ended_at: over.active === false && over.endedDaysAgo != null ? now - over.endedDaysAgo * 86_400_000 : null,
        });
        (state as unknown as Record<string, unknown>).conversationMissions = {
            convoId: "c1",
            links: [
                link(1594, "Deploy matron-web to chat.example.com", { current: true, joinedDaysAgo: 2 }),
                link(1706, "Unify matron-web and the Mac app design", { joinedDaysAgo: 6 }),
                link(1311, "Log retention clean-up", { active: false, joinedDaysAgo: 20, endedDaysAgo: 12 }),
            ],
        };
    }
}

// ?tasks=1 opens the chat's Tasks & decisions pane beside the conversation on canned items
// (?tasks=all on the All scope, ?tasks=empty with nothing filed yet).
{
    const tasksMode = fixtureParams.get("tasks");
    if (tasksMode) {
        const hour = 3_600_000;
        const now = Date.now();
        const base = {
            state: "open",
            resolution: null,
            body: "",
            labels: [],
            links: [],
            supersedes: null,
            origin_convo_id: "c1",
            created_by: "agent",
            closed_at: null,
            mission_id: null,
            mission_num: null,
            comment_count: 0,
            last_comment_at: null,
            attachments: [],
            has_image: false,
            created_at: now - 5 * hour,
            updated_at: now - 2 * hour,
        } as const;
        const task = (num: number, rank: number, title: string, over: Record<string, unknown> = {}) => ({
            ...base,
            id: `it_${num}`,
            num,
            kind: "task",
            awaiting: "agent",
            rank,
            title,
            ...over,
        });
        const items =
            tasksMode === "empty"
                ? []
                : [
                      {
                          ...base,
                          id: "it_214",
                          num: 214,
                          kind: "question",
                          awaiting: "user",
                          rank: 0,
                          title: "Keep the old redirect for a week?",
                          body: "The new route is live; the old one can go now or after the weekly report.",
                          comment_count: 1,
                      },
                      task(210, 100, "Add a health check to the deploy script"),
                      task(211, 200, "Roll the staging certificate", { body: "Expires in nine days." }),
                      task(212, 300, "Write the rollback runbook", { awaiting: null }),
                      {
                          ...base,
                          id: "it_208",
                          num: 208,
                          kind: "decision",
                          awaiting: null,
                          rank: 0,
                          title: "Deploy from tags, not from main",
                          created_at: now - 26 * hour,
                      },
                      ...(tasksMode === "all"
                          ? [
                                task(305, 150, "Prune backups older than 30 days", { origin_convo_id: "c2" }),
                                {
                                    ...base,
                                    id: "it_306",
                                    num: 306,
                                    kind: "question",
                                    awaiting: "user",
                                    rank: 0,
                                    title: "Run the dry-run against a copy of last night's dump?",
                                    origin_convo_id: "c3",
                                    updated_at: now - hour,
                                },
                            ]
                          : []),
                      task(205, 50, "Tag the release", {
                          state: "closed",
                          resolution: "done",
                          awaiting: null,
                          closed_at: now - 30 * hour,
                      }),
                  ];
        const stub = client as unknown as Record<string, unknown>;
        stub.loadChatTasks = async () => undefined;
        stub.createChatItem = async () => ({ ok: true });
        // The new tasks look (`&look.tasks=new`) reads an item opened in the pane; with &files=1,
        // #211 carries the file preview's files.
        stub.readItem = async (num: number) => {
            const item = items.find((entry) => entry.num === num);
            if (!item) return null;
            const files =
                fixtureParams.get("files") === "1" && num === 211
                    ? FIXTURE_FILES.map(({ text, ...file }) => ({ ...file, size: text.length }))
                    : [];
            return { item: { ...item, attachments: files }, comments: [] };
        };
        (state as unknown as Record<string, unknown>).chatTasks = {
            open: true,
            scope: tasksMode === "all" ? "all" : "c1",
            ...(tasksMode === "all" ? { allFor: "c1" } : {}),
            items,
        };
        (state as unknown as Record<string, unknown>).inboxItems = items.filter(
            (item) => item.state === "open" && item.awaiting === "user",
        );
    }
}

// ?tracker=inbox | ?tracker=item opens the tracker pane on canned data (unify step 5); the
// network loads are stubbed so the fixture stays offline.
const trackerMode = fixtureParams.get("tracker");
// ?tracker=search opens the Search page with canned results (?q= sets its text; default "nginx").
if (trackerMode === "search") {
    const stub = client as unknown as Record<string, unknown>;
    for (const name of ["loadInbox", "loadMissions", "loadItem", "loadMemories", "loadMission"]) {
        stub[name] = async () => undefined;
    }
    const q = fixtureParams.get("q") ?? "nginx";
    const results = [
        {
            kind: "item",
            id: "it_1",
            num: 1755,
            name: null,
            title: "Pick the nginx timeout for the proxy",
            state: "open",
            mission_num: 1706,
            why: "exact",
            field: "title",
            snippet: null,
        },
        {
            kind: "item",
            id: "it_2",
            num: 1712,
            name: null,
            title: "Roll the nginx config to box-b",
            state: "open",
            mission_num: 1706,
            why: "words",
            field: "title",
            snippet: null,
        },
        {
            kind: "mission",
            id: "ms_1",
            num: 1706,
            name: "Proxy",
            title: "Proxy hardening",
            state: "open",
            mission_num: null,
            why: "exact",
            field: "milestone",
            snippet: "**nginx** reload is now zero-downtime",
        },
        {
            kind: "project",
            id: "pj_1",
            num: 1700,
            name: null,
            title: "Platform launch",
            state: "open",
            mission_num: null,
            why: "similar",
            field: "project",
            snippet: null,
        },
        {
            kind: "memory",
            id: "proxy-timeouts",
            num: null,
            name: "proxy-timeouts",
            title: "Keep nginx proxy_read_timeout at 120s on every box",
            state: null,
            mission_num: null,
            why: "exact",
            field: "description",
            snippet: null,
        },
    ];
    const chats = [
        {
            convo_id: "c1",
            title: "🐣 [dc] matron-web · deploy",
            count: 3,
            exact: true,
            live: true,
            top: {
                seq: 4,
                ts: Date.now(),
                sender: "agent:box-a",
                excerpt: "…restarted **nginx** on box-a, then checked the error rate…",
            },
        },
    ];
    stub.searchEverything = async (raw: string) => {
        const query = raw.trim();
        if (!query) return;
        (client as unknown as { patch(p: Partial<ClientState>): void }).patch({
            // "zebra" matches nothing, for the No matches state.
            globalSearch: {
                query,
                results: query === "zebra" ? [] : results,
                chats: query === "zebra" ? [] : chats,
                loading: false,
                failed: false,
            },
        } as Partial<ClientState>);
    };
    const tracker = state as unknown as Record<string, unknown>;
    tracker.globalSearchQuery = q;
    tracker.trackerView = { open: true, view: "search" };
}

if (trackerMode === "projects" || trackerMode === "project" || trackerMode === "mission") {
    const now = Date.now();
    const project = (
        num: number,
        title: string,
        status: string | null,
        needs: number,
        running: number,
        ago: number,
    ) => ({
        id: `pj_${num}`,
        num,
        state: "open",
        title,
        body: "",
        status,
        status_by: "agent",
        status_updated_at: now - ago,
        created_at: now - 30 * 86_400_000,
        updated_at: now - ago,
        missions: { running, waiting: needs > 0 ? 1 : 0, idle: 1, quiet: 0, closed: 2 },
        needs_you: needs,
        open_items: needs + 3,
        last_activity_at: now - ago,
    });
    const projects = [
        project(
            2645,
            "Web/Mac design unification",
            "Phase 2 running: tokens merged and deploying; sign-in waits on your merge; sidebar, chat, tracker and settings are up for review.",
            1,
            1,
            6 * 60_000,
        ),
        project(
            2512,
            "Docs site launch",
            "On track for Wednesday morning. The branch is green; your approvals of the landing page and the changelog gate Sunday's checkpoint.",
            3,
            2,
            20 * 60_000,
        ),
        project(2301, "Billing export", null, 0, 0, 2 * 86_400_000),
    ];
    const mission = (num: number, title: string, status: string | null, activity: string, needs: number) => ({
        id: `ms_${num}`,
        num,
        state: "open",
        title,
        body: "",
        close_summary: null,
        closed_by: null,
        closed_over_open_items: 0,
        origin_convo_id: "c1",
        created_by: "agent",
        created_at: now - 86_400_000,
        updated_at: now,
        last_milestone_at: now,
        closed_at: null,
        open_items: 3,
        needs_you: needs,
        conversations: 1,
        milestones: 4,
        last_milestone: null,
        status,
        activity,
    });
    const stub = client as unknown as Record<string, unknown>;
    for (const name of [
        "loadInbox",
        "loadMissions",
        "loadItem",
        "loadMemories",
        "loadMission",
        "loadProjects",
        "loadProject",
    ]) {
        stub[name] = async () => undefined;
    }
    const tracker = state as unknown as Record<string, unknown>;
    tracker.projects = projects;
    // Missions filed in no project, shown below the cards: one active, two quiet for over a week
    // (folded under "Quiet for over a week").
    tracker.missions = [
        { ...mission(1311, "Log retention clean-up", null, "idle", 0), project_id: null },
        { ...mission(1187, "Try a smaller base image", null, "quiet", 0), project_id: null },
        { ...mission(1102, "Archive the old status page", null, "quiet", 0), project_id: null },
    ];
    tracker.trackerView =
        trackerMode === "project"
            ? { open: true, view: "missions", selectedProjectId: 2645 }
            : { open: true, view: "missions" };
    // ?tracker=mission: a mission page with a status, both item groups and enough milestones to page.
    if (trackerMode === "mission") {
        tracker.trackerView = { open: true, view: "missions", selectedMissionId: 1706 };
        const steps = [
            "Projects dashboard and project page merged",
            "Settings sheet follows the Mac layout",
            "User: run phase 2 all the way through, missions included",
            "Tracker pane restyled with the new tokens",
            "Chat header and composer aligned",
            "Sidebar groups and session tags landed",
        ];
        const milestones = Array.from({ length: 24 }, (_, index) => ({
            id: `ml_${index}`,
            mission_id: "ms_1706",
            num: 3990 - index,
            kind: index % 6 === 2 ? "user_input" : "progress",
            title: index < steps.length ? steps[index] : `Review round ${24 - index} addressed`,
            body: index === 0 ? "Both pages read from the same project rollups." : "",
            convo_id: "c1",
            seq: 24 - index,
            device_id: 1,
            created_by: "agent",
            created_at: now - (index + 1) * 3 * 3_600_000,
        }));
        const ref = (num: number, kind: string, awaiting: string | null, title: string) => ({
            id: `it_${num}`,
            num,
            kind,
            state: "open",
            awaiting,
            title,
            origin_convo_id: "c1",
            updated_at: now - 3_600_000,
        });
        tracker.trackerMission = {
            mission: {
                ...mission(1706, "Unify matron-web and the Mac app design", null, "running", 1),
                body: "Bring the web client in line with the Mac app, one surface at a time.",
                status: "Step 7 (projects) in progress; steps 2 to 6 are open PRs waiting on **review**.",
                status_by: "agent",
                status_updated_at: now - 12 * 60_000,
                project_id: "pj_2645",
                project_num: 2645,
                open_items: 3,
                milestones: milestones.length,
            },
            milestones,
            items: [
                ref(3939, "question", "user", "Merge unify step 2: sign-in follows the Mac app?"),
                ref(3951, "task", "agent", "Screenshot every themed surface in dark mode"),
                ref(3944, "decision", null, "Tokens come from the Mac palette, not the old theme"),
            ],
            conversations: [
                { id: "c1", title: "Unify matron-web and the Mac app design", state: "running", box: "box-a" },
            ],
        };
        stub.fetchMissionClosedItems = async () => ({
            items: [
                { num: 3901, kind: "task", resolution: "done", title: "Audit every web surface against the Mac app" },
                { num: 3912, kind: "question", resolution: "answered", title: "Keep the old accent colour?" },
                { num: 3920, kind: "decision", resolution: "decided", title: "One design token file for both themes" },
            ].map((row) => ({
                id: `it_${row.num}`,
                state: "closed",
                awaiting: null,
                mission_id: "ms_1706",
                mission_num: 1706,
                origin_convo_id: "c1",
                updated_at: now - 86_400_000,
                ...row,
            })),
            cursor: null,
        });
    }
    if (trackerMode === "project") {
        tracker.trackerProject = {
            project: { ...projects[0], body: "Audit first, then the Mac app sets the direction and the web follows." },
            missions: [
                mission(
                    1706,
                    "Unify matron-web and the Mac app design",
                    "Step 7 (projects) in progress; steps 2 to 6 are open PRs.",
                    "running",
                    1,
                ),
                mission(1594, "Deploy matron-web to chat.example.com", null, "quiet", 0),
            ],
            needs_you: [
                {
                    id: "it_3939",
                    num: 3939,
                    kind: "question",
                    state: "open",
                    awaiting: "user",
                    title: "Merge unify step 2: sign-in follows the Mac app?",
                    origin_convo_id: "c1",
                    updated_at: now,
                    mission_id: "ms_1706",
                    mission_num: 1706,
                },
            ],
            recent_milestones: [
                {
                    id: "ml_1",
                    mission_id: "ms_1706",
                    num: 3946,
                    kind: "progress",
                    title: "Token PR merged and its deploy PR opened",
                    body: "",
                    convo_id: "c1",
                    seq: 1,
                    device_id: 1,
                    created_by: "agent",
                    created_at: now - 3_600_000,
                    mission_num: 1706,
                },
                {
                    id: "ml_2",
                    mission_id: "ms_1706",
                    num: 3668,
                    kind: "user_input",
                    title: "User: run phase 2 all the way through, missions included",
                    body: "",
                    convo_id: "c1",
                    seq: 2,
                    device_id: 1,
                    created_by: "agent",
                    created_at: now - 20 * 3_600_000,
                    mission_num: 1706,
                },
            ],
            sessions_by_box: { ash: 1, "build-box": 1 },
        };
    }
}

if (trackerMode === "memories" || trackerMode === "memory") {
    const now = Date.now();
    const memory = (name: string, type: string, description: string, body: string, ago: number, scope = "global") => ({
        id: `me_${name}`,
        name,
        type,
        description,
        body,
        scope,
        origin_convo_id: "c1",
        origin_device_id: 1,
        created_by: "agent",
        updated_by: "agent",
        created_at: now - ago,
        updated_at: now - ago,
    });
    const memories = [
        memory(
            "full-pr-urls",
            "feedback",
            "In chat and in item bodies, give PRs as full URLs and items as links, never a bare number.",
            "**Why:** bare numbers are dead text in the apps.\n\n**How to apply:** every PR mention.",
            3_600_000,
        ),
        memory(
            "style-guide",
            "reference",
            "The style guide lives in docs/style.md; follow it for new code.",
            "",
            86_400_000,
            "repo:web-app",
        ),
        memory(
            "lint-before-commit",
            "feedback",
            "Run the linter before every commit.",
            "",
            2 * 86_400_000,
            "coordinator,box:birch",
        ),
        memory("works-in-utc", "user", "Works in UTC and reads replies on the phone.", "", 5 * 86_400_000),
        memory(
            "morning-digest",
            "project",
            "Send one digest each morning instead of many small pings.",
            "**Why:** fewer interruptions.\n\n**How to apply:** batch anything that can wait until 9:00.",
            3 * 3_600_000,
            "coordinator",
        ),
        memory(
            "release-notes",
            "reference",
            "Release notes go in CHANGELOG.md under the next version.",
            "",
            9 * 86_400_000,
            "repo:web-app",
        ),
    ];
    const stub = client as unknown as Record<string, unknown>;
    for (const name of ["loadInbox", "loadMissions", "loadItem", "loadMemories", "loadMission"]) {
        stub[name] = async () => undefined;
    }
    const tracker = state as unknown as Record<string, unknown>;
    tracker.memories = [...memories].sort((a, b) => a.name.localeCompare(b.name));
    tracker.trackerView =
        trackerMode === "memory"
            ? { open: true, view: "memories", selectedMemoryName: fixtureParams.get("memory") ?? "full-pr-urls" }
            : { open: true, view: "memories" };
}

if (trackerMode === "inbox" || trackerMode === "item") {
    const day = 86_400_000;
    const now = Date.now();
    const baseItem = {
        state: "open",
        resolution: null,
        rank: 0,
        body: "",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: "c1",
        created_by: "agent",
        closed_at: null,
        mission_id: null,
        mission_num: null,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
    } as const;
    const items = [
        {
            ...baseItem,
            id: "it_1755",
            num: 1755,
            kind: "question",
            awaiting: "user",
            title: "Design audit done: confirm the phase 2 order and the five open design calls",
            body: "The side-by-side audit of matron-web against the Mac app is on a draft PR.",
            // Filed from another conversation than the selected one, so the context block shows
            // both the mission and the owner conversation.
            origin_convo_id: "c2",
            origin_device_id: 2,
            mission_id: "ms_1706",
            mission_num: 1706,
            comment_count: 2,
            has_image: true,
            created_at: now - 2 * 3_600_000,
            updated_at: now - 3_600_000,
        },
        {
            ...baseItem,
            id: "it_1694",
            num: 1694,
            kind: "task",
            awaiting: "agent",
            title: "matron-web: sign-in inputs overflow the card",
            body: "The inputs are wider than their panel: missing border-box sizing.",
            mission_id: "ms_1706",
            mission_num: 1706,
            created_at: now - day,
            updated_at: now - day,
        },
        {
            ...baseItem,
            id: "it_3646",
            num: 3646,
            kind: "decision",
            awaiting: null,
            title: "Warm dark ladder; teal button fills stay #0B6E7D in dark",
            body: "Three calls made to start phase 2 step 1.",
            created_at: now - 3 * day,
            updated_at: now - 3 * day,
        },
    ];
    const stub = client as unknown as Record<string, unknown>;
    for (const name of ["loadInbox", "loadMissions", "loadItem", "loadMemories", "loadMission"]) {
        stub[name] = async () => undefined;
    }
    const tracker = state as unknown as Record<string, unknown>;
    // The spare-allowance backlog tab: two tasks in order, the first already started.
    items.push(
        {
            ...baseItem,
            id: "it_1801",
            num: 1801,
            kind: "task",
            awaiting: "agent",
            rank: 1,
            labels: ["spare-allowance", "dispatched"],
            title: "Flaky-test hunt: storefront suite",
            created_at: now - 2 * day,
            updated_at: now - 3_600_000,
        } as (typeof items)[number],
        {
            ...baseItem,
            id: "it_1802",
            num: 1802,
            kind: "task",
            awaiting: "agent",
            rank: 2,
            labels: ["spare-allowance"],
            title: "Dependency upgrade sweep: infrastructure repo",
            created_at: now - 2 * day,
            updated_at: now - 2 * day,
        } as (typeof items)[number],
    );
    // ?consentrows=1: consent requests waiting on the user, each answered from its own row.
    // With ?stepup=1 the chat and spawn asks are aimed at a protected box: their Approve needs the
    // approval key, which only the iPhone and Mac apps hold.
    if (fixtureParams.has("consentrows")) {
        const stepUp = fixtureParams.has("stepup");
        const consentOf: Record<number, string> = { 1901: "chat", 1902: "spawn", 1903: "transfer" };
        const ask = (num: number, title: string, body: string, origin: string): (typeof items)[number] =>
            ({
                consent: consentOf[num],
                ...(stepUp && num !== 1903 ? { step_up: true, subject: { op: consentOf[num], box: "box-a" } } : {}),
                ...baseItem,
                id: `it_${num}`,
                num,
                kind: "question",
                awaiting: "user",
                labels: ["consent"],
                actions: ["Approve", "Decline"],
                title,
                body,
                origin_convo_id: origin,
                created_at: now - 4 * 60_000,
                updated_at: now - 4 * 60_000,
            }) as (typeof items)[number];
        items.unshift(
            ask(1901, "box-b asks to chat with box-a — review", "**box-b** asks to open a chat with **box-a**.", "c2"),
            ask(
                1902,
                "Approve spawn on box-a — Run the suite and fix flakes",
                "**box-b** asks to start a new agent session on **box-a**.",
                "c2",
            ),
            ask(
                1903,
                "Approve file transfer: build.log (2.1 MB) from box-b to review",
                '**box-b** asks to send a file into the room "review".',
                "c3",
            ),
        );
    }
    tracker.inboxItems = items;
    tracker.missions = [
        {
            id: "ms_1706",
            num: 1706,
            state: "open",
            title: "Unify matron-web and the Mac app",
            name: "Web/Mac unify",
            body: "",
            close_summary: null,
            closed_by: null,
            closed_over_open_items: 0,
            origin_convo_id: "c1",
            created_by: "agent",
            created_at: now - 9 * day,
            updated_at: now - day,
            last_milestone_at: null,
            closed_at: null,
            open_items: 2,
            needs_you: 1,
            conversations: 6,
            milestones: 0,
            last_milestone: null,
        },
    ];
    tracker.trackerView =
        trackerMode === "item" ? { open: true, view: "inbox", selectedItemId: 1755 } : { open: true, view: "inbox" };
    if (trackerMode === "item") {
        // ?working=running|queued|behind: the indicator at the foot of the thread while the owning
        // session is mid-turn, between the user's tap and the turn starting, or while the tap
        // waits behind a turn that started before it.
        const workingParam = fixtureParams.get("working");
        const working =
            workingParam === "running"
                ? { state: "running", since: now - 20_000, until: null }
                : workingParam === "queued"
                  ? { state: "queued", since: now - 2_000, until: now + 10 * 60_000 }
                  : workingParam === "behind"
                    ? { state: "queued", since: now - 2_000, until: null, behind_turn: true }
                    : null;
        // ?actions=offered|chosen: the item's own one-tap answers under its body, untapped or with
        // the user's choice marked (the item then waits on the agent).
        const actionsParam = fixtureParams.get("actions");
        // ?actions=stepup: the item's answers need the approval key, so they are shown but not
        // tappable here.
        const itemActions =
            actionsParam === "stepup"
                ? {
                      actions: ["Merge", "Hold"],
                      chosen_action: null,
                      awaiting: "user",
                      step_up: true,
                      subject: { op: "merge" },
                  }
                : actionsParam === "offered" || actionsParam === "chosen"
                  ? {
                        actions: ["Confirm the order", "Discuss first"],
                        chosen_action: actionsParam === "chosen" ? "Confirm the order" : null,
                        awaiting: actionsParam === "chosen" ? "agent" : "user",
                    }
                  : {};
        tracker.trackerItem = {
            item: { ...items[0], working, ...itemActions },
            comments: [
                {
                    id: "cm_1",
                    item_id: "it_1755",
                    author: "user",
                    device_id: 1,
                    kind: "comment",
                    body: "looks good, but leave the missions view until the desktop card layout is settled",
                    attachments: [],
                    meta: null,
                    created_at: now - 90 * 60_000,
                },
                {
                    id: "cm_2",
                    item_id: "it_1755",
                    author: "agent",
                    device_id: 2,
                    kind: "comment",
                    body: "Recorded. Phase 2 order and the five recommendations stand as proposed, with **missions on hold** until the Mac card dashboard is settled.",
                    attachments: [],
                    meta: null,
                    created_at: now - 88 * 60_000,
                    device_name: "workstation",
                    convo_id: "c1",
                    convo_title: "Web and Mac unify plan",
                },
                // A second session on another box in the same thread: the header tells them apart.
                {
                    id: "cm_3",
                    item_id: "it_1755",
                    author: "agent",
                    device_id: 3,
                    kind: "comment",
                    body: "The Mac card layout is on a branch; I will post here when it is ready to compare.",
                    attachments: [],
                    meta: null,
                    created_at: now - 40 * 60_000,
                    device_name: "build-box",
                    convo_id: "c-mac-cards",
                    convo_title: "Mac card dashboard: settle the layout before the missions view",
                },
                {
                    id: "cm_4",
                    item_id: "it_1755",
                    author: "agent",
                    device_id: 3,
                    kind: "comment",
                    body:
                        fixtureParams.get("images") === "1"
                            ? "The divider at full size:\n\n![](attachment:fixture-photo-2)\n\nAnd the two crops:"
                            : "A comment whose session is not named shows the box alone.",
                    // ?images=1: an inline image and two trailing ones, each captioned `name · size`.
                    attachments:
                        fixtureParams.get("images") === "1"
                            ? [
                                  {
                                      blob_ref: "fixture-photo-2",
                                      mime: "image/png",
                                      name: "divider_4867x3071_final_export_for_print_reviewed_v2.png",
                                      size: 40_789_000,
                                      width: 320,
                                      height: 240,
                                  },
                                  {
                                      blob_ref: "fixture-photo-4",
                                      mime: "image/png",
                                      name: "crop-left.png",
                                      size: 812_000,
                                  },
                                  {
                                      blob_ref: "fixture-photo-6",
                                      mime: "image/jpeg",
                                      name: "Screenshot 2026-10-22 at 09.14.03.jpg",
                                      size: 2_300_000,
                                  },
                              ]
                            : fixtureParams.get("files") === "1"
                              ? FIXTURE_FILES.map(({ blob_ref, mime, name, text }) => ({
                                    blob_ref,
                                    mime,
                                    name,
                                    size: text.length,
                                }))
                              : [],
                    meta: null,
                    created_at: now - 20 * 60_000,
                    device_name: "build-box",
                },
                // ?edited=1: a reply the user cancelled before the agent read it, then sent again
                // edited. The edit names it in `replaces`, so the thread shows the edit alone.
                ...(fixtureParams.get("edited") === "1"
                    ? [
                          {
                              id: "cm_5",
                              item_id: "it_1755",
                              author: "user",
                              device_id: 1,
                              kind: "comment",
                              body: "Compare them side by side on Friday",
                              attachments: [],
                              meta: null,
                              created_at: now - 10 * 60_000,
                          },
                          {
                              id: "cm_6",
                              item_id: "it_1755",
                              author: "user",
                              device_id: 1,
                              kind: "comment",
                              body: "Compare them side by side on Thursday, before the review",
                              attachments: [],
                              meta: null,
                              created_at: now - 9 * 60_000,
                              replaces: "cm_5",
                          },
                      ]
                    : []),
            ],
        };
        // ?multiselect=open|answered: a multi-select question, its labels as tick rows with a Send,
        // unanswered or with the user's latest answer ticked and their answer in the thread. A
        // follow-up comment asks a second multi-select question of its own.
        const multiParam = fixtureParams.get("multiselect");
        if (multiParam === "open" || multiParam === "answered") {
            const answered = multiParam === "answered";
            const areas = ["Docs", "Billing", "Search", "Onboarding emails"];
            const checks = ["Unit tests", "Lint", "Visual diff"];
            tracker.trackerItem = {
                item: {
                    ...items[0],
                    id: "it_1755",
                    title: "Which areas should the next release cover?",
                    body: "Tick every area you want in this release; the rest move to the next one.",
                    actions: areas,
                    multi_select: true,
                    chosen_action: answered ? "Docs" : null,
                    chosen_actions: answered ? ["Docs", "Search"] : [],
                    awaiting: answered ? "agent" : "user",
                    has_image: false,
                    working: null,
                },
                comments: [
                    {
                        id: "cm_m1",
                        item_id: "it_1755",
                        author: "agent",
                        device_id: 2,
                        kind: "comment",
                        body: "And which checks should gate the release build?",
                        attachments: [],
                        meta: null,
                        created_at: now - 30 * 60_000,
                        device_name: "box-a",
                        convo_id: "c1",
                        convo_title: "Release planning",
                        actions: checks,
                        multi_select: true,
                        chosen_action: answered ? "Unit tests" : null,
                        chosen_actions: answered ? ["Unit tests", "Visual diff"] : [],
                    },
                    ...(answered
                        ? [
                              {
                                  id: "cm_m2",
                                  item_id: "it_1755",
                                  author: "user",
                                  device_id: 1,
                                  kind: "comment",
                                  body: "Docs, Search",
                                  attachments: [],
                                  meta: null,
                                  created_at: now - 12 * 60_000,
                                  action: "Docs",
                                  selected: ["Docs", "Search"],
                                  reply_to: null,
                              },
                              {
                                  id: "cm_m3",
                                  item_id: "it_1755",
                                  author: "user",
                                  device_id: 1,
                                  kind: "comment",
                                  body: "Unit tests, Visual diff",
                                  attachments: [],
                                  meta: null,
                                  created_at: now - 11 * 60_000,
                                  action: "Unit tests",
                                  selected: ["Unit tests", "Visual diff"],
                                  reply_to: "cm_m1",
                              },
                          ]
                        : []),
                ],
            };
        }
        // ?consent=waiting|missing|started|elsewhere: a spawn consent item with the ask's card
        // answerable inside it, its card not synced yet, started (closed, with the outcome), or
        // closed with no outcome here (answered on another device). Approve never settles, so a
        // click shows the sending state.
        const consentParam = fixtureParams.get("consent");
        if (consentParam) {
            const closed = consentParam === "started" || consentParam === "elsewhere";
            const consentItem = {
                ...baseItem,
                id: "it_42",
                num: 42,
                kind: "question",
                state: closed ? "closed" : "open",
                resolution: closed ? "decided" : null,
                awaiting: closed ? null : "user",
                title: "Start a session on box-a to run the test suite?",
                // The journal's plain-text copy of the request, for places that cannot draw the card.
                body: [
                    "**box-b** asks to start a new agent session on **box-a**.",
                    "",
                    "- **Box:** box-a",
                    "- **Directory:** `/srv/app`",
                    "- **Agent:** Claude",
                    "- **Model:** opus",
                    "",
                    "**Task the new session will be given, verbatim:**",
                    "",
                    "```",
                    "Run the full test suite on box-a, find the three flaky tests in the sync module and fix them.",
                    "Open a pull request with the fixes.",
                    "```",
                    "",
                    "**To answer:** tap **Approve** or **Decline** here, or on the spawn card in the conversation.",
                ].join("\n"),
                labels: ["consent"],
                links: [{ url: "matron://consent/spawn/sp_42", title: "Spawn request" }],
                origin_convo_id: "c2",
                origin_device_id: 2,
                created_at: now - 6 * 60_000,
                updated_at: now - 5 * 60_000,
                closed_at: closed ? now - 60_000 : null,
            };
            const request = {
                seq: 900,
                convo_id: "c2",
                ts: now - 6 * 60_000,
                sender: "agent:box-b",
                type: "permission_request",
                payload: {
                    kind: "agent_spawn",
                    request_id: "sp_42",
                    from_name: "box-b",
                    from_convo_title: "Fix the flaky tests",
                    target_name: "box-a",
                    workdir: "/srv/app",
                    topic: "Run the suite and fix flakes",
                    task: "Run the full test suite on box-a, find the three flaky tests in the sync module and fix them.\nOpen a pull request with the fixes.",
                    agent: "claude",
                    model: "opus",
                    effort: "high",
                    effort_source: "box_default",
                },
            };
            const outcome =
                consentParam === "started" ? { request_id: "sp_42", outcome: "started", room_id: "c1" } : null;
            stub.spawnConsentRows = async () => ({ request: consentParam === "missing" ? null : request, outcome });
            stub.answerAgentSpawn = () => new Promise(() => undefined);
            tracker.inboxItems = [consentItem, ...items];
            tracker.trackerView = { open: true, view: "inbox", selectedItemId: 42 };
            tracker.trackerItem = { item: consentItem, comments: [] };
        }
        // ?contributor=1: an item bob's agent filed in one of the user's missions under a
        // contribute share, with bob's own reply and the user's answer.
        if (fixtureParams.get("contributor") === "1") {
            const contributed = {
                ...baseItem,
                id: "it_61",
                num: 61,
                kind: "question",
                awaiting: "user",
                title: "Use the dark theme for the docs screenshots?",
                body: "The light screenshots show banding on the header gradient. Dark hides it and reads just as well.",
                mission_id: "ms_1706",
                mission_num: 1706,
                origin_device_id: 0,
                created_at: now - 3 * 3_600_000,
                updated_at: now - 20 * 60_000,
                comment_count: 2,
                last_comment_at: now - 20 * 60_000,
                contributor: { name: "bob", via: "agent" },
            };
            const contributedComment = (id: string, over: Record<string, unknown>) => ({
                id,
                item_id: "it_61",
                author: "agent",
                device_id: 0,
                kind: "comment",
                attachments: [],
                meta: null,
                convo_id: null,
                ...over,
            });
            tracker.inboxItems = [contributed, ...items];
            tracker.trackerView = { open: true, view: "inbox", selectedItemId: 61 };
            tracker.trackerItem = {
                item: contributed,
                comments: [
                    contributedComment("cm_61a", {
                        body: "I checked both sets on the big monitor: dark is the clear winner.",
                        created_at: now - 2 * 3_600_000,
                        contributor: { name: "bob", via: "user" },
                        attribution: "bob",
                    }),
                    contributedComment("cm_61b", {
                        author: "user",
                        device_id: 1,
                        body: "Agreed on dark. Can you send the updated screenshots once they are taken?",
                        created_at: now - 20 * 60_000,
                    }),
                ],
            };
        }
    }
}

// A real helper thread (`?sub=real-*`): the header's context gauge goes through the client's own
// helper correction (statusFor), from the statuses a pre-#81 bridge publishes.
if (subScenario === "real-claude" || subScenario === "real-tests") {
    const internals = client as unknown as {
        statuses: Map<string, SessionStatus>;
        statusFor: (id: string) => SessionStatus | undefined;
    };
    internals.statuses.set("p1", REAL_STATUS.parent);
    internals.statuses.set(state.selectedConversationId!, REAL_STATUS.child);
    state.sessionStatus =
        typeof internals.statusFor !== "function" || new URLSearchParams(location.search).has("rawctx")
            ? REAL_STATUS.child
            : internals.statusFor.call(client, state.selectedConversationId!);
}

// ?rooms=1 puts the selected conversation in two agent-chat rooms (the header's "Rooms · 2") and
// answers the journal's notification settings: one room silenced, the selected chat muted for an
// hour, so the bell, the rooms list and Settings → Notifications show their states.
if (fixtureParams.get("rooms") === "1") {
    const now = Date.now();
    state.conversations = [
        ...state.conversations,
        {
            id: "r1",
            title: "↔️ [r1] Release checklist",
            agent_device_id: 1,
            session_state: "running",
            last_seq: 9,
            unread_count: 0,
            snippet: "box-b: migrations are green on staging",
            created_at: now - 3 * 3600_000,
            last_ts: now - 4 * 60_000,
            read_up_to_seq: 9,
            participants: [1, 2],
            participant_convos: ["c1", "c3"],
        },
        {
            id: "r2",
            title: "🔗 [r2] Schema review",
            agent_device_id: 2,
            session_state: "waiting",
            last_seq: 4,
            unread_count: 0,
            snippet: "Agreed: keep the old column for one release",
            created_at: now - 26 * 3600_000,
            last_ts: now - 5 * 3600_000,
            read_up_to_seq: 4,
            participants: [1, 2],
            participant_convos: ["c2", "c1"],
        },
    ];
    const notify = {
        mode: "coordinator",
        events: {
            prompts: true,
            questions: true,
            notices: true,
            coordinator_done: true,
            other_done: false,
            stopped: false,
            rooms: false,
            activity: false,
        },
        has_coordinator: true,
        device_level: "all",
        convos: [
            { convo_id: "c1", level: "needs_me", mute_until: now + 3600_000 },
            { convo_id: "r2", level: "none", mute_until: null },
        ],
    };
    const api = JournalApi.prototype as unknown as Record<string, unknown>;
    api.notifySettings = async () => notify;
    api.coordinator = async () => ({ convo_id: "c2", consent: true });
    // A save is accepted; the shots do not change anything.
    api.updateNotify = async () => notify;
}

// ?badges=1: the conversation list's needs-you counts and "New" marker, and the Projects badge in
// the rail. Two questions from c2 and one from c1 wait on the user (two of them on a mission), and
// c3 arrived without the user starting it and has not been opened.
if (fixtureParams.get("badges") === "1") {
    const now = Date.now();
    const question = (id: string, origin: string, missionId: string | null): Record<string, unknown> => ({
        id,
        num: 0,
        kind: "question",
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: 0,
        title: "Pick one",
        body: "",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: origin,
        created_by: "agent",
        created_at: now,
        updated_at: now,
        closed_at: null,
        mission_id: missionId,
        mission_num: null,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
    });
    const tracker = state as unknown as Record<string, unknown>;
    tracker.inboxItems = [question("it_a", "c2", "ms_a"), question("it_b", "c2", null), question("it_c", "c1", "ms_b")];
    state.newConversationIds = new Set(["c3"]);
}

// Stub the new-session data path so a driver click on "New session" reaches the folders
// form (agent → recent folders) where the themed inputs / checkbox / Start live.
// The Ops page (`openOps(mode)`) swaps in its own box roster, parsed exactly as GET /devices is.
let opsMode: OpsFixtureMode | null = null;
(client as unknown as { listAgents: () => Promise<unknown[]> }).listAgents = async () =>
    opsMode
        ? opsDevices(opsMode).map((d) => {
              const raw = d as Record<string, unknown>;
              const status = parseBoxStatus(raw.status);
              return status ? { ...raw, status } : raw;
          })
        : [
              {
                  device_id: "dev-local",
                  connected: true,
                  label: "workstation",
                  hostname: "workstation",
                  name: "workstation",
              },
          ];
(client as unknown as { journalMetrics: () => Promise<unknown> }).journalMetrics = async () =>
    parseMetrics({
        user: { head_seq: opsMetrics.head_seq, devices: opsMetrics.devices },
        sockets_connected: opsMetrics.sockets_connected,
        journal_row_count: opsMetrics.journal_row_count,
        db_file_size_bytes: opsMetrics.db_file_size_bytes,
    });
(client as unknown as { opsSnapshot: (id: number, section: OpsSection) => Promise<unknown> }).opsSnapshot = async (
    id,
    section,
) => sectionStateFromReply(section, await opsReply(opsMode ?? "ok", id, section));
// Boxes: the usage history, and a Wake that finds the box booting.
(client as unknown as { usageTokens: (query?: string) => Promise<unknown> }).usageTokens = async (query) =>
    opsUsageTokens(query);
(client as unknown as { usageHistory: () => Promise<unknown> }).usageHistory = async () =>
    opsUsageHistory(opsMode ?? "fleet");
(client as unknown as { probeAgent: () => Promise<unknown> }).probeAgent = async () => "booting";
// The offer carries the agent switch and the model / effort pickers; `?newSessionAgents=1`
// offers Claude only (no switch), as a box without Codex does.
(client as unknown as { newSessionOffer: () => Promise<unknown> }).newSessionOffer = async () => ({
    folders: [
        { path: "/srv/app/web", last_used: Date.now() - 150 * 60_000 },
        { path: "/srv/app/api", last_used: Date.now() - 3 * 24 * 60 * 60_000 },
        { path: "/srv/app", last_used: null },
    ],
    agentOptions:
        new URLSearchParams(window.location.search).get("newSessionAgents") === "1"
            ? [{ value: "claude", label: "Claude" }]
            : [
                  { value: "claude", label: "Claude" },
                  { value: "codex", label: "Codex" },
              ],
    defaultAgent: "claude",
    modelOptions: [
        { value: "opus", label: "Opus" },
        { value: "sonnet", label: "Sonnet" },
        { value: "haiku", label: "Haiku" },
    ],
    defaultModel: "opus",
    effortOptions: [
        { value: "low", label: "Low" },
        { value: "medium", label: "Medium" },
        { value: "high", label: "High" },
        { value: "xhigh", label: "X-High" },
        { value: "max", label: "Max" },
    ],
    defaultEffort: "high",
});

// Settings → Coordinator shows the consent-approval switch (on); a flip just moves it. Stop session
// on a Coordinator-approved spawn "sends" at once, or fails with ?stop=fail.
{
    const stub = client as unknown as Record<string, unknown>;
    const patch = (update: Partial<ClientState>): void =>
        (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch(update);
    state.coordinatorConsent = { enabled: true };
    stub.loadCoordinatorConsent = async () => undefined;
    stub.setCoordinatorConsent = async (enabled: boolean) => patch({ coordinatorConsent: { enabled } });
    const stopFails = fixtureParams.get("stop") === "fail";
    stub.sendMessage = async () => !stopFails;
}

// The Coordinator is c2 (its unread count badges the rail entry); ?coordinator=none leaves it
// unset, so the rail entry and Settings offer the chooser. The Routines sheet lists the starter
// set: a pause flips the row, Run now is accepted, and saves and deletes land in the list.
{
    const stub = client as unknown as Record<string, unknown>;
    const patch = (update: Partial<ClientState>): void =>
        (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch(update);
    const now = Date.now();
    const day = new Date(now);
    const at = (offsetDays: number, hour: number, minute: number): number =>
        new Date(day.getFullYear(), day.getMonth(), day.getDate() + offsetDays, hour, minute).getTime();
    const base = { tz: "Europe/London", origin: "seed", created_at: now - 9 * 86_400_000, updated_at: now };
    const routines: Routine[] = [
        {
            ...base,
            id: "rt_1",
            name: "daily-sweep",
            title: "Daily sweep",
            schedule: "5 7 * * *",
            trigger: null,
            prompt: "Follow the daily-sweep section of the playbook.",
            enabled: true,
            next_at: at(1, 7, 5),
            last_fired_at: now - 5 * 3_600_000,
            last_outcome: "applied now",
        },
        {
            ...base,
            id: "rt_2",
            name: "deploy-window",
            title: "Deploy window",
            schedule: "30 18 * * 1-5",
            trigger: null,
            prompt: "Follow the deploy-window section of the playbook.",
            enabled: false,
            next_at: null,
            last_fired_at: now - 2 * 86_400_000,
            last_outcome: "applied deferred",
        },
        {
            ...base,
            id: "rt_3",
            name: "disk-low",
            title: "Disk low",
            schedule: null,
            trigger: { kind: "disk_under", threshold: 20 },
            prompt: "Follow the disk-low section of the playbook.",
            enabled: true,
            next_at: null,
            last_fired_at: now - 40 * 60_000,
            last_outcome: "failed agent_unreachable",
        },
        {
            ...base,
            id: "rt_4",
            name: "project-status",
            title: "Project status",
            schedule: "0 8,17 * * *",
            trigger: null,
            prompt: "Follow the project-status section of the playbook.",
            enabled: true,
            next_at: at(0, 17, 0) > now ? at(0, 17, 0) : at(1, 8, 0),
            last_fired_at: null,
            last_outcome: null,
        },
        {
            ...base,
            id: "rt_5",
            name: "stalled-session",
            title: "Stalled session",
            schedule: null,
            trigger: { kind: "stalled", threshold: 120 },
            prompt: "Follow the stalled-session section of the playbook.",
            enabled: true,
            next_at: null,
            last_fired_at: null,
            last_outcome: null,
        },
        {
            ...base,
            id: "rt_6",
            name: "spare-allowance",
            title: "Spare weekly allowance before its reset",
            schedule: null,
            trigger: {
                kind: "allowance_expiring",
                threshold: 50,
                tiers: [
                    { unusedPct: 50, hoursLeft: 12 },
                    { unusedPct: 25, hoursLeft: 2 },
                ],
            },
            prompt: "Routine spare-allowance: follow the Spare weekly allowance section of your playbook.",
            enabled: true,
            next_at: null,
            last_fired_at: null,
            last_outcome: null,
        },
    ];
    state.coordinatorConvoId = fixtureParams.get("coordinator") === "none" ? null : "c2";
    const current = (): Routine[] => client.getSnapshot().routines?.list ?? routines;
    const setList = (list: Routine[]): void =>
        patch({ routines: { list: [...list].sort((a, b) => a.name.localeCompare(b.name)), unsupported: false } });
    stub.coordinatorConversationId = async () => client.getSnapshot().coordinatorConvoId ?? null;
    stub.setCoordinator = async (convoId: string | null) => {
        patch({ coordinatorConvoId: convoId });
        return undefined;
    };
    stub.loadRoutines = async () => setList(current());
    stub.watchRoutines = () => {
        setList(current());
        return () => undefined;
    };
    stub.setRoutineEnabled = async (id: string, enabled: boolean) => {
        setList(
            current().map((row) => (row.id === id ? { ...row, enabled, next_at: enabled ? row.next_at : null } : row)),
        );
        return undefined;
    };
    stub.runRoutine = async () => null;
    stub.deleteRoutine = async (id: string) => {
        setList(current().filter((row) => row.id !== id));
        return undefined;
    };
}

// Settings → Devices: a made-up roster (this browser, a phone, two agent boxes). Rename, tag and
// revoke edit it in place. Add Agent previews any full code as a request from a fixture host and
// the box "connects" on the first poll; Link a Device shows a fixed code, and with ?link=claimed a
// device asks to sign in on the first poll.
{
    const stub = client as unknown as Record<string, unknown>;
    const now = Date.now();
    let roster = [
        {
            device_id: 1,
            kind: "client",
            name: "Browser",
            created_at: now - 9 * DAY_MS,
            lag: 0,
            last_seen_at: now,
            connected: true,
            is_self: true,
        },
        {
            device_id: 3,
            kind: "client",
            name: "Phone",
            created_at: now - 4 * DAY_MS,
            lag: 12,
            last_seen_at: now - 2 * 3600_000,
            connected: false,
            is_self: false,
        },
        {
            device_id: 2,
            kind: "agent",
            name: "box-a",
            tag_char: "a",
            created_at: now - 30 * DAY_MS,
            lag: 0,
            last_seen_at: now - 60_000,
            connected: true,
            is_self: false,
        },
        {
            device_id: 4,
            kind: "agent",
            name: "box-b",
            tag_char: null,
            created_at: now - 20 * DAY_MS,
            lag: 0,
            last_seen_at: now - 3 * DAY_MS,
            connected: false,
            is_self: false,
        },
    ];
    const edit = (id: number, change: Record<string, unknown>): void => {
        roster = roster.map((device) => (device.device_id === id ? { ...device, ...change } : device));
    };
    stub.listDevices = async () => roster;
    stub.renameDevice = async (id: number, name: string) => edit(id, { name });
    stub.setDeviceTag = async (id: number, tag: string | null) => edit(id, { tag_char: tag });
    stub.revokeDevice = async (device: { device_id: number }) => {
        roster = roster.filter((entry) => entry.device_id !== device.device_id);
    };
    stub.pairPreview = async () => ({ requester_ip: "box-c.example.com", expires_in: 540 });
    stub.pairApprove = async (_code: string, name: string, tag: string | null) => {
        roster = [
            ...roster,
            {
                device_id: 5,
                kind: "agent",
                name,
                tag_char: tag,
                created_at: Date.now(),
                lag: 0,
                last_seen_at: Date.now(),
                connected: true,
                is_self: false,
            },
        ];
    };
    stub.linkStart = async () => ({ link_code: "KTNM-3VQ8", expires_in: 300 });
    stub.linkStatus = async () =>
        fixtureParams.get("link") === "claimed"
            ? { status: "claimed", device_name: "Laptop", requester_ip: "laptop.example.com", expires_in: 280 }
            : { status: "waiting", expires_in: 290 };
    stub.linkApprove = async () => undefined;
    stub.linkDeny = async () => undefined;
    // Settings → Security: two-factor on, and Change Password… accepts "old-password" as the
    // current password (anything else is a wrong password), signing out the phone when asked.
    // ?tfa=off starts with it off (Set Up…); ?tfa=required has it required for everyone.
    let tfaOn = fixtureParams.get("tfa") !== "off";
    let tfaRequired = fixtureParams.get("tfa") === "required";
    stub.twoFactorStatus = async () => ({
        enabled: tfaOn,
        enabled_at: tfaOn ? now - 12 * DAY_MS : null,
        recovery_codes_left: tfaOn ? 8 : 0,
        required: tfaRequired,
        available: true,
    });
    const fixtureCodes = Array.from({ length: 10 }, (_, i) => `ab${i}k-${i}xq${9 - i}`);
    stub.twoFactorSetup = async () => ({
        secret: "JBSWY3DPEHPK3PXP",
        otpauth_uri: "otpauth://totp/Matron:alice?secret=JBSWY3DPEHPK3PXP&issuer=Matron",
        issuer: "Matron",
        account: "alice",
    });
    stub.twoFactorEnable = async () => {
        tfaOn = true;
        return { recovery_codes: fixtureCodes, signed_out: 0 };
    };
    stub.twoFactorRecoveryCodes = async () => ({ recovery_codes: fixtureCodes });
    stub.twoFactorDisable = async () => {
        tfaOn = false;
    };
    stub.twoFactorPolicy = async (required: boolean) => {
        tfaRequired = required;
    };
    // ?admin=1 makes the fixture account an admin, so Settings → Users shows.
    stub.isAdmin = async () => fixtureParams.has("admin");
    stub.changePassword = async (current: string, _next: string, signOutOthers: boolean) => {
        if (current !== "old-password") throw new JournalApiError("That password is incorrect.", 401, "bad_password");
        if (!signOutOthers) return { signed_out: 0 };
        roster = roster.filter((device) => device.is_self || device.kind === "agent");
        return { signed_out: 1 };
    };
    // Email address: ?email=none starts without one; "old-password" is the right password here too.
    let accountEmail: string | null = fixtureParams.get("email") === "none" ? null : "operator@example.com";
    stub.accountEmail = async () => ({ email: accountEmail, reset_by_email: !fixtureParams.has("nomail") });
    stub.setAccountEmail = async (password: string, email: string | null) => {
        if (password !== "old-password") throw new JournalApiError("That password is incorrect.", 401, "bad_password");
        if (email === "alice@example.com") {
            throw new JournalApiError("Another account already uses that address.", 409, "email_taken");
        }
        accountEmail = email;
        return { email };
    };
    let users = [
        { id: 1, name: "alice", email: "alice@example.com", is_admin: true },
        { id: 2, name: "bob", email: null as string | null, is_admin: false },
        { id: 3, name: "carol", email: "carol@example.com", is_admin: false },
        { id: 4, name: "operator", email: accountEmail, is_admin: true },
    ];
    stub.listUsers = async () => users;
    stub.setUserEmail = async (id: number, email: string | null) => {
        users = users.map((user) => (user.id === id ? { ...user, email } : user));
        return users.find((user) => user.id === id);
    };
    // Password reset: the server mails links; a reset link whose token is "spent" has been used,
    // and one whose token is "weak" turns down any new password as too weak.
    stub.forgotPasswordEnabled = async () => true;
    stub.forgotPassword = async () => undefined;
    stub.resetPassword = async (_server: string, token: string) => {
        if (token === "spent") throw new JournalApiError("This link has expired.", 400, "invalid_token");
        if (token === "weak") throw new JournalApiError("Too weak.", 400, "weak_password");
    };
}

// Media stubs: a short generated tone for the voice note, a 404 for the reaped blob.
function toneWav(seconds = 2, rate = 8000): Blob {
    const samples = seconds * rate;
    const view = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (offset: number, value: string): void =>
        [...value].forEach((ch, i) => view.setUint8(offset + i, ch.charCodeAt(0)));
    text(0, "RIFF");
    view.setUint32(4, 36 + samples * 2, true);
    text(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, Math.sin((i / rate) * 2 * Math.PI * 440) * 8000, true);
    return new Blob([view.buffer], { type: "audio/wav" });
}
// A generated "photo" (a gradient with a few shapes) for the media browser's thumbnails.
function fixturePhoto(seed: number): Promise<Blob> {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext("2d")!;
    const hue = (seed * 47) % 360;
    const gradient = ctx.createLinearGradient(0, 0, 320, 240);
    gradient.addColorStop(0, `hsl(${hue} 60% 62%)`);
    gradient.addColorStop(1, `hsl(${(hue + 60) % 360} 55% 38%)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 320, 240);
    ctx.fillStyle = "rgb(255 255 255 / 35%)";
    for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(((seed + 1) * 70 * (i + 1)) % 320, ((seed + 3) * 40 * (i + 2)) % 240, 18 + i * 9, 0, Math.PI * 2);
        ctx.fill();
    }
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), "image/png"));
}

// ?filelinks=1: an agent message with the file links agents post (a Files deep link and a signed
// bridge viewer link), for shooting where a click on each opens.
if (fixtureParams.get("filelinks") === "1") {
    const at = events[events.length - 1].ts;
    const token = btoa(JSON.stringify({ path: "/home/user/workspace/diagram.png", exp: 4102444800 }))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    events.push({
        seq: 950,
        convo_id: "c1",
        ts: at + 60_000,
        sender: "agent:claude",
        type: "text",
        payload: {
            body: [
                "Report is ready.",
                "",
                `📁 Preview README.md: ${window.location.origin}/#files=${encodeURIComponent("/home/user/workspace/README.md")}`,
                "",
                `Diagram: [diagram.png](https://files.example.com/view?token=${token}.sig)`,
            ].join("\n"),
        },
    });
}

// ?subchats=1: a "Subtask" line in the deploy chat that opens its subagent, which has a transcript
// of its own for the pane beside the chat. ?media=1: photos, files and links for the media
// browser. ?pane=1 opens the subagent pane on load.
const subagentEvents: JournalEvent[] = [];
if (fixtureParams.get("subchats") === "1") {
    conversations.push({
        id: "s3",
        title: "audit auth call sites",
        agent_device_id: 1,
        session_state: "running",
        last_seq: 3,
        unread_count: 0,
        snippet: "11 of 14 handlers checked",
        created_at: 2,
        parent_convo_id: "c1",
        read_up_to_seq: 3,
    });
    const at = events[events.length - 1].ts;
    events.push(
        {
            seq: 900,
            convo_id: "c1",
            ts: at + 60_000,
            sender: "agent:claude",
            type: "text",
            payload: { body: "Checking every handler before the swap." },
        },
        {
            seq: 901,
            convo_id: "c1",
            ts: at + 61_000,
            sender: "agent:claude",
            type: "text",
            payload: { body: "🔀 Subtask: audit auth call sites" },
        },
        {
            seq: 902,
            convo_id: "c1",
            ts: at + 62_000,
            sender: "agent:claude",
            type: "text",
            payload: { body: "🔀 Subtask: docs sweep" },
        },
    );
    subagentEvents.push(
        {
            seq: 1,
            convo_id: "s3",
            ts: at + 61_500,
            sender: "agent:claude",
            type: "text",
            payload: { body: "Listing every route that reads the session cookie." },
        },
        {
            seq: 2,
            convo_id: "s3",
            ts: at + 62_500,
            sender: "agent:claude",
            type: "tool_output",
            payload: {
                command: "rg -l 'requireSession' src/routes",
                exit_code: 0,
                snippet: "src/routes/admin.ts\nsrc/routes/export.ts\nsrc/routes/upload.ts",
            },
        },
        {
            seq: 3,
            convo_id: "s3",
            ts: at + 63_500,
            sender: "agent:claude",
            type: "text",
            payload: {
                body: "11 of 14 handlers checked. `export.ts` skips the check on its **HEAD** route — flagging it for the parent.",
            },
        },
    );
}
if (fixtureParams.get("media") === "1") {
    const at = events[0].ts;
    for (let i = 0; i < 7; i++) {
        events.push({
            seq: 800 + i,
            convo_id: "c1",
            ts: at + i * 3_600_000,
            sender: i % 3 ? "agent:claude" : "user:operator",
            type: "image",
            payload: { blob_ref: `fixture-photo-${i}`, content_type: "image/png", caption: `Screenshot ${i + 1}` },
        });
    }
    events.push(
        {
            seq: 810,
            convo_id: "c1",
            ts: at + 8 * 3_600_000,
            sender: "agent:claude",
            type: "text",
            payload: {
                body: "Release notes are up: https://example.com/releases/1.12 — and the status page is https://status.example.com.",
            },
        },
        {
            seq: 811,
            convo_id: "c1",
            ts: at + 9 * 3_600_000,
            sender: "user:operator",
            type: "text",
            payload: { body: "Compare with [last week's run](https://example.com/runs/412)." },
        },
    );
    events.sort((left, right) => left.ts - right.ts);
}
{
    const stub = client as unknown as Record<string, unknown>;
    stub.conversationEvents = async (convoId: string): Promise<JournalEvent[]> =>
        convoId === "s3" ? subagentEvents : convoId === "c1" && fixtureParams.get("mediaEmpty") !== "1" ? events : [];
    if (fixtureParams.get("pane") === "1") state.subChatPane = { parentId: "c1", childId: "s3" };
}

const realMediaUrl = client.mediaUrl.bind(client);
client.mediaUrl = async (mediaId: string): Promise<string> => {
    const photo = /^fixture-photo-(\d+)$/.exec(mediaId);
    if (photo) return URL.createObjectURL(await fixturePhoto(Number(photo[1])));
    if (mediaId === "fixture-voice") return URL.createObjectURL(toneWav());
    if (mediaId === "fixture-gone") throw new JournalApiError("Not found", 404);
    return realMediaUrl(mediaId);
};

// ?notify=default|granted|denied: a stand-in for the browser's Notification API, so the
// Settings → Notifications group can be shot in each permission state.
const notifyParam = new URLSearchParams(window.location.search).get("notify");
if (notifyParam === "default" || notifyParam === "granted" || notifyParam === "denied") {
    class FixtureNotification {
        public static permission: NotificationPermission = notifyParam as NotificationPermission;
        public static requestPermission = async (): Promise<NotificationPermission> => {
            FixtureNotification.permission = "granted";
            return "granted";
        };
        public onclick: (() => void) | null = null;
        public close(): void {}
    }
    Object.defineProperty(window, "Notification", { value: FixtureNotification, configurable: true });
}

// ?context=large puts the open conversation past the compact threshold, so the
// "Large conversation" nudge shows under the header.
if (new URLSearchParams(window.location.search).get("context") === "large") {
    state.sessionStatus = {
        ...state.sessionStatus,
        context: { tokens: 512_300, window: 1_000_000, pct: 51 },
    };
}

// v6 options sheet: the box's start options (bridge recent_folders reply, parsed).
(client as unknown as { sessionOptions: () => Promise<unknown> }).sessionOptions = async () => ({
    folders: [
        { path: "/opt/matron/web-journal", last_used: 3 },
        { path: "/home/user/workspace", last_used: 2 },
        { path: "/opt/matron/journal", last_used: 1 },
    ],
    models: [
        { value: "opus", label: "Opus 4.5" },
        { value: "sonnet", label: "Sonnet 4.5" },
        { value: "haiku", label: "Haiku 4.5" },
    ],
    defaultModel: "opus",
    agents: ["claude", "codex"],
    defaultAgent: "claude",
});
// Keep session creation pending in the options-sheet fixture.
(client as unknown as { startSessionRpc: () => Promise<unknown> }).startSessionRpc = () => new Promise(() => undefined);
if (new URLSearchParams(window.location.search).get("remember") === "1")
    localStorage.setItem(
        "matron.newSessionDefaults.dev-local",
        JSON.stringify({ folder: "/home/user/workspace", model: "opus", agent: "claude" }),
    );

const params = new URLSearchParams(window.location.search);
document.documentElement.setAttribute("data-theme", params.get("theme") === "dark" ? "dark" : "light");

// A real (decodable) 8x8 PNG so the harness image-preview path renders a true thumbnail
// instead of a broken-image glyph (garbage bytes don't decode).
const PNG_8X8 =
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVR42mNkYPhfz0AEYBxVSF+Fo25EGwUAaOQF/S2Q6iEAAAAASUVORK5CYII=";
const imageFile = (name: string): File =>
    new File([Uint8Array.from(atob(PNG_8X8), (c) => c.charCodeAt(0))], name, { type: "image/png" });

// Stub mediaUrl for the §6 thread media events: image tiles decode this data URL (the frame
// reserves its box from the payload dims regardless of the decoded pixels), file tiles only
// call mediaUrl on click so their tiles render icon-first without hitting the network.
(client as unknown as { mediaUrl: (id: string) => Promise<string> }).mediaUrl = async (id: string) =>
    id.startsWith("img") ? `data:image/png;base64,${PNG_8X8}` : `data:application/octet-stream;base64,`;

const MIME: Record<string, string> = {
    md: "text/markdown",
    ts: "text/plain",
    png: "image/png",
    pdf: "application/pdf",
    txt: "text/plain",
    css: "text/css",
    zip: "application/zip",
    mp3: "audio/mpeg",
    mp4: "video/mp4",
};
const TEXT_EXT = new Set(["md", "ts", "txt", "css"]);
const extOf = (name: string): string => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
const MINIMAL_PDF =
    "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCAyMDAgMjAwXT4+CmVuZG9iagp4cmVmCjAgNAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCnRyYWlsZXIKPDwvU2l6ZSA0L1Jvb3QgMSAwIFI+PgpzdGFydHhyZWYKMTkwCiUlRU9GCg==";
const CODE_SAMPLE = [
    "export function greet(name: string): string {",
    "    // A short sample so CodePreview shows real highlighting.",
    "    const parts = [`Hello, ${name}!`, 'Welcome to Matron.'];",
    "    return parts.join(' ');",
    "}",
    "",
    "const answer = 42;",
].join("\n");
const README_SAMPLE = [
    "# Matron File Explorer",
    "",
    "Browse the working tree from **desktop or phone**, with inline preview.",
    "",
    "- Markdown, code, images, PDF, media",
    "- Path-jailed server-side; secrets never served",
    "",
    "```bash",
    "cat README.md",
    "```",
].join("\n");

const PDF_BYTES = Uint8Array.from(atob(MINIMAL_PDF.split(",")[1]), (c) => c.charCodeAt(0));
const mockFilesApi: FilesApiLike = {
    fileMeta: async (path: string): Promise<FileMeta> => {
        const name = path.slice(path.lastIndexOf("/") + 1);
        const ext = extOf(name);
        return {
            kind: "file",
            size: 1024,
            mtime: T * 1000,
            mime: MIME[ext] ?? "application/octet-stream",
            isText: TEXT_EXT.has(ext),
        };
    },
    textContent: async (path: string): Promise<string> => {
        if (path.endsWith(".md")) return README_SAMPLE;
        if (path.endsWith(".ts")) return CODE_SAMPLE;
        if (path.endsWith(".css")) return ":root {\n    --brand: #ffe500;\n}\n";
        return "Plain text notes.\nSecond line.\n";
    },
    fileBytes: async (path: string): Promise<ArrayBuffer> => {
        // The PDF preview wants real PDF bytes; text previews use the text sample.
        if (TEXT_EXT.has(extOf(path))) {
            return new TextEncoder().encode(await mockFilesApi.textContent(path)).buffer as ArrayBuffer;
        }
        const copy = new Uint8Array(PDF_BYTES.length);
        copy.set(PDF_BYTES);
        return copy.buffer;
    },
    contentUrl: async (path: string): Promise<string> => {
        if (path.endsWith(".png")) return `data:image/png;base64,${PNG_8X8}`;
        if (path.endsWith(".mp3")) return "data:audio/mpeg;base64,";
        if (path.endsWith(".mp4")) return "data:video/mp4;base64,";
        return "data:application/octet-stream;base64,";
    },
    download: async (): Promise<void> => {},
    dispose: (): void => {},
};
(client as unknown as { filesApi: () => FilesApiLike }).filesApi = () => mockFilesApi;
const patchState = (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch.bind(client);

// ── Tracker pane fixture (Phase 4) ──────────────────────────────────────────────────────────────
// Canned missions / inbox items / a mission detail / an item detail so the harness can shoot the
// four tracker surfaces (missions list, mission detail, inbox, item detail) in both themes without
// a live server. The fake client has no `api`, so the pane's load* effects no-op and this
// pre-patched store data is what renders (like the file preview fixture above).
const H = 3_600_000;
const trackerMissions: Mission[] = [
    {
        id: "ms_5",
        num: 5,
        state: "open",
        title: "Ship the tracker web port",
        body: "Port the Missions / Milestones / Decisions-Inbox surfaces onto the journal web client.",
        close_summary: null,
        closed_by: null,
        closed_over_open_items: 0,
        origin_convo_id: "c1",
        created_by: "agent",
        created_at: Date.now() - 40 * H,
        updated_at: Date.now() - 2 * H,
        last_milestone_at: Date.now() - 2 * H,
        closed_at: null,
        open_items: 3,
        needs_you: 2,
        conversations: 2,
        milestones: 4,
        last_milestone: {
            num: 11,
            title: "Approved the visual language",
            kind: "user_input",
            created_at: Date.now() - 2 * H,
        },
    },
    {
        id: "ms_6",
        num: 6,
        state: "open",
        title: "Backup rotation hardening",
        body: "",
        close_summary: null,
        closed_by: null,
        closed_over_open_items: 0,
        origin_convo_id: "c2",
        created_by: "agent",
        created_at: Date.now() - 90 * H,
        updated_at: Date.now() - 26 * H,
        last_milestone_at: Date.now() - 26 * H,
        closed_at: null,
        open_items: 0,
        needs_you: 0,
        conversations: 1,
        milestones: 2,
        last_milestone: { num: 8, title: "Cron entry verified", kind: "progress", created_at: Date.now() - 26 * H },
    },
    {
        id: "ms_4",
        num: 4,
        state: "closed",
        title: "Migrate to Postgres 17",
        body: "",
        close_summary: "pg_upgrade completed with zero errors; rollback point retained for a week.",
        closed_by: "user",
        closed_over_open_items: 1,
        origin_convo_id: "c3",
        created_by: "agent",
        created_at: Date.now() - 200 * H,
        updated_at: Date.now() - 120 * H,
        last_milestone_at: Date.now() - 130 * H,
        closed_at: Date.now() - 120 * H,
        open_items: 0,
        needs_you: 0,
        conversations: 1,
        milestones: 3,
        last_milestone: { num: 5, title: "Dry-run clean", kind: "progress", created_at: Date.now() - 130 * H },
    },
];

const trackerInboxItems: TrackerItem[] = [
    {
        id: "it_12",
        num: 12,
        kind: "question",
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: 0,
        title: "Which brand colour for the tracker accent?",
        body: "Yellow reads as the needs-you signal already — do we reuse it or introduce a second accent?",
        labels: ["design"],
        links: [],
        supersedes: null,
        origin_convo_id: "c1",
        created_by: "agent",
        created_at: Date.now() - 5 * H,
        updated_at: Date.now() - 1 * H,
        closed_at: null,
        mission_id: "ms_5",
        mission_num: 5,
        comment_count: 2,
        last_comment_at: Date.now() - 1 * H,
        attachments: [],
        has_image: false,
    },
    {
        id: "it_13",
        num: 13,
        kind: "decision",
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: 0,
        title: "Fold plug revenue into the dashboard balance?",
        body: "",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: "c2",
        created_by: "agent",
        created_at: Date.now() - 8 * H,
        updated_at: Date.now() - 3 * H,
        closed_at: null,
        mission_id: null,
        mission_num: null,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
    },
    {
        id: "it_14",
        num: 14,
        kind: "task",
        state: "open",
        resolution: null,
        awaiting: "agent",
        rank: 0,
        title: "Wire the WS invalidation for tracker markers",
        body: "Refetch only the loaded surface on item/mission/milestone frames.",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: "c1",
        created_by: "agent",
        created_at: Date.now() - 10 * H,
        updated_at: Date.now() - 6 * H,
        closed_at: null,
        mission_id: "ms_5",
        mission_num: 5,
        comment_count: 1,
        last_comment_at: Date.now() - 6 * H,
        attachments: [],
        has_image: false,
    },
];

const trackerItemDetail: { item: TrackerItem; comments: TrackerComment[] } = {
    item: trackerInboxItems[0],
    comments: [
        {
            id: "cm_1",
            item_id: "it_12",
            author: "agent",
            device_id: 1,
            kind: "comment",
            body: "The needs-you orange is `#FFB020`. Reusing it for the accent risks diluting the urgency signal.",
            attachments: [],
            meta: null,
            created_at: Date.now() - 4 * H,
        },
        {
            id: "cm_2",
            item_id: "it_12",
            author: "user",
            device_id: 2,
            kind: "comment",
            body: "Agreed — keep orange for needs-you only. Use the teal accent for the tracker chrome.",
            attachments: [],
            meta: null,
            created_at: Date.now() - 1 * H,
        },
        {
            id: "cm_3",
            item_id: "it_12",
            author: "user",
            device_id: 2,
            kind: "status",
            body: "",
            attachments: [],
            meta: {
                from: { state: "open", resolution: null, awaiting: "user" },
                to: { state: "open", resolution: null, awaiting: "agent" },
            },
            created_at: Date.now() - 1 * H,
        },
    ],
};

const trackerMissionDetail: MissionDetail = {
    mission: trackerMissions[0],
    milestones: [
        {
            id: "ml_11",
            mission_id: "ms_5",
            num: 11,
            kind: "user_input",
            title: "Approved the visual language",
            body: "Orange = needs-you only; teal for chrome; purple for decisions.",
            convo_id: "c1",
            seq: 42,
            device_id: 2,
            created_by: "user",
            created_at: Date.now() - 2 * H,
        },
        {
            id: "ml_10",
            mission_id: "ms_5",
            num: 10,
            kind: "progress",
            title: "Landed the tracker spine (types + api + client)",
            body: "",
            convo_id: "c1",
            seq: 30,
            device_id: 1,
            created_by: "agent",
            created_at: Date.now() - 20 * H,
        },
    ],
    items: [
        {
            id: "it_12",
            num: 12,
            kind: "question",
            state: "open",
            awaiting: "user",
            title: "Which brand colour for the tracker accent?",
            origin_convo_id: "c1",
            updated_at: Date.now() - 1 * H,
        },
        {
            id: "it_14",
            num: 14,
            kind: "task",
            state: "open",
            awaiting: "agent",
            title: "Wire the WS invalidation for tracker markers",
            origin_convo_id: "c1",
            updated_at: Date.now() - 6 * H,
        },
    ],
    conversations: [
        { id: "c1", title: "matron-web · deploy", state: "running", box: "vps" },
        { id: "s1", title: "test triage", state: "running", box: "vps" },
    ],
};

// Expose hooks so the Playwright driver can drive states (stage files → upload modal, etc.).
const runbook = (): File => new File([new Uint8Array(1024)], "deploy-runbook.pdf", { type: "application/pdf" });
const errorLog = (): File => new File([new Uint8Array(512)], "error-log.txt", { type: "text/plain" });

// Expose hooks so the Playwright driver can drive states (stage files → attachment tray, etc.).
// ?boxes=1: the New session sheet's box list with each box's limits, their resets (session and
// week, with how long until a far one) and capacity — open it with the rail's New session button.
if (fixtureParams.get("boxes") === "1") {
    const stub = client as unknown as Record<string, unknown>;
    const now = Date.now();
    const hours = (h: number): string => new Date(now + h * 3_600_000).toISOString();
    const box = (device_id: number, name: string) => ({
        device_id,
        kind: "agent",
        name,
        connected: true,
        is_self: false,
    });
    stub.listAgents = async () => [box(52, "box-a"), box(56, "box-b"), box(63, "box-c")];
    const status = (session: number, sessionReset: number, week: number, weekReset: number, live: number) => ({
        reported_at: now - 4 * 60_000,
        activity: { live_sessions: live, last_hour: [] },
        limits: {
            as_of: now - 4 * 60_000,
            lines: [
                { id: "session", label: "Session", percent: session, resets_at: hours(sessionReset) },
                { id: "week_all", label: "Week (all models)", percent: week, resets_at: hours(weekReset) },
            ],
        },
        disk: { free_bytes: 35 * 1024 ** 3, total_bytes: 145 * 1024 ** 3 },
    });
    state.boxStatuses = {
        52: status(0, 4.3, 53, 6.2, 2),
        56: status(4, 3, 88, 21, 3),
        63: status(7, 3, 5, 162, 6),
    } as ClientState["boxStatuses"];
    // The new look's sheet (?look.newsession=new) also lists a box that is asleep, and reads the
    // picked box's folders, models and effort levels.
    if (fixtureParams.get("look.newsession") === "new") {
        stub.listAgents = async () => [
            box(52, "box-a"),
            box(56, "box-b"),
            box(63, "box-c"),
            { ...box(70, "box-d"), connected: false, last_seen_at: now - 3 * 3_600_000 },
        ];
        stub.sessionOptions = async () => ({
            folders: [
                { path: "~/work/web", last_used: now - 3_600_000 },
                { path: "~/work/bridge", last_used: now - 86_400_000 },
                { path: "~/work/android", last_used: null },
            ],
            models: [
                { value: "opus", label: "Opus" },
                { value: "sonnet", label: "Sonnet" },
            ],
            defaultModel: "opus",
            agents: ["claude", "codex"],
            defaultAgent: "claude",
            defaultFolder: "~/work/web",
            effortOptions: ["low", "medium", "high", "xhigh", "max"].map((value) => ({
                value,
                label: value === "xhigh" ? "X-High" : value[0].toUpperCase() + value.slice(1),
            })),
        });
        stub.probeAgent = async () => "booting";
    }
}

(window as unknown as { __matron: unknown }).__matron = {
    client,
    // Tracker: the four surfaces. The pane's load* effects no-op (no api), so pre-patch the store.
    openTrackerMissions: () =>
        patchState({
            trackerView: { open: true, view: "missions" },
            missions: trackerMissions,
            inboxItems: trackerInboxItems,
        }),
    openTrackerMission: () =>
        patchState({
            trackerView: { open: true, view: "missions", selectedMissionId: 5 },
            missions: trackerMissions,
            trackerMission: trackerMissionDetail,
        }),
    openTrackerInbox: () =>
        patchState({
            trackerView: { open: true, view: "inbox" },
            missions: trackerMissions,
            inboxItems: trackerInboxItems,
        }),
    openTrackerItem: () =>
        patchState({
            trackerView: { open: true, view: "inbox", selectedItemId: 12 },
            inboxItems: trackerInboxItems,
            trackerItem: trackerItemDetail,
        }),
    closeTracker: () => patchState({ trackerView: undefined }),
    openOps: (mode: OpsFixtureMode = "ok") => {
        opsMode = mode;
        patchState({ trackerView: undefined, opsView: { open: true } });
    },
    stageImage: (name = "screenshot.png") => client.stageFiles([imageFile(name)]),
    stageDoc: () => client.stageFiles([runbook()]),
    stageTwo: () => client.stageFiles([imageFile("Screenshot 2026-07-25 at 10.12.05.png"), errorLog()]),
    // A send in flight: the first file uploading, the rest waiting their turn.
    trayUploading: () =>
        patchState({
            composerAttachments: {
                c1: [
                    { id: "t1", file: imageFile("screenshot.png"), state: "uploading", progress: 0.62 },
                    { id: "t2", file: runbook(), state: "queued" },
                    { id: "t3", file: errorLog(), state: "queued" },
                ],
            },
        }),
    // A send that stopped at a failed upload: the reason on the chip, a retry beside remove.
    trayFailed: () =>
        patchState({
            composerAttachments: {
                c1: [
                    { id: "t2", file: runbook(), state: "failed", error: "File too large." },
                    { id: "t3", file: errorLog(), state: "staged" },
                ],
            },
        }),
    setTheme: (t: string) => document.documentElement.setAttribute("data-theme", t),
    // Switch conversation (or none, for the home page) the way the client's own select would.
    // A voice note recording in one conversation keeps going, with the app-wide bar elsewhere.
    selectConversation: (id?: string) =>
        patchState({ selectedConversationId: id, events: id === "c1" ? state.events : [], pendingMessages: [] }),
    // Drive the child (subagent) view: select the running child s1 of parent c1 → back chip +
    // ↳ header + ringed current pill. The fixture client has no database, so selectConversation
    // no-ops; patch the state directly (mirrors the client's own patch()).
    selectChild: () =>
        patchState({
            selectedConversationId: "s1",
            events: [],
            pendingMessages: [],
            sessionStatus: state.sessionStatus,
        }),
    // Drive the pinned summary by rewriting the selected conversation's stored
    // digest, which is exactly how the real feed reaches it (snapshot row / convo_meta).
    setSummary: (kind: "full" | "short" | "none" = "full") =>
        patchState({
            conversations: conversations.map((conversation) =>
                conversation.id === "c1"
                    ? {
                          ...conversation,
                          summary:
                              kind === "none"
                                  ? ""
                                  : kind === "short"
                                    ? PINNED_SUMMARY_TEXT.split("\n").slice(0, 2).join("\n")
                                    : PINNED_SUMMARY_TEXT,
                      }
                    : conversation,
            ),
        }),
};

// ?files=1: a markdown note, a table and a log on item 1755, for the file preview
// (`&look.files=new`). Their bytes come from here, not the network.
if (fixtureParams.get("files") === "1") {
    const fixtureMediaUrl = client.mediaUrl.bind(client);
    // One object URL per file, as the client's own media cache keeps.
    const fileUrls = new Map<string, string>();
    client.mediaUrl = async (mediaId: string): Promise<string> => {
        const file = FIXTURE_FILES.find((entry) => entry.blob_ref === mediaId);
        if (!file) return fixtureMediaUrl(mediaId);
        let url = fileUrls.get(mediaId);
        if (!url) {
            url = URL.createObjectURL(new Blob([file.text], { type: file.mime }));
            fileUrls.set(mediaId, url);
        }
        return url;
    };
}

const container = document.getElementById("matron");
if (!container) throw new Error("fixture container missing");
// ?settings=1: Settings → Coordinator with both approval switches, and (with &lock=1) an approval
// key on the account, which locks them on this app.
if (fixtureParams.get("settings") === "1") {
    const stub = client as unknown as Record<string, unknown>;
    const patch = (update: Partial<ClientState>): void =>
        (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch(update);
    stub.loadCoordinatorConsent = async () =>
        patch({ coordinatorConsent: { enabled: true }, coordinatorTransferConsent: { enabled: false } });
    stub.loadApprovalKeys = async () => patch({ approvalKeyLock: fixtureParams.get("lock") === "1" });
    stub.setCoordinatorTransferConsent = async (enabled: boolean) => patch({ coordinatorTransferConsent: { enabled } });
}

// ?contacts=1: Settings → People with three contacts (one on another journal whose key changed, one
// whose journal stopped answering) and an open invite. Minting, opening and accepting answer as the
// journal would, with made-up links. ?invite=accept opens the accept sheet for such a link.
// ?people=invite-ask answers its card's Approve with a minted link.
{
    const stub = client as unknown as Record<string, unknown>;
    const fixtureLink = `https://other.example.com/contact#v=1&j=other.example.com&u=carol&t=${"A".repeat(43)}&fp=gs462nr3vwew6cbb2cxzvrtide`;
    if (fixtureParams.get("contacts") === "1" || fixtureParams.has("invite")) {
        const day = 86_400_000;
        const now = Date.UTC(2026, 10, 7, 12);
        stub.listContacts = async () => [
            { id: "ct_1", address: "bob", peer_user: "bob", display_name: "bob", state: "active" },
            {
                id: "ct_2",
                address: "carol@other.example.com",
                peer_user: "carol",
                peer_journal: "other.example.com",
                display_name: "carol",
                state: "active",
                key_changed: true,
            },
            {
                id: "ct_3",
                address: "dave@far.example.com",
                peer_user: "dave",
                peer_journal: "far.example.com",
                display_name: "dave",
                state: "active",
                unreachable_since: now - 3 * day,
            },
            {
                id: "ct_4",
                address: "erin@far.example.com",
                peer_user: "erin",
                peer_journal: "far.example.com",
                display_name: "erin",
                state: "pending_out",
            },
        ];
        stub.listContactInvites = async () => [
            { id: "inv_1", state: "open", created_at: now - day, expires_at: now + 6 * day },
        ];
        stub.createContactInvite = async () => ({
            invite: { id: "inv_2", state: "open", created_at: now, expires_at: now + 7 * day },
            link: fixtureLink,
        });
        stub.withdrawContactInvite = async () => ({ id: "inv_1", state: "revoked", created_at: now, expires_at: now });
        stub.openContactInviteLink = async () => ({
            inviter: {
                address: "carol@other.example.com",
                name: "carol",
                journal: "other.example.com",
                fingerprint: "gs46 2nr3 vwew 6cbb 2cxz vrti de",
            },
            key_changed: fixtureParams.get("keychanged") === "1",
            contact: null,
        });
        stub.acceptContactInvite = async () => ({
            id: "ct_5",
            address: "carol@other.example.com",
            state: "pending_out",
        });
    }
    if (peopleParam === "invite-ask") {
        stub.findConsentItemRow = async () => ({ num: 31, state: "open" });
        stub.answerInviteAsk = async (_id: string, decision: string) => ({
            ask: { id: "ask_1", state: decision === "approve" ? "approved" : "declined" },
            link: fixtureLink,
        });
    }
    if (fixtureParams.get("invite") === "accept") client.openContactInvite(fixtureLink);
}

createRoot(container).render(<MatronApp client={client} />);

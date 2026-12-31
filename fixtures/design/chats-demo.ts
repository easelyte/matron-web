/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Made-up data for the design harness's Chats screen (?screen=chats): boxes, chats, a room, pins,
 * one open item and a short turn in the selected chat. The design repo has no Chats fixtures yet;
 * when it does, this file gives way to them. Every name here is invented.
 */

import type {
    AgentRosterEntry,
    Conversation,
    ConversationMissionLink,
    ConversationMissions,
    ConvoPin,
    JournalEvent,
    SessionStatus,
    TrackerItem,
} from "../../src/journal/types";

export const CHATS_DEMO_NOW = Date.parse("2026-06-10T10:42:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;

export const CHATS_DEMO_AGENTS: AgentRosterEntry[] = [
    { device_id: 11, name: "ash", tag_char: "A" },
    { device_id: 12, name: "birch", tag_char: "B" },
    { device_id: 13, name: "cedar", tag_char: "C" },
    { device_id: 14, name: "box-d", tag_char: "D" },
    { device_id: 15, name: "box-e", tag_char: "E" },
    { device_id: 16, name: "box-f", tag_char: "F" },
    { device_id: 17, name: "box-g", tag_char: "G" },
];

function chat(id: string, title: string, ago: number, over: Partial<Conversation> = {}): Conversation {
    const ts = CHATS_DEMO_NOW - ago;
    return {
        id,
        title,
        session_state: "idle",
        last_seq: 12,
        unread_count: 0,
        snippet: "",
        created_at: ts - 2 * HOUR,
        last_ts: ts,
        read_up_to_seq: 12,
        agent_device_id: 11,
        agent_kind: "claude",
        ...over,
    };
}

export const CHATS_DEMO_SELECTED = "c-web";
export const CHATS_DEMO_COORDINATOR = "c-coord";

export const CHATS_DEMO_CONVERSATIONS: Conversation[] = [
    // The pins carry the rail's states, as the design prototype's do: Desk needs you once and has
    // two unread, Ops has four unread and is working, Notes is working.
    chat("c-desk", "🐣 [d1] Daily desk", 3 * MIN, {
        snippet: "Morning summary posted",
        unread_count: 2,
        read_up_to_seq: 10,
    }),
    chat("c-ops", "🐣 [o2] Ops watch", 40 * MIN, {
        snippet: "All services healthy",
        agent_device_id: 12,
        unread_count: 4,
        read_up_to_seq: 8,
        session_state: "running",
    }),
    chat("c-notes", "🐣 [n3] Notes", 2 * HOUR, {
        snippet: "Saved the meeting notes",
        agent_device_id: 13,
        session_state: "running",
    }),
    chat("c-mail", "🐣 [m4] Mail triage", 3 * HOUR, { snippet: "Two replies drafted", agent_device_id: 12 }),
    chat("c-home", "🐣 [h5] Home lab", 5 * HOUR, { snippet: "Backup finished", agent_device_id: 13 }),
    chat(CHATS_DEMO_SELECTED, "🐣 [3b] Web client · new chat list", 1 * MIN, {
        session_state: "running",
        snippet: "Running the list tests",
        agent_device_id: 11,
    }),
    chat("c-api", "🐣 [7c] API rate limits", 12 * MIN, {
        snippet: "Which limit should the free plan get?",
        unread_count: 3,
        agent_device_id: 12,
        agent_kind: "codex",
    }),
    chat("c-docs", "Documentation refresh", 55 * MIN, {
        auto_title: "🐣 [a9] Docs site search",
        mission_num: 12,
        session_state: "running",
        snippet: "Indexing 412 pages",
        agent_device_id: 13,
    }),
    chat("c-bill", "🐣 [e4] Invoice export", 26 * HOUR, {
        session_state: "done",
        snippet: "Export works for every month",
        agent_device_id: 11,
    }),
    chat("c-ci", "🐣 [5f] Flaky test hunt", 30 * HOUR, {
        snippet: "Found the race in the upload test",
        agent_device_id: 12,
        agent_kind: "codex",
    }),
    chat("c-d1", "🐣 [d6] Build cache", 7 * HOUR, { snippet: "Cache warmed", agent_device_id: 14 }),
    chat("c-e1", "🐣 [e7] Release notes", 9 * HOUR, { snippet: "Draft ready", agent_device_id: 15 }),
    chat("c-f1", "🐣 [f8] Metrics review", 11 * HOUR, { snippet: "Dashboards checked", agent_device_id: 16 }),
    chat("c-g1", "🐣 [g9] Staging deploy", 13 * HOUR, {
        snippet: "Deploy queued",
        agent_device_id: 17,
        agent_device_name: "box-g",
    }),
    // The Coordinator's own chat: one unread, and two items wait on you from it (chatsDemoItems).
    // Old enough to sit at the foot of the list.
    chat(CHATS_DEMO_COORDINATOR, "Coordinator", 40 * HOUR, {
        snippet: "Two questions for you",
        unread_count: 1,
        read_up_to_seq: 11,
    }),
    chat("r-1", "A:3b ↔ B:7c review of the list", 20 * MIN, {
        snippet: "Round 2: 4 of 4 clear",
        participant_convos: [CHATS_DEMO_SELECTED, "c-api"],
    }),
    chat("r-2", "C:a9 ↔ A:3b search index", 3 * HOUR, {
        snippet: "Index format agreed",
        participant_convos: ["c-docs", CHATS_DEMO_SELECTED],
        agent_device_id: 13,
    }),
];

export const CHATS_DEMO_PINS: ConvoPin[] = ["c-desk", "c-ops", "c-notes", "c-mail", "c-home"].map((id, position) => ({
    convo_id: id,
    label: ["Desk", "Ops", "Notes", "Mail", "Home"][position],
    emoji: ["", "🛠️", "📝", "✉️", "🏠"][position],
    position,
    device_id: null,
    created_at: 1,
    updated_at: 1,
}));

export const ROW_STUDY_SELECTED = "row-matron";
export const ROW_STUDY_NEW = "row-ops";

export const ROW_STUDY_AGENTS: AgentRosterEntry[] = [
    { device_id: 11, name: "fantin", tag_char: "F" },
    { device_id: 12, name: "fantindesktop", tag_char: "F" },
    { device_id: 13, name: "fantin main vps", tag_char: "F" },
    { device_id: 14, name: "fantin2", tag_char: "F" },
];

export function chatsRowStudy(): Conversation[] {
    const rows = [
        // The reference shows the mission even when it matches the topic. A zero-width
        // character keeps both labels visible through this checkout's duplicate-name guard.
        chat(ROW_STUDY_SELECTED, "Matron UI unification\u200b", 0, {
            auto_title: "🐣 Matron UI unification",
            mission_num: 21,
            session_state: "running",
            snippet: "Writing msgact-brief.txt...",
            unread_count: 108,
        }),
        chat("row-blender", "Blender desktop setup", 1000, {
            auto_title: "🐣 Blender upgrade and add-ons",
            mission_num: 22,
            agent_device_id: 12,
            snippet: "I've closed the add-on card ([#6470 ...",
            unread_count: 54,
        }),
        chat(ROW_STUDY_NEW, "Ops", 2 * MIN, {
            auto_title: "🐣 Run mission_get on #6481 and report back",
            agent_kind: "codex",
            mission_num: 23,
            agent_device_id: 13,
            session_state: "running",
            snippet: "⏳ Still working (5 minutes so far)",
            unread_count: 6,
        }),
        chat(CHATS_DEMO_COORDINATOR, "Coordinator", 7 * MIN, {
            snippet: "I sent the clipped Copy and Reply bug to d9",
        }),
        chat("row-nastia", "Nastia's Matron", 12 * MIN, {
            auto_title: "🐣 Nastia Matron setup",
            mission_num: 24,
            agent_device_id: 13,
            session_state: "done",
            snippet: "Nothing has changed: there's still no reply",
            unread_count: 6,
        }),
        chat("row-sync", "Own-box fork sync", 27 * MIN, {
            auto_title: "🐣 Daily Matron Fork Sync",
            mission_num: 25,
            agent_device_id: 13,
            snippet: "d9's For you change (PR 421) is live",
            unread_count: 20,
        }),
        chat("row-unistellar", "Unistellar contract", 28 * MIN, {
            auto_title: "son-of-anton · Unistellar contract draft refinement",
            mission_num: 26,
            agent_device_id: 13,
            snippet: "Got it. I'm holding invoice 002 until...",
            unread_count: 702,
        }),
        chat("row-books", "Supereasy Books", 28 * MIN + 1000, {
            auto_title: "🐣 Supereasy Books production sign-in",
            mission_num: 27,
            agent_device_id: 13,
            snippet: "I've replied on #6451 Supereasy...",
        }),
    ];
    const subagentCounts = [252, 1, 0, 11, 45, 32, 1439, 256];
    // Use real child records so the list computes the counts and lays out each badge itself.
    const children = rows.flatMap((parent, rowIndex) =>
        Array.from({ length: subagentCounts[rowIndex] }, (_, index) =>
            chat(`${parent.id}-helper-${index + 1}`, `Subagent ${index + 1}`, 30 * MIN, {
                parent_convo_id: parent.id,
                // A helper on the fourth box supplies its filter chip without adding a top-level row.
                agent_device_id: rowIndex === 0 && index === 0 ? 14 : parent.agent_device_id,
                session_state: rowIndex === 0 && index === 0 ? "running" : "done",
            }),
        ),
    );
    return [...rows, ...children];
}

export function chatsRowStudyItems(): TrackerItem[] {
    const awaiting = [
        ROW_STUDY_SELECTED,
        ROW_STUDY_SELECTED,
        CHATS_DEMO_COORDINATOR,
        "row-unistellar",
        "row-books",
        "row-books",
    ];
    return awaiting.map((id, index) =>
        demoQuestion(`row-question-${index + 1}`, 41 + index, "Question awaiting reply", id, id, index),
    );
}

export function chatsDemoItems(): TrackerItem[] {
    return [
        {
            id: "it_demo_1",
            num: 41,
            kind: "question",
            state: "open",
            resolution: null,
            awaiting: "user",
            rank: 0,
            title: "Which limit should the free plan get?",
            body: "",
            labels: [],
            links: [],
            supersedes: null,
            origin_convo_id: "c-api",
            origin_convo_title: "API rate limits",
            created_by: "agent",
            created_at: CHATS_DEMO_NOW - 12 * MIN,
            updated_at: CHATS_DEMO_NOW - 12 * MIN,
            closed_at: null,
            mission_id: null,
        } as unknown as TrackerItem,
        demoQuestion("it_demo_2", 42, "Post the summary before or after standup?", "c-desk", "Daily desk", 3),
        demoQuestion(
            "it_demo_3",
            43,
            "Which box should take the nightly build?",
            CHATS_DEMO_COORDINATOR,
            "Coordinator",
            41 * 60,
        ),
        demoQuestion(
            "it_demo_4",
            44,
            "Archive last week's finished chats?",
            CHATS_DEMO_COORDINATOR,
            "Coordinator",
            42 * 60,
        ),
    ];
}

/** Two open tasks in the selected chat, so its Tasks list can be reordered (`&tasks=1&taskList=1`). */
export function chatsDemoTasks(): TrackerItem[] {
    return ["Draft the release notes", "Tag the build"].map(
        (title, index) =>
            ({
                ...demoQuestion(`it_demo_t${index}`, 45 + index, title, CHATS_DEMO_SELECTED, "Daily desk", 5 + index),
                kind: "task",
                awaiting: null,
            }) as TrackerItem,
    );
}

/** Sample items shared by the chat panel and the For you row comparison. */
export function chatsDemoTaskRows(convo: string): TrackerItem[] {
    const row = (num: number, title: string, minutes: number, extra: Partial<TrackerItem>): TrackerItem => ({
        ...demoQuestion(`sample-row-${num}`, num, title, convo, "Daily desk", minutes),
        origin_device_id: 11,
        mission_num: 8,
        mission_id: "sample-release",
        comment_count: 2,
        ...extra,
    });
    return [
        row(51, "Start a release review on box ash", 4, {
            body: "Run the sample package checks before the release.",
            labels: ["consent"],
            consent: "spawn",
            actions: ["Approve", "Decline"],
        }),
        row(52, "The sample build finished", 14, {
            kind: "notice",
            body: "All package checks passed on the first attempt.",
        }),
        row(53, "Review the release checklist and prepare the follow-up for the next planning session", 25, {
            body: "Check the notes against the packaging guide.\nFile the follow-up after the review.",
            has_image: true,
        }),
        row(54, "Draft the release notes", 48, {
            kind: "task",
            awaiting: "agent",
            body: "Summarize the changes for the sample package.",
        }),
        row(55, "Publish the example checklist", 60, {
            kind: "task",
            state: "closed",
            awaiting: null,
            resolution: "done",
            body: "The checklist is ready for the next review.",
            closed_at: CHATS_DEMO_NOW - 30 * MIN,
        }),
    ];
}

function demoQuestion(
    id: string,
    num: number,
    title: string,
    convo: string,
    convoTitle: string,
    minutesAgo: number,
): TrackerItem {
    const at = CHATS_DEMO_NOW - minutesAgo * MIN;
    return {
        id,
        num,
        kind: "question",
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: num,
        title,
        body: "",
        labels: [],
        links: [],
        supersedes: null,
        origin_convo_id: convo,
        origin_convo_title: convoTitle,
        created_by: "agent",
        created_at: at,
        updated_at: at,
        closed_at: null,
        mission_id: null,
    } as unknown as TrackerItem;
}

export function coordinatorQuietEvents(convoId: string, username: string, variant?: string | null): JournalEvent[] {
    const reply = (body: string, ...kinds: string[]): JournalEvent["payload"] => ({
        body,
        from: "assistant",
        ...(kinds.length && {
            turn_causes: kinds.map((kind) => ({ kind, ...(kind === "user_message" && { ref: `${convoId}:1` }) })),
        }),
    });
    const notice = (kind: string, summary: string) => ({ body: summary, notice: { kind, summary } });
    const rows: [string, JournalEvent["payload"], string?][] = [
        ["text", { body: "How is the release review going?" }, `user:${username}`],
        ["text", notice("queue", "Sent 1 queued message")],
        ["text", reply("The checklist is ready for review.")],
        ["text", notice("routine", "Daily briefing fired")],
        ["text", reply("Routine briefing: no open decisions.", "routine")],
        ["text", notice("room_message", "Review room sent a message")],
        ["text", reply("Legacy relay reply from the review room.")],
        ["text", notice("alert", "Build monitor raised an alert")],
        ["text", reply("Build monitor update: cache refreshed.", "alert")],
        ["text", reply("I also checked the release notes. They’re ready to share.", "routine", "user_message")],
        ["text", notice("error", "Message not delivered · try again")],
        ["prompt", { question: "Share the release notes?", options: ["Share", "Wait"] }],
    ];
    if (variant === "answers") {
        const room = [{ kind: "room_message", ref: "room:release-review@15" }];
        rows.splice(
            0,
            rows.length,
            ["text", { body: "Can you send me the release checklist link?" }, `user:${username}`],
            ["text", reply("I’m asking them now.", "user_message"), "agent:Coordinator"],
            ["text", notice("room_message", "Alex: The release checklist is ready.")],
            [
                "text",
                {
                    ...reply(
                        "Here’s the [release checklist](https://example.com/checklist). Alex confirmed it’s ready to share.",
                    ),
                    turn_causes: room,
                },
                "agent:Coordinator",
            ],
            ["text", notice("compact", "Compacted the conversation")],
            ["text", { ...reply("No action needed."), turn_causes: room }, "agent:Coordinator"],
        );
    }
    if (variant === "spacing") {
        rows.splice(
            5,
            0,
            ["text", notice("session", "⏳ Session was idle, auto-resuming.")],
            [
                "item",
                {
                    num: 7,
                    title: "Upstream bridge",
                    action: "commented",
                    by: "agent",
                    comment: { body: "Ready for review." },
                },
                "journal",
            ],
            ["memory", { action: "saved", name: "Release checklist" }],
        );
    }
    return rows.map(([type, payload, sender = "agent:alice"], index) => ({
        convo_id: convoId,
        seq: index + 1,
        ts: CHATS_DEMO_NOW - (rows.length - index) * MIN,
        sender,
        type,
        payload,
    }));
}

/**
 * Two spawns the Coordinator's standing approval let through, asked for in a message written into
 * the running turn: what the journal and the bridge write for each (card, consent item opened and
 * closed at once, decision, outcome, the bridge's started notice, the item's start note).
 * `waiting` adds a third spawn that still waits on the person.
 */
export function coordinatorSpawnEvents(convoId: string, username: string, waiting = false): JournalEvent[] {
    const agent = "agent:box-a";
    const rows: [string, JournalEvent["payload"], string?][] = [
        ["text", { body: "Draw a dog picture for the release notes." }, `user:${username}`],
        ["text", { body: "Starting on it.", from: "assistant" }],
        ["text", { body: "Make it two, one per chat." }, `user:${username}`],
        [
            "text",
            {
                body: "↪ Sent into the running turn (the agent sees it once the current step finishes).",
                from: "assistant",
            },
        ],
    ];
    const spawn = (n: number, id: string, auto: boolean) => {
        const item = { item_id: `it-spawn-${n}`, num: 40 + n, kind: "question", consent: "spawn" };
        const title = `Start a new chat on box-b: Dog picture ${n}?`;
        rows.push([
            "permission_request",
            {
                kind: "agent_spawn",
                request_id: id,
                from_name: "box-b",
                target_name: "box-b",
                topic: `Dog picture ${n}`,
                task: "Draw a dog picture.",
                workdir: "/srv/example",
            },
        ]);
        rows.push(["item", { ...item, title, action: "created", by: "agent", awaiting: "user", resolution: null }]);
        if (!auto) return;
        const reason = "auto-approved (Coordinator)";
        rows.push(
            [
                "consent_decision",
                { kind: "spawn", request_id: id, decision: "approve", by: "coordinator", reason, auto: true },
                "journal",
            ],
            [
                "item",
                {
                    ...item,
                    title,
                    action: "closed",
                    by: "agent",
                    awaiting: null,
                    resolution: "decided",
                    comment: {
                        id: `cm-spawn-${n}`,
                        body: `Approved automatically: ${reason}. Starting the new chat on box-b. If that computer is asleep, it is woken first, which can take a few minutes.`,
                    },
                },
            ],
            [
                "spawn_outcome",
                { request_id: id, outcome: "started", child_convo_id: `c-dog-${n}`, decided_by: "coordinator", reason },
                "journal",
            ],
            [
                "text",
                {
                    body: `🚀 Spawn ${id}: session started on the target box. Child conversation: c-dog-${n}. Link it for the user as [title](matron://convo/c-dog-${n}).`,
                    notice: { kind: "spawn", icon: "🚀", summary: `Spawn ${id}: session started on the target box` },
                },
            ],
            [
                "item",
                {
                    ...item,
                    title,
                    action: "commented",
                    by: "agent",
                    awaiting: null,
                    resolution: "decided",
                    comment: { id: `cm-spawn-${n}-b`, body: "The session started on box-b." },
                },
            ],
        );
    };
    spawn(1, "spawn-dog-1", true);
    spawn(2, "spawn-dog-2", true);
    if (waiting) spawn(3, "spawn-dog-3", false);
    return rows.map(([type, payload, sender = agent], index) => ({
        convo_id: convoId,
        seq: index + 1,
        ts: CHATS_DEMO_NOW - (rows.length - index) * 1000,
        sender,
        type,
        payload,
    }));
}

/** A short Coordinator transcript with both bridge notices and actionable system cards. */
export function coordinatorIdentityEvents(convoId: string, origin: string): JournalEvent[] {
    const events: Pick<JournalEvent, "type" | "payload">[] = [
        {
            type: "text",
            payload: {
                body: "I’ve checked the release. [Release readiness](matron://mission/12) is on track; I filed [the review item](matron://item/21).",
                from: "assistant",
            },
        },
        {
            type: "text",
            payload: {
                body: "A chat is waiting for your review.",
                notice: { kind: "unseen", icon: "◉", summary: "1 important thing unseen" },
            },
        },
        {
            type: "text",
            payload: {
                body: "Build box requested an agent chat about the release checklist.",
                notice: { kind: "consent", icon: "↔", summary: "Build box → an agent chat · #4134" },
            },
        },
        { type: "mission", payload: { action: "closed", num: 12 } },
        {
            type: "permission_request",
            payload: {
                kind: "agent_chat",
                request: "invite",
                room_id: "room-design-review",
                from_device_id: 12,
                target_device_id: 11,
                from_name: "Review box",
                to_name: "Build box",
                topic: "Review checklist",
                justification: "Discuss the final release checklist.",
            },
        },
        {
            type: "text",
            payload: {
                body: `See [Daily desk](matron://convo/c-desk) for the notes, and [the related mission](${origin}/journal/u/alice/12) for the latest status.`,
                from: "assistant",
            },
        },
    ];
    return events.map((event, index) => ({
        ...event,
        seq: index + 1,
        convo_id: convoId,
        ts: CHATS_DEMO_NOW - (events.length - index) * MIN,
        sender: "agent:build-box",
    }));
}

export function chatsDemoEvents(quiet = false, previewImage = false, systemDay = false): JournalEvent[] {
    let seq = 0;
    const at = (minutesAgo: number): number => CHATS_DEMO_NOW - minutesAgo * MIN;
    const ev = (type: string, payload: Record<string, unknown>, sender: string, minutesAgo: number): JournalEvent => {
        seq += 1;
        return { seq, convo_id: CHATS_DEMO_SELECTED, ts: at(minutesAgo), sender, type, payload };
    };
    if (systemDay) {
        const mark = (type: string, payload: Record<string, unknown>, minute: number) =>
            ev(type, payload, "agent:alice", 162 - minute);
        const notice = (kind: string, summary: string, minute: number) =>
            mark("text", { body: summary, notice: { kind, icon: "◇", summary } }, minute);
        const rename = (title: string, minute: number) =>
            mark("mission", { action: "updated", num: 12, title }, minute);
        const consent = (name: string, minute: number) =>
            mark(
                "permission_request",
                {
                    kind: "agent_chat",
                    request: "invite",
                    room_id: "room-" + name,
                    from_device_id: minute,
                    target_device_id: 11,
                    from_name: name,
                    to_name: "box-a",
                    topic: "Review checklist",
                    justification: "Discuss the release checklist.",
                },
                minute,
            );
        return [
            rename("Draft", 2),
            notice("routine", "Routine session-health", 4),
            notice("handoff", "Session was idle, auto-resuming", 7),
            rename("Review", 12),
            notice("unseen", "19 important things unseen", 15),
            consent("alice", 18),
            mark("text", { body: "I’ll coordinate the release review.", from: "assistant" }, 21),
            mark(
                "permission_request",
                {
                    kind: "agent_spawn",
                    request_id: "spawn-example",
                    from_name: "bob",
                    target_name: "box-b",
                    topic: "Review release notes",
                    task: "Check the notes for clarity.",
                    workdir: "/srv/example",
                },
                23,
            ),
            mark("consent_decision", { kind: "spawn", request_id: "spawn-example", decision: "approve" }, 23),
            mark(
                "spawn_outcome",
                {
                    request_id: "spawn-example",
                    outcome: "started",
                    room_id: "room-example",
                    child_convo_id: "child-example",
                },
                23,
            ),
            rename("Readiness", 25),
            notice("routine", "Routine session-health", 26),
            notice("slow_tool", "Bash still running (5m)", 27),
            notice("slow_tool", "Bash is STILL running (10m)", 32),
            mark(
                "routine",
                {
                    action: "fired",
                    routine_id: "daily-example",
                    name: "Daily briefing",
                    outcome: "applied now",
                    target_name: "box-b",
                    task: "Summarize open decisions.",
                },
                60,
            ),
            notice("handoff", "Session was idle, auto-resuming", 65),
            consent("carol", 68),
            mark("text", { body: "The briefing has been delivered.", from: "assistant" }, 70),
            rename("Release ready", 519),
            mark("mission", { action: "closed", num: 12 }, 520),
            mark("memory", { action: "saved", name: "Release checklist" }, 521),
            notice("queue", "Queued messages delivered", 522),
        ];
    }
    if (quiet) {
        const marker = (type: string, payload: Record<string, unknown>) => ev(type, payload, "agent:alice", 2);
        const failedNotice = (kind: "routine" | "spawn", summary: string) =>
            marker("text", { body: summary, notice: { kind, summary, failed: true } });
        return [
            marker("mission", { action: "created", num: 12, title: "Example project" }),
            marker("mission", { action: "updated", num: 12, title: "Draft" }),
            marker("mission", { action: "updated", num: 12, title: "Example release" }),
            marker("mission", { action: "joined", num: 12 }),
            marker("mission", { action: "left", num: 12 }),
            marker("mission", { action: "closed", num: 12 }),
            marker("memory", { action: "saved", created: true, name: "Example" }),
            marker("memory", { action: "saved", name: "Example" }),
            marker("memory", { action: "deleted", name: "Example" }),
            marker("coordinator", { role: "assigned" }),
            marker("coordinator", { role: "released" }),
            marker("routine", { action: "saved", routine_id: "example", name: "Daily check", created: true }),
            marker("routine", { action: "deleted", routine_id: "example", name: "Daily check" }),
            ...["applied now", "applied deferred", "missed", "no_coordinator", "failed timeout"].map((outcome) =>
                marker("routine", { action: "fired", routine_id: "example", name: "Daily check", outcome }),
            ),
            marker("consent_decision", { kind: "spawn", decision: "approve" }),
            marker("spawn_outcome", { outcome: "started", room_id: "example-room", request_id: "example-spawn" }),
            marker("spawn_outcome", { outcome: "failed", error_code: "timeout" }),
            ...["restart", "reminder", "handoff", "other"].map((kind) =>
                marker("text", { body: "Example notice", notice: { kind, icon: "ℹ️", summary: `Example ${kind}` } }),
            ),
            marker("text", { body: "✅ Compacted context" }),
            marker("text", { body: "📬 Sending 2 queued messages:" }),
            marker("text", { body: "[Session ended (exit 1)]" }),
            ...[
                "unseen",
                "routine",
                "alert",
                "control",
                "room",
                "invite",
                "spawn",
                "consent",
                "queue",
                "slow_tool",
            ].map((kind) =>
                marker("text", { body: "Example notice", notice: { kind, icon: "ℹ️", summary: `Example ${kind}` } }),
            ),
            marker("text", { body: "⚠️ Could not deliver your message" }),
            marker("text", { body: "The session couldn’t resume" }),
            marker("text", {
                body: "🚀 Spawn example-spawn: session started",
                notice: { kind: "spawn", summary: "Session started" },
            }),
            failedNotice("routine", "Routine missed · Weekly check"),
            failedNotice("spawn", "Spawn failed — connection timed out"),
        ];
    }
    return [
        ev("text", { body: "Can you move the chat list to the new look?" }, "user:alice", 14),
        ev("text", { body: "Yes. I'll start with the tabs and the rows.", from: "assistant" }, "agent:ash", 13),
        ev(
            "tool_output",
            { command: "rg -n ConversationRow src", exit_code: 0, snippet: "12 matches" },
            "agent:ash",
            12,
        ),
        ev("tool_output", { command: "pnpm test chats", exit_code: 0, snippet: "11 passed" }, "agent:ash", 11),
        ev(
            "text",
            {
                body: "The tabs, the box filter and the pins fold are in. Rows show the box, the state and the time.",
                from: "assistant",
            },
            "agent:ash",
            10,
        ),
        ev(
            "file",
            { blob_ref: "fixture-wakeup-runs.md", name: "wakeup-runs.md", content_type: "text/markdown", size: 2400 },
            "agent:ash",
            9,
        ),
        ev(
            "file",
            {
                blob_ref: "fixture-wide-timeline.svg",
                name: "timeline-wide.svg",
                content_type: "image/svg+xml",
                size: 5200,
            },
            "agent:ash",
            9,
        ),
        ...(previewImage
            ? [ev("image", { blob_ref: "fixture-preview-image.png", caption: "Example chart" }, "agent:ash", 5)]
            : []),
        ev("text", { body: "Nice. Does the running ring respect reduced motion?" }, "user:alice", 3),
        ev(
            "text",
            { body: "It does: with reduced motion the ring stays still at 65%.", from: "assistant" },
            "agent:ash",
            2,
        ),
    ];
}

/**
 * `&status=1`: the selected chat's session status (model, effort, folder, context and two limits)
 * and its current mission, so the header shows every part it can carry.
 */
/**
 * The header ladder's session (`&ladder=1`): a 5-hour window beside the weeks, as a Claude
 * session reports it, and a longer working folder. `&codex=1` makes it a Codex session, whose
 * account lines come from the box report instead (see chatsDemoCodexLines).
 */
export interface HeaderLadderOptions {
    ladder?: boolean;
    codex?: boolean;
    phoneHeader?: string | null;
}

export function chatsDemoHeaderData(
    full = false,
    reference = false,
    { ladder = false, codex = false, phoneHeader }: HeaderLadderOptions = {},
): {
    sessionStatus: SessionStatus;
    conversationMissions: ConversationMissions;
} {
    const now = CHATS_DEMO_NOW;
    const day = 24 * HOUR;
    // `&usage=1`: a 1m window, resets on a weekday and the box's CPU and RAM, as the usage details show them.
    const resets_at = full ? new Date(now + 5 * day).toISOString() : undefined;
    if (codex) {
        return {
            sessionStatus: {
                model: "gpt-codex",
                effort: "high",
                workdir: "~/work/web-client",
                context: { tokens: 69_000, window: 256_000, pct: 27 },
            } as SessionStatus,
            conversationMissions: { convoId: CHATS_DEMO_SELECTED, links: [] },
        };
    }
    const hideMission = ladder || phoneHeader === "no-mission";
    const missionTitle =
        phoneHeader === "long-box"
            ? "Pilot"
            : phoneHeader === "long-mission"
              ? "Prepare the example package and verify the release checklist with the pilot group"
              : reference
                ? "Prepare the release"
                : "Ship 0.14 to the beta testers";
    return {
        sessionStatus: {
            model: phoneHeader === "long-box" ? "claude-opus-5-5" : "claude-opus",
            effort: "high",
            ...(full
                ? {
                      model_options: [
                          { value: "claude-opus", label: "Opus" },
                          { value: "sonnet", label: "Sonnet" },
                      ],
                      effort_levels: [
                          { value: "high", label: "High" },
                          { value: "medium", label: "Medium" },
                      ],
                  }
                : {}),
            workdir: ladder ? "~/work/studio-digest" : reference ? "/srv/demo-webapp1" : "/srv/web-client",
            context: full
                ? { tokens: 410_000, window: 1_000_000, pct: 41 }
                : { tokens: 82_000, window: 200_000, pct: 41 },
            limits: [
                ...(ladder
                    ? [
                          {
                              id: "session",
                              label: "Session",
                              percent: 34,
                              resets: "2h 10m",
                              resets_at: new Date(now + 130 * 60_000).toISOString(),
                          },
                      ]
                    : []),
                { id: "week_all", label: "Week (all models)", percent: 63, resets: "4d", resets_at },
                { id: "week_fable", label: "Week (Fable)", percent: full ? 18 : 22, resets: "4d", resets_at },
            ],
        } as SessionStatus,
        conversationMissions: {
            convoId: CHATS_DEMO_SELECTED,
            // The ladder's session has no mission, as the design's ladder draws it.
            links: hideMission
                ? []
                : [
                      {
                          id: "ms_2193",
                          num: 2193,
                          state: "open",
                          title: missionTitle,
                          body: "",
                          close_summary: null,
                          closed_by: null,
                          closed_over_open_items: 0,
                          origin_convo_id: CHATS_DEMO_SELECTED,
                          created_by: "agent",
                          created_at: now - 3 * day,
                          updated_at: now,
                          last_milestone_at: now,
                          closed_at: null,
                          open_items: 1,
                          needs_you: 0,
                          conversations: 1,
                          milestones: 2,
                          last_milestone: null,
                          current: true,
                          active: true,
                          how: "joined",
                          joined_at: now - 3 * day,
                          ended_at: null,
                      } as unknown as ConversationMissionLink,
                  ],
        },
    };
}

/**
 * A Codex box's account lines, as the bridge reports them: the window is in the label's suffix.
 * `fiveHour` adds the 5-hour window some plans have.
 */
export function chatsDemoCodexLines(
    fiveHour: boolean,
): Array<{ id: string; label: string; percent: number; resets_at: string }> {
    const at = (minutes: number): string => new Date(CHATS_DEMO_NOW + minutes * 60_000).toISOString();
    return [
        ...(fiveHour ? [{ id: "codex:codex:primary", label: "Codex · 5-hour", percent: 52, resets_at: at(65) }] : []),
        { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 6, resets_at: at(3 * 24 * 60) },
    ];
}

export const ITEM_REF_TITLES: Record<number, string> = {
    21: "Paint the garden gate",
    22: "Choose a new colour for the garden shed and prepare a detailed list of supplies for the weekend",
    23: "Order brushes",
    24: "Clean the tools",
    123: "Side panel docs: select a passage and ask the agent about it",
};

export function itemRefsEvent(convoId: string): JournalEvent {
    return {
        seq: 99,
        convo_id: convoId,
        ts: CHATS_DEMO_NOW,
        sender: "agent:alice",
        type: "text",
        payload: {
            body: "Garden checklist: [#21](matron://item/21), [#22](matron://item/22), [#23](matron://item/23), and [#24](matron://item/24) before Saturday.",
            from: "assistant",
        },
    };
}

/**
 * `rows=N`: that many more made-up chats, a few to a day, so the list is long enough to draw only
 * the rows on screen. The rows come in every height: with and without a box, a preview or an emoji
 * in the title. Every tenth is archived.
 */
export function chatsDemoLongList(count: number): { conversations: Conversation[]; archivedIds: Set<string> } {
    const conversations = Array.from({ length: count }, (_, index): Conversation => {
        const at = CHATS_DEMO_NOW - 5 * HOUR - index * 70 * MIN;
        return {
            id: `long-${index}`,
            title: `${index % 13 === 5 ? "🧪 " : ""}Example chat ${index + 1}`,
            session_state: index % 9 === 4 ? "done" : "idle",
            last_seq: 5,
            unread_count: index % 23 === 6 ? 2 : 0,
            snippet: index % 7 === 3 ? "" : `${index % 5 === 2 ? "✅ " : ""}Checked part ${index + 1} of the package.`,
            created_at: at,
            last_ts: at,
            read_up_to_seq: 5,
            agent_device_id: index % 11 === 8 ? null : 11 + (index % 3),
        };
    });
    return {
        conversations,
        archivedIds: new Set(conversations.filter((_, index) => index % 10 === 9).map((chat) => chat.id)),
    };
}

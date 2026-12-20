/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { plainNotice, runningLabel } from "../new/chats/event-labels";
import type { JournalEvent } from "../types";

test.each([
    ["Idle 51 min — asked this session to refresh…", "Idle 51 min · asked to refresh", ""],
    ["Compacted — context now 3.7k/1m", "Compacted the conversation", ""],
    ["Context compacted — conversation history was summarized to free up space", "Compacted the conversation", ""],
    ["/compact is already queued", "Conversation shortening is already scheduled", ""],
    ["Sending /compact", "Shortening the conversation", ""],
    ["Delivered 1 queued message", "Sent 1 queued message", ""],
    ["Sending 2 queued messages:", "Sending 2 queued messages", ""],
    ["No queued messages", "No messages waiting", ""],
    ["Session was idle, auto-resuming", "Resuming the inactive session", ""],
    ["A restart is pending", "Restart scheduled", ""],
    ["Waiting for turn to finish before restarting", "Restarting after this reply", ""],
    ["Restarting…", "Restarting the session", ""],
    ["Codex session restarted.", "Restarted the session", ""],
    ["Session stopped.", "Stopped the session", ""],
    ["Session ended (exit 0)", "Session ended normally", ""],
    ["Logged out", "Signed out", ""],
    ["Allowed once", "Allowed once", ""],
    ["Always allowing", "Always allowed", ""],
    ["Could not deliver your message", "Message not sent · try again", ""],
    ["Could not deliver your answer", "Answer not sent · try again", ""],
    ["The session couldn’t resume", "Could not resume · start a new session", ""],
    ["That conversation can no longer be found or resumed", "Conversation unavailable · start a new session", ""],
    ["Could not carry on", "Could not continue", ""],
    ["Session ended (exit 1)", "Session ended unexpectedly", ""],
    ["Mission #" + "12 renamed · Release review", "Renamed project · Release review", ""],
    ["Mission #" + "12 started · Release review", "Started project · Release review", ""],
    ["Joined mission #12", "Joined mission #12", ""],
    ["Left mission #12", "Left mission #12", ""],
    ["Mission #" + "12 closed", "Closed project", ""],
    ["Mission #" + "12 closed over #" + "14, #" + "15", "Project finished, tasks still open", ""],
    ["Mission #" + "12 handed to alice · Release review", "Gave a project to alice", ""],
    ["Agent saved a memory · Release checklist", "Saved a memory · Release checklist", ""],
    ["Agent updated a memory · Release checklist", "Updated a memory · Release checklist", ""],
    ["You deleted a memory · Release checklist", "You deleted a memory · Release checklist", ""],
    ["This chat is now the Coordinator", "This chat is now the Coordinator", ""],
    ["This chat is no longer the Coordinator", "This chat is no longer the Coordinator", ""],
    ["Coordinator created a routine · Daily check", "Created a scheduled task · Daily check", ""],
    ["Coordinator updated a routine · Daily check", "Updated a scheduled task · Daily check", ""],
    ["You deleted a routine · Daily check", "You deleted a scheduled task · Daily check", ""],
    ["Coordinator · Daily check · Done", "Ran scheduled task · Daily check", ""],
    ["Coordinator · Daily check · Queued", "Scheduled task waiting · Daily check", ""],
    ["Routine missed · Daily check", "Missed scheduled task · Daily check", ""],
    ["Routine not delivered · Daily check — no Coordinator box", "Daily check not sent · no Coordinator machine", ""],
    ["Routine not delivered · Daily check — timeout", "Daily check not sent · timed out", ""],
    ["Routine session-health", "Checked session health", ""],
    ["Coordinator approved the spawn request", "Coordinator approved starting a helper", ""],
    ["Coordinator declined the chat request", "Coordinator declined the chat request", ""],
    ["Spawned session started", "Started a helper session", ""],
    ["Spawn declined", "Helper request declined", ""],
    ["Spawn request expired", "Helper request expired", ""],
    ["Spawn failed — timeout", "Could not start helper · timed out", ""],
    ["Spawn request resolved", "Helper request answered", ""],
    ["Agent spawn request", "Request to start a helper", ""],
    ["alice → an agent chat · #14", "alice requested an agent chat · #14", ""],
    ["19 important things unseen for over 2 hours", "19 important updates unread for over 2 h", ""],
    ["1 important thing unseen for over 1 hour", "1 important update unread for over 1 h", ""],
    ["Reminder #12 (set by the agent): “Check the release”", "Reminder · Check the release", ""],
    ["Timer #12: sending “Check the release”", "Sending reminder · Check the release", ""],
    [
        "Idle 51 min — asked this session to refresh its mission status before it sleeps.",
        "Idle 51 min · asked to refresh project status",
        "",
    ],
    [
        "Idle 51 min — compacting this session’s context (42%) before it sleeps.",
        "Idle 51 min · shortening the conversation",
        "",
    ],
    [
        "Idle 51 min — asked this session to refresh its mission status; compacting its context (42%) once it answers.",
        "Idle 51 min · asked to refresh and will shorten the conversation",
        "",
    ],
    ["Model switched — carrying on.", "Switched models · continuing", ""],
    ["You are now in a room", "Joined the chat", ""],
    ["alice: The example review is ready.", "Got a message from alice", "room_message"],
    [
        "Agent “alice” requests a chat with this session about “Release check”",
        "alice requested a chat · Release check",
        "",
    ],
    ["Agent “alice” asks to join the chat “Release check”", "alice asked to join · Release check", ""],
    ["Agent “alice” started a chat with this session", "alice started a chat", ""],
    ["Example link", "Shared a link", "link"],
    ["3 sessions crashed within 60s", "3 sessions crashed within 1 min", ""],
    ["The usage limit has reset — carrying on automatically.", "Usage limit reset · continuing", ""],
    [
        "The usage limit has reset — sending the Coordinator’s carry-on now.",
        "Usage limit reset · continuing the Coordinator’s task",
        "",
    ],
    [
        "Queued — this chat is mid-turn. It will be delivered when the turn ends.",
        "Message waiting until the reply finishes",
        "",
    ],
    ["Not delivered — this chat is muted.", "Message not sent · chat muted", ""],
    [
        "This session was asleep — waking it to deliver a message from an agent chat room.",
        "Waking the session to deliver a message",
        "",
    ],
    [
        "Couldn’t deliver 1 queued message to this chat — it’s still in the room, and the agent can re-read it with agent_chat_read.",
        "Message not sent · still saved in the chat",
        "",
    ],
    ["Example other", "Update", "other"],
    ["Bash failed", "Command failed · retried", ""],
])("labels %s", (now, after, kind) => {
    expect(plainNotice(now, kind)).toBe(after);
});

function slow(tool: string, duration: string, description?: string, file?: unknown): JournalEvent {
    return {
        seq: 1,
        convo_id: "example",
        ts: 0,
        sender: "agent:alice",
        type: "text",
        payload: {
            notice: { kind: "slow_tool", summary: `${tool} is STILL running (${duration})`, description, file },
        },
    };
}

test.each([
    ["Bash", "Running a command"],
    ["exec_command", "Running exec_command"],
    ["Read", "Reading a file"],
    ["Grep", "Reading files"],
    ["Glob", "Reading files"],
    ["Edit", "Editing a file"],
    ["Write", "Editing a file"],
    ["MultiEdit", "Editing a file"],
    ["apply_patch", "Editing a file"],
    ["file_change", "Editing a file"],
    ["WebFetch", "Searching the web"],
    ["WebSearch", "Searching the web"],
    ["Task", "Running a helper task"],
    ["Agent", "Running a helper task"],
    ["NotebookEdit", "Editing a notebook"],
    ["TodoWrite", "Running TodoWrite"],
    ["AskUserQuestion", "Running AskUserQuestion"],
    ["Skill", "Running Skill"],
    ["ToolSearch", "Running ToolSearch"],
    ["mcp__calendar__list_calendar_events", "Using calendar"],
    ["mcp__calendar__list_events", "Using calendar"],
    ["Other tool", "Running Other tool"],
])("running %s", (tool, label) => {
    expect(runningLabel(slow(tool, "10m"))).toBe(label + " · 10 min");
});
test.each([
    ["Read", "Reading"],
    ["Edit", "Editing"],
    ["Write", "Editing"],
    ["MultiEdit", "Editing"],
    ["NotebookEdit", "Editing"],
    ["apply_patch", "Editing"],
    ["file_change", "Editing"],
])("running %s with a file", (tool, verb) => {
    expect(runningLabel(slow(tool, "6m", undefined, "  index.js  "))).toBe(verb + " index.js · 6 min");
    expect(runningLabel(slow(tool, "6m", "Checking the release", "index.js"))).toBe("Checking the release · 6 min");
});

test.each(["/example/src/index.js", "C:\\example\\src\\index.js", "example/src\\index.js"])(
    "running file never displays the path: %s",
    (file) => expect(runningLabel(slow("Read", "6m", undefined, file))).toBe("Reading index.js · 6 min"),
);

test.each([undefined, null, 123, {}, "", "  ", "/example/", "example/  "])(
    "invalid running file %p falls back",
    (file) => expect(runningLabel(slow("Read", "6m", undefined, file))).toBe("Reading a file · 6 min"),
);

test("running file is single-line and bounded to 80 characters", () => {
    expect(runningLabel(slow("Read", "6m", undefined, "some\nfile.js"))).toBe("Reading some file.js · 6 min");
    expect(runningLabel(slow("Read", "6m", undefined, "x".repeat(90)))).toBe("Reading " + "x".repeat(80) + " · 6 min");
});

test("non-file tools ignore the file field", () => {
    expect(runningLabel(slow("Bash", "6m", undefined, "index.js"))).toBe("Running a command · 6 min");
});

test.each([
    ["45s", "45 s"],
    ["10m", "10 min"],
    ["6m 5s", "6 min"],
    ["1h 0m", "1 h"],
    ["1h 5m 59s", "1 h 5 min"],
    ["60s", "1 min"],
    ["1h 5m", "1 h 5 min"],
])("duration %s", (now, after) =>
    expect(runningLabel(slow("Bash", now, "Running the tests"))).toBe("Running the tests · " + after),
);
test("unknown summaries are preserved", () => expect(plainNotice("Example other", "future")).toBe("Example other"));

test("running description is a single line, bounded to 80 characters", () => {
    expect(runningLabel(slow("Bash", "45s", "  Running\n   the tests  "))).toBe("Running the tests · 45 s");
    expect(runningLabel(slow("Bash", "45s", "x".repeat(90)))).toBe("x".repeat(80) + " · 45 s");
});

test("structured health marker has the same wording", () =>
    expect(plainNotice("Routine fired · session-health")).toBe("Checked session health"));

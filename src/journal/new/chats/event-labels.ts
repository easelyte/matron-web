/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { systemNotice } from "../../system-notice";
import { asString, isObject, type JournalEvent } from "../../types";

export function plainDuration(text: string): string {
    return text.replace(/(\d+)\s*([hms])\b/g, (_, n, unit) => Number(n) + (unit === "m" ? " min" : " " + unit));
}

const names = new Map(
    [
        ["Bash exec_command", "Running a command"],
        ["Read", "Reading a file"],
        ["Grep Glob", "Searching the code"],
        ["Edit Write MultiEdit apply_patch file_change", "Editing a file"],
        ["WebFetch", "Reading a web page"],
        ["WebSearch", "Searching the web"],
        ["Task Agent", "Working with a helper"],
        ["NotebookEdit", "Editing a notebook"],
        ["TodoWrite", "Updating the task list"],
        ["AskUserQuestion", "Asking a question"],
        ["Skill", "Using a skill"],
        ["ToolSearch", "Finding a tool"],
    ].flatMap(([tools, label]) => tools.split(" ").map((tool) => [tool, label] as const)),
);

export function slowTool(event: JournalEvent): RegExpExecArray | null {
    const notice = systemNotice(event);
    return notice?.kind === "slow_tool" ? /^(.+?) (?:is )?still running \(([^)]+)\)$/i.exec(notice.summary) : null;
}

export function runningLabel(event: JournalEvent): string | undefined {
    const match = slowTool(event);
    if (!match) return;
    const tool = match[1];
    const duration = match[2];
    const raw = event.payload.notice;
    const description = isObject(raw) ? asString(raw.description).replace(/\s+/g, " ").trim().slice(0, 80) : "";
    const mcp = /^mcp__.+?__(.+)$/.exec(tool);
    const words = mcp?.[1]
        .replace(/_/g, " ")
        .replace(/^list\b/, "listing")
        .replace(/^get\b/, "getting");
    return (
        (description || names.get(tool) || (words ? words[0].toUpperCase() + words.slice(1) : "Using " + tool)) +
        " · " +
        plainDuration(duration)
    );
}

/** Bridge wording rules, keyed by the first character. The few payload-led
 * patterns use the fallback bucket. Compile once in the lazy skin. */
const wording: Record<string, [RegExp, string][]> = Object.create(null);
for (const rule of String.raw`
Idle (.*?) — asked this session to refresh…|Idle $1 · asked to refresh
Compacted.*|Compacted the conversation
Context compacted.*|Compacted the conversation
/compact is already queued|Conversation shortening is already scheduled
Sending /compact|Shortening the conversation
Delivered (-?\d+) queued message(s?)|Sent $1 queued message$2
Sending (-?\d+) queued message(s?):|Sending $1 queued message$2
No queued messages|No messages waiting
Session was idle, auto-resuming.*|Resuming the inactive session
A restart is pending|Restart scheduled
Waiting for turn to finish before restarting.*|Restarting after this reply
Restarting…|Restarting the session
Claude session restarted\.|Restarted the session
Codex session restarted\.|Restarted the session
Session stopped\.|Stopped the session
Session ended \(exit 0\)|Session ended normally
Logged out|Signed out
Always allowing|Always allowed
Could not deliver your message.*|Message not sent · try again
Could not deliver your answer.*|Answer not sent · try again
The session couldn[’']t resume.*|Could not resume · start a new session
That conversation can no longer be found or resumed.*|Conversation unavailable · start a new session
Could not carry on.*|Could not continue
Session ended \(exit (-?\d+)\)|Session ended unexpectedly
Mission #(-?\d+) renamed(.*?)|Renamed mission #$1$2
Mission #(-?\d+) started(.*?)|Started mission #$1$2
Mission #(-?\d+) closed over (.*?)|Closed mission #$1 with items $2 still open
Mission #(-?\d+) closed|Closed mission #$1
Mission #(-?\d+) handed to (.*?) · (.*?)|Transferred mission #$1 to $2
Mission #(-?\d+) handed to (.*?)|Transferred mission #$1 to $2
Agent saved a memory(.*?)|Saved a memory$1
Agent updated a memory(.*?)|Updated a memory$1
Coordinator created a routine(.*?)|Created a scheduled task$1
Coordinator updated a routine(.*?)|Updated a scheduled task$1
You deleted a routine(.*?)|You deleted a scheduled task$1
Coordinator · (.*?) · Done|Ran scheduled task · $1
Coordinator · (.*?) · Queued|Scheduled task waiting · $1
Routine fired · session-health|Checked session health
Routine fired · (.*?) — queued for the next idle point|Scheduled task waiting · $1
Routine fired · (.*?)|Ran scheduled task · $1
Routine missed · (.*?)|Missed scheduled task · $1
Routine not delivered · (.*?) — no Coordinator box|$1 not sent · no Coordinator machine
Routine not delivered · (.*?) — timeout|$1 not sent · timed out
Routine session-health|Checked session health
Coordinator approved the spawn request(.*?)|Coordinator approved starting a helper$1
Spawned session started|Started a helper session
Spawn declined|Helper request declined
Spawn request expired|Helper request expired
Spawn failed — timeout|Could not start helper · timed out
Spawn request resolved|Helper request answered
Agent spawn request|Request to start a helper
(.*?) → an agent chat · #(-?\d+)|$1 requested an agent chat · #$2
(-?\d+) important thing(s?) unseen for over (-?\d+) hour(s?)|$1 important updates unread for over $3 h
Reminder #(-?\d+) \(set by the agent\): ["“”](.*?)["“”]|Reminder · $2
Timer #(-?\d+): sending ["“”](.*?)["“”]|Sending reminder · $2
Idle (.*?) — asked this session to refresh its mission status before it sleeps.*|Idle $1 · asked to refresh mission status
Idle (.*?) — compacting this session[’']s context.*|Idle $1 · shortening the conversation
Idle (.*?) — asked this session to refresh its mission status;.*|Idle $1 · asked to refresh and will shorten the conversation
Model switched — carrying on\.|Switched models · continuing
You are now in a room|Joined the room
Agent ["“”](.*?)["“”] requests a chat with this session about ["“”](.*?)["“”]|$1 requested a chat · $2
Agent ["“”](.*?)["“”] asks to join the chat ["“”](.*?)["“”]|$1 asked to join · $2
Agent ["“”](.*?)["“”] started a chat with this session|$1 started a chat
(-?\d+) sessions crashed within 60s|$1 sessions crashed within 1 min
The usage limit has reset — carrying on.*|Usage limit reset · continuing
The usage limit has reset — sending the Coordinator[’']s carry-on.*|Usage limit reset · continuing the Coordinator’s task
Queued — this chat is mid-turn\..*|Message waiting until the reply finishes
Not delivered — this chat is muted\.|Message not sent · chat muted
This session was asleep — waking it.*|Waking the session to deliver a message
Couldn[’']t deliver (-?\d+) queued message(s?) to this chat — it[’']s still in the room.*|Message not sent · still available in the room
Bash failed|Command failed · retried
`
    .trim()
    .split("\n")) {
    const [now, after] = rule.split("|");
    const key = now[0] === "(" ? "" : now[0];
    (wording[key] ??= []).push([new RegExp("^" + now + "$"), after]);
}

export function plainNotice(text: string, kind?: string): string {
    if (kind === "room_message" && text.includes(": ")) return "Received a room message from " + text.split(": ")[0];
    if (kind === "link" && text === "Example link") return "Shared a link";
    if (kind === "other" && text === "Example other") return "Session update";
    for (const key of [text[0], ""]) {
        for (const [pattern, after] of wording[key] ?? []) {
            const label = text.replace(pattern, after);
            if (label !== text) return label;
        }
    }
    return text;
}

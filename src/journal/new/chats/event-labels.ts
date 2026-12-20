/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { systemNotice } from "../../system-notice";
import { asString, isObject, type JournalEvent } from "../../types";

function durationSeconds(text: string): number {
    let seconds = 0;
    for (const [, n, unit] of text.matchAll(/(\d+)\s*([hms])/g))
        seconds += Number(n) * (unit === "h" ? 3600 : unit === "m" ? 60 : 1);
    return seconds;
}

export function plainDuration(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    return hours
        ? hours + " h" + (minutes % 60 ? " " + (minutes % 60) + " min" : "")
        : minutes
          ? minutes + " min"
          : Math.floor(seconds) + " s";
}

const names = [
    [/^Bash$/, "Running a command"],
    [/^Read$/, "Reading a file", "Reading"],
    [/^(Grep|Glob)$/, "Reading files"],
    [/^(Edit|Write|MultiEdit|apply_patch|file_change)$/, "Editing a file", "Editing"],
    [/^NotebookEdit$/, "Editing a notebook", "Editing"],
    [/^Web(Fetch|Search)$/, "Searching the web"],
    [/^(Task|Agent)$/, "Running a helper task"],
] as const;

export function slowTool(event: JournalEvent) {
    const notice = systemNotice(event);
    const raw = event.payload.notice;
    if (notice?.kind !== "slow_tool" || !isObject(raw)) return;
    const match = /^(.+?) (?:is )?(?:still )?running(?: \(| · )([\d hmsin]+)\)?$/i.exec(notice.summary);
    if (!match) return;
    const [, tool, duration] = match;
    return {
        tool,
        id: asString(raw.tool_use_id),
        start: event.ts - durationSeconds(duration) * 1000,
        description: asString(raw.description).replace(/\s+/g, " ").trim().slice(0, 80),
        file: asString(raw.file)
            .split(/[\\/]/)
            .pop()!
            .replace(/[\r\n\u2028\u2029]+/g, " ")
            .trim()
            .slice(0, 80),
    };
}

export function runningLabel(event: JournalEvent, now = event.ts): string | undefined {
    const call = slowTool(event);
    if (!call) return;
    const { tool, description, file, start } = call;
    const label = names.find(([pattern]) => pattern.test(tool));
    return (
        (description ||
            (file && label?.[2] ? label[2] + " " + file : label?.[1]) ||
            (tool.startsWith("mcp__") ? "Using " + tool.split("__")[1] : "Running " + tool)) +
        " · " +
        plainDuration((Math.max(now, event.ts) - start) / 1000)
    );
}

/** Bridge wording rules, compiled once in the lazy skin. */
const wording = String.raw`
Idle (.*?) — asked .* refresh…$|Idle $1 · asked to refresh
(?:Compacted|Context compacted).*|Compacted the conversation
/compact is already.*|Conversation shortening is already scheduled
Sending /compact$|Shortening the conversation
Delivered(?= -?\d+ queued messages?$)|Sent
Sending (-?\d+ queued messages?):$|Sending $1
No queued messages$|No messages waiting
Session was idle, auto-resuming.*|Resuming the inactive session
A restart is pending.*|Restart scheduled
Waiting for turn.*|Restarting after this reply
Restarting…$|Restarting the session
(?:Claude|Codex) session restarted\.$|Restarted the session
Session stopped\.$|Stopped the session
Session ended \(exit 0\)$|Session ended normally
Logged out$|Signed out
Always allowing$|Always allowed
Could not deliver your (message|answer).*|!$1 not sent · try again
The session couldn[’']t resume.*|Could not resume · start a new session
That conversation can no longer be found or resumed.*|Conversation unavailable · start a new session
Could not carry on.*|Could not continue
Session ended \(exit -?\d+\)$|Session ended unexpectedly
Mission #(-?\d+) closed over (.*?)$|Project finished, tasks still open
Mission #(-?\d+) (renamed|started|closed)(.*?)$|!$2 project$3
Mission #(-?\d+) handed to (.*?)(?: · .*?)?$|Gave a project to $2
Agent (?=(?:saved|updated) a memory)|!
(?:Coordinator )?(created|updated|You deleted) a routine|!$1 a scheduled task
Coordinator · (.*?) · Done$|Ran scheduled task · $1
Coordinator · (.*?) · Queued$|Scheduled task waiting · $1
Routine (?:fired · )?session-health$|Checked session health
Routine fired · (.*?) — queued for the next idle point$|Scheduled task waiting · $1
Routine fired ·|Ran scheduled task ·
Routine missed ·|Missed scheduled task ·
Routine not delivered · (.*?) — no Coordinator box$|$1 not sent · no Coordinator machine
Routine not delivered · (.*?) — timeout$|$1 not sent · timed out
Coordinator approved the spawn request|Coordinator approved starting a helper
Spawned session started$|Started a helper session
Spawn declined$|Helper request declined
Spawn request expired$|Helper request expired
Spawn failed — timeout$|Could not start helper · timed out
Spawn request resolved$|Helper request answered
Agent spawn request$|Request to start a helper
(.*?) → an agent chat · #(-?\d+)$|$1 requested an agent chat · #$2
(-?\d+) important thing(s?) unseen for over (-?\d+) hour(s?)$|$1 important update$2 unread for over $3 h
Reminder #-?\d+ \(set by the agent\): ["“”](.*?)["“”]$|Reminder · $1
Timer #-?\d+: sending ["“”](.*?)["“”]$|Sending reminder · $1
Idle (.*?) — asked .* status before.*|Idle $1 · asked to refresh project status
Idle (.*?) — compacting.*|Idle $1 · shortening the conversation
Idle (.*?) — asked .* status;.*|Idle $1 · asked to refresh and will shorten the conversation
Model switched — carrying on\.$|Switched models · continuing
You are now in a room$|Joined the chat
Agent ["“”](.*?)["“”] requests a chat .* about ["“”](.*?)["“”]$|$1 requested a chat · $2
Agent ["“”](.*?)["“”] asks to join .* ["“”](.*?)["“”]$|$1 asked to join · $2
Agent ["“”](.*?)["“”] started a chat.*|$1 started a chat
(-?\d+) sessions crashed within 60s$|$1 sessions crashed within 1 min
The usage limit has reset — carrying.*|Usage limit reset · continuing
The usage limit has reset — sending.*|Usage limit reset · continuing the Coordinator’s task
Queued — this chat is mid-turn.*|Message waiting until the reply finishes
Not delivered — this chat is muted\.$|Message not sent · chat muted
This session was asleep.*|Waking the session to deliver a message
Couldn[’']t deliver .*still in the room.*|Message not sent · still saved in the chat
Bash failed$|Command failed · retried
`
    .trim()
    .split("\n")
    .map((rule) => {
        const i = rule.lastIndexOf("|");
        return [new RegExp("^" + rule.slice(0, i)), rule.slice(i + 1)] as const;
    });

/** The bridge tags room messages `room`; `room_message` is the older (turn-cause) name, kept for safety. */
export const isRoomNoticeKind = (kind?: string): boolean => kind === "room" || kind === "room_message";

export function plainNotice(text: string, kind?: string): string {
    if (isRoomNoticeKind(kind) && text.includes(": ")) return "Got a message from " + text.split(": ")[0];
    if (kind === "link" && text === "Example link") return "Shared a link";
    if (kind === "other" && text === "Example other") return "Update";
    for (const [pattern, after] of wording) {
        if (pattern.test(text)) {
            const cap = after.startsWith("!");
            const label = text.replace(pattern, cap ? after.slice(1) : after);
            return cap ? label[0].toUpperCase() + label.slice(1) : label;
        }
    }
    return text;
}

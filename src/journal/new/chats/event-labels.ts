/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { systemNotice } from "../../system-notice";
import { isShellStep } from "../../turn-grouping";
import { asString, isObject, type JournalEvent } from "../../types";
import { isPersonSender } from "../../room-sender";

const permissionChoice = /^perm:[0-9a-f-]{36}:(allow|always|deny)$/;
const permissionReply =
    /^\s*(?:✅ Always allowing (.+) for this session\.|(?:✅ Allowed once: |Allowed for this session: |Allowed once: )(.*)|(?:⛔ Denied: |Denied: )(.*))/u;

export function permissionPrompt(event: JournalEvent) {
    const { options, permission, question } = event.payload;
    if (
        event.type !== "prompt" ||
        !Array.isArray(options) ||
        !options.length ||
        !options.every((option) => isObject(option) && permissionChoice.test(asString(option.value)))
    )
        return;
    const raw = asString(question);
    const details = /(?:wants to run (mcp__\S+|[A-Z]\w*)[^\r\n]*|^Details:[ \t]*\r?\n([^\r\n]+))(?:\r?\n|$)/m.exec(raw);
    const tool =
        (isObject(permission) ? asString(permission.tool).trim() : "") || (details?.[1] || details?.[2] || "").trim();
    return {
        tool,
        input: isObject(permission) ? permission.input : undefined,
        rawInput: details ? raw.slice(details.index + details[0].length) : "",
    };
}

function permissionToolName(tool: string, includeAction: boolean): string {
    if (tool === "Bash") return "a command";
    const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
    if (!mcp) return tool;
    const server = mcp[1].replace(/^claude_ai_/, "").replaceAll("_", " ");
    return includeAction ? `${server} (${mcp[2].replaceAll("_", " ")})` : server;
}

const invisibleInput = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/u;
// A space that looks like the ordinary one, so " in " in a value could pass for the joining word.
const oddSpace = /(?! )\p{Zs}/u;
const unseenInput = new RegExp(`${invisibleInput.source}|${oddSpace.source}`, "gu");
const fileTools = new Set(["Read", "Write", "Edit", "NotebookEdit"]);
const pathFields = ["file_path", "path", "notebook_path"];

function permissionInputObject(input: string): Record<string, unknown> | undefined {
    try {
        const value: unknown = JSON.parse(input);
        if (!isObject(value)) return;
        // A parsed object alone cannot reveal duplicate fields in the request.
        const keys = new Set<string>();
        let depth = 0;
        for (const [token, separator] of input.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}\[\]]/gs)) {
            if (token === "{" || token === "[") depth++;
            else if (token === "}" || token === "]") depth--;
            else if (depth === 1 && separator) {
                const key: string = JSON.parse(token.slice(0, -separator.length));
                if (keys.has(key)) return;
                keys.add(key);
            }
        }
        return value;
    } catch {
        return undefined;
    }
}

function plainField(value: unknown): value is string {
    return typeof value === "string" && !!value && value === value.trim() && !invisibleInput.test(value);
}

// Wording that joins a search's parts, inside a value or at its end (where the next join completes it).
const patternJoin = / in(?: |$)| \(glob(?: |$)/;
const pathJoin = / \(glob(?: |$)/;

function permissionTarget(fields: Record<string, unknown>, search: boolean): string {
    if (!search) {
        const paths = pathFields.filter((key) => Object.hasOwn(fields, key));
        const path = fields[paths[0]];
        return paths.length === 1 && plainField(path) ? path : "";
    }
    const { pattern, path, glob } = fields;
    if (
        !plainField(pattern) ||
        Object.entries(fields).some(
            ([key, value]) => !["pattern", "path", "glob"].includes(key) || !plainField(value) || oddSpace.test(value),
        ) ||
        patternJoin.test(pattern) ||
        (typeof path === "string" && pathJoin.test(path))
    )
        return "";
    return pattern + (path ? ` in ${path}` : "") + (glob ? ` (glob ${glob})` : "");
}

function visibleRawInput(input: string): string {
    return input.replace(unseenInput, (value) =>
        value
            .split("")
            .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
            .join(""),
    );
}

export function permissionCardDetails(event: JournalEvent) {
    const prompt = permissionPrompt(event);
    if (!prompt) return;
    const { tool, input, rawInput } = prompt;
    const emptyInput = /^(?:\{\s*\}|\[\s*\])?$/;
    const shell = isShellStep({ tool });
    const text = asString(input);
    const structured = isObject(input) || Array.isArray(input) ? JSON.stringify(input) : text;
    const line = isObject(input) ? asString(input.command) : text;
    const hasStructured = shell && typeof input === "string" ? !!text.trim() : !emptyInput.test(structured.trim());
    const search = tool === "Glob" || tool === "Grep";
    const raw = hasStructured ? structured : emptyInput.test(rawInput.trim()) ? "" : rawInput;
    const canSummarize = search || fileTools.has(tool);
    const fields = canSummarize ? (isObject(input) ? input : permissionInputObject(raw)) : undefined;
    const target = fields ? permissionTarget(fields, search) : "";
    const showRaw = canSummarize && !!raw && !target;
    return {
        title: `Allow ${permissionToolName(tool, true) || "this request"}?`,
        command: shell ? (line.trim() ? line : rawInput.trim() ? rawInput : "") : "",
        target,
        details: showRaw
            ? visibleRawInput(raw)
            : hasStructured
              ? structured
              : raw
                ? asString(event.payload.question)
                : "",
        showRaw,
    };
}

export function permissionReplyNotice(event: JournalEvent) {
    const { notice } = event.payload;
    return event.type === "text" && isObject(notice) && notice.kind === "permission" ? notice : undefined;
}

export function permissionReplyLabel(event: JournalEvent, followsPrompt: boolean): string | undefined {
    if (event.type !== "text") return;
    const notice = permissionReplyNotice(event);
    const untaggedAgent =
        followsPrompt &&
        !event.payload.notice &&
        (event.sender === "agent" ||
            event.sender.startsWith("agent:") ||
            (isPersonSender(event.sender) && event.payload.via === "agent"));
    if (!notice && !untaggedAgent) return;
    const match = permissionReply.exec(asString(event.payload.body));
    if (!notice && !match) return;
    const verdict = asString(notice?.verdict) || (match && (match[3] === undefined ? "allow" : "deny")) || "";
    return permissionAnswerLabel(
        asString(notice?.tool) || (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim(),
        verdict,
    );
}

export function permissionAnswerLabel(tool: string, choice?: string): string {
    const verdict = choice?.trim().toLowerCase() || "";
    const decision = permissionChoice.exec(verdict)?.[1] ?? verdict;
    const status = /^(?:deny|denied)$/.test(decision) ? "Denied" : /^(?:allow|always)/.test(decision) ? "Allowed" : "";
    return status ? `${status} ${permissionToolName(tool, false) || "a permission request"}` : "Permission answered";
}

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

// A clipped summary or the first line of a multiline message has no closing quote.
// Match the envelope only, leaving quotes and line breaks inside the message intact.
const reminderPrefix = /^(?:⏰\s*)?(Reminder #-?\d+ \(set by the agent(?:, [^)]+)?\): |Timer #-?\d+: sending )["“”]/u;

export function quietReminder(event: JournalEvent): JournalEvent {
    const { body, notice } = event.payload;
    if (!isObject(notice) || notice.kind !== "reminder" || typeof body !== "string") return event;
    const prefix = reminderPrefix.exec(body);
    if (!prefix) return event;
    const lead = prefix[1].startsWith("Timer") ? "Sending reminder" : "Reminder";
    const message = body.slice(prefix[0].length).replace(/["“”]$/, "");
    const summary = asString(notice.summary).replace(reminderPrefix, "");
    const preview = summary.length > message.length ? summary.replace(/["“”]$/, "") : summary;
    return {
        ...event,
        payload: {
            ...event.payload,
            body: message,
            notice: { ...notice, summary: lead + " · " + preview },
            quietStandalone: true,
        },
    };
}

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

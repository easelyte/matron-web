/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Pure rules for the new chat screen: the agent's name above its messages, the summary on a
 * folded run of tool steps, and the hook another surface registers to open a file chip. No React:
 * the screen's markup reads these through the skin context.
 */

import { isSystemNoticeEvent, stampedSession } from "../../system-notice";
import { eventToStep, isOperatorEvent } from "../../turn-assembly";
import { displaySender, type ConnectionState, type JournalEvent, type SessionStatus } from "../../types";
import { changedFiles, classify, isShellStep, stepsOf, type Step, type TurnItem } from "../../turn-grouping";

/** "Sent" marks the reader's own messages that this page sent and the server has echoed back,
 * as the prototype draws it: earlier history carries no status, and neither an outbox entry
 * nor an agent reply is evidence of a send. */
export function hasSentReceipt(
    event: JournalEvent,
    username: string | undefined,
    sentThisSession: (localId: string) => boolean,
): boolean {
    return (
        !!username &&
        event.sender === `user:${username}` &&
        (event.type === "text" || event.type === "image" || event.type === "file") &&
        typeof event.payload.local_id === "string" &&
        event.payload.local_id.length > 0 &&
        sentThisSession(event.payload.local_id)
    );
}

/** An outbox row remains local until its journal echo comes back. */
export function pendingMessageLabel(connection: ConnectionState): string {
    return connection === "online" ? "Sending…" : "Queued";
}

const MODEL_FAMILIES = ["opus", "sonnet", "haiku", "fable"] as const;

function capitalize(word: string): string {
    return word ? word[0].toLocaleUpperCase() + word.slice(1) : word;
}

const CLAUDE_MODEL = /\b(opus|sonnet|haiku|fable)\b(?:[- ](\d{1,2})\b(?:[-.](\d{1,2})\b)?)?/i;
const OPENAI_MODEL = /\b(gpt|codex|openai|o\d)\b/i;

/** "Opus 5.6" from a Claude model id or label; an alias with no version is its family, "Opus". */
function claudeModel(text: string): string | undefined {
    const [, family, major, minor] = CLAUDE_MODEL.exec(text) ?? [];
    if (!family) return;
    const name = capitalize(family.toLowerCase());
    return major ? `${name} ${minor ? `${major}.${minor}` : major}` : name;
}

/**
 * The short name of an agent, for chips and the status sheet: the model family ("Opus", "Sonnet") when the model is
 * known, "Codex" for an OpenAI model, else the sender's own name, capitalized.
 */
export function agentName(model: string | undefined, sender: string): string {
    const lower = model?.toLowerCase() ?? "";
    const family = MODEL_FAMILIES.find((name) => lower.includes(name));
    if (family) return capitalize(family);
    if (OPENAI_MODEL.test(lower)) return "Codex";
    const separator = sender.indexOf(":");
    return capitalize(separator === -1 ? sender : sender.slice(separator + 1));
}

/** "Opus · high": the agent's name and its effort level, for the header's second line. */
export function modelEffortLine(model: string, effort: string | null | undefined): string {
    const name = agentName(model, model);
    const level = effort?.trim();
    return level ? `${name} · ${level}` : name;
}

/** A compact label for the main chat header, using the active session model and backend. */
export function chatHeaderModel(status: SessionStatus | undefined, codex: boolean): string | undefined {
    const model = status?.model?.trim();
    if (codex || (model && OPENAI_MODEL.test(model))) return "Codex";
    if (!model || /^(default|unknown)$/i.test(model)) return;
    const label = status?.model_options?.find((option) => option.value === model)?.label?.trim();
    return claudeModel(model) ?? (label ? (claudeModel(label) ?? label) : model);
}

function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
}

function wentWrong({ status, exit, source }: Step): string | undefined {
    const payload = (source as JournalEvent | undefined)?.payload;
    // A command that ran well and printed the word "permission" comes marked as denied too.
    if (status !== "failed" || (payload?.denied && exit === 0)) return;
    return payload?.denied || payload?.status === "declined" ? "refused" : "failed";
}

/**
 * What did not go well in work, for where it is folded: how it ended, by its last step once it is
 * `done`, and how many of the other steps were refused or failed, which the agent got past.
 */
export function workTrouble(steps: readonly Step[], done = true): [ended?: string, others?: string] {
    const last = done ? steps.at(-1) : undefined;
    const end = last && wentWrong(last);
    const ways = steps.map((step) => step !== last && wentWrong(step));
    const others = ["refused", "failed"].flatMap((way) => {
        const count = ways.filter((other) => other === way).length;
        return count ? `${count} ${end ? "earlier " : ""}step${count > 1 ? "s" : ""} ${way}` : [];
    });
    const alone = end === "failed" ? "Failed" : "Refused";
    return [
        last?.status === "stopped" ? "Stopped" : end && (steps.length > 1 ? `Last step ${end}` : alone),
        others.join(", "),
    ];
}

/** Whether a step made or changed a Matron document. */
export const isDocStep = (step: Step): boolean => /__docs_(create|edit|shared_edit)$/.test(step.tool);

/** What it did; its description is the document's title. */
export function docSentence({ tool, input }: Step): string {
    return `${tool.endsWith("create") ? "Wrote" : "Changed"} ${input.description ? `“${input.description}”` : "a document"}`;
}

/**
 * The words after "N steps" on a folded run of tool calls: what the run did, in the
 * drawing’s order ("Searched code, read 2 files, ran a command"). Empty for no steps; one that
 * was refused or failed did nothing.
 */
export function stepsSummary(items: readonly TurnItem[]): string {
    const steps = stepsOf(items).filter((step) => !wentWrong(step));
    let commands = 0;
    let reads = 0;
    let searches = 0;
    let web = 0;
    let helpers = 0;
    for (const step of steps) {
        const key = classify(step).key;
        if (key === "look") reads += 1;
        else if (key === "search") searches += 1;
        else if (key === "web") web += 1;
        else if (key === "helper") helpers += 1;
        else if (key !== "change" && isShellStep(step)) commands += 1;
    }
    const changed = changedFiles(steps).length;
    const docs = steps.filter(isDocStep);
    const titles = new Set(docs.map((step) => step.input.description)).size;
    const parts = [
        searches && (searches === 1 ? "Searched code" : `Searched code ${searches} times`),
        reads && `Read ${plural(reads, "file", "files")}`,
        changed && `Changed ${plural(changed, "file", "files")}`,
        titles && (titles === 1 ? docSentence(docs[0]) : `Changed ${titles} documents`),
        commands && (commands === 1 ? "Ran a command" : `Ran ${commands} commands`),
        web && `Looked up ${plural(web, "page", "pages")}`,
        helpers && `Started ${plural(helpers, "helper", "helpers")}`,
    ].filter((part): part is string => Boolean(part));
    return parts.map((part, index) => (index ? part[0].toLowerCase() + part.slice(1) : part)).join(", ");
}

const fromAgent = (event: JournalEvent): boolean =>
    (event.sender === "agent" || event.sender.startsWith("agent:")) && !isSystemNoticeEvent(event);

/** The model an agent's own message says it was written by, when the event carries one. */
export function ownAgentModel(event: JournalEvent): string | undefined {
    const model = fromAgent(event) ? event.payload?.model : undefined;
    return typeof model === "string" && model.trim() ? model.trim() : undefined;
}

/** The name above a message: the model that wrote it with its version ("Opus 5.6"), "Codex" for
 * an OpenAI model, else the sender's own name. */
export function messageAgentName(event: JournalEvent): string {
    const model = ownAgentModel(event);
    return model ? (claudeModel(model) ?? agentName(model, model)) : displaySender(event.sender);
}

const sameAuthor = (a: JournalEvent, b: JournalEvent): boolean =>
    a.sender === b.sender && stampedSession(a) === stampedSession(b);

/** What the agent said, as opposed to a card or a line about its work: those carry no model. */
const isProse = (event: JournalEvent): boolean => event.type === "text" && fromAgent(event) && !eventToStep(event);

/**
 * The message whose author also did the work at `index`: the agent's next one before the user
 * speaks again, else its last one that names its model. "session" when the agent has said nothing
 * in these events, and undefined when only messages without a model are left to go by.
 */
function workAuthor(events: readonly JournalEvent[], index: number): JournalEvent | "session" | undefined {
    const work = events[index];
    for (let next = index + 1; next < events.length && !isOperatorEvent(events[next]); next += 1)
        if (sameAuthor(events[next], work) && isProse(events[next])) return events[next];
    let spoke = false;
    for (let last = index - 1; last >= 0; last -= 1) {
        const event = events[last];
        if (!sameAuthor(event, work)) continue;
        if (ownAgentModel(event)) return event;
        spoke ||= isProse(event);
    }
    return spoke ? undefined : "session";
}

/** The name above an event of the open chat; `session` is the chat's own model, for work that
 * comes before the agent's first message. Messages from before models were sent keep the box. */
export function eventAgentName(
    event: JournalEvent,
    events: readonly JournalEvent[],
    session: string | undefined,
): string {
    if (ownAgentModel(event) || !fromAgent(event) || isProse(event)) return messageAgentName(event);
    const index = events.findIndex((other) => other.seq === event.seq && other.convo_id === event.convo_id);
    const author = index < 0 ? undefined : workAuthor(events, index);
    return author === "session" ? (session ?? messageAgentName(event)) : messageAgentName(author ?? event);
}

/** Name a streaming reply as the agent's last message was named. */
export function streamAgentName(events: readonly JournalEvent[], session?: string): string {
    let index = events.length - 1;
    while (index >= 0 && !fromAgent(events[index])) index -= 1;
    const last = events[index];
    return last ? eventAgentName(last, events, session) : (session ?? "agent");
}

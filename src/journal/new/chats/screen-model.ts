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

import { changedFiles, classify, isShellStep, stepsOf, type TurnItem } from "../../turn-grouping";

const MODEL_FAMILIES = ["opus", "sonnet", "haiku"] as const;

function capitalize(word: string): string {
    return word ? word[0].toLocaleUpperCase() + word.slice(1) : word;
}

/**
 * The name an agent goes by in the chat: the model family ("Opus", "Sonnet") when the model is
 * known, "Codex" for an OpenAI model, else the sender's own name, capitalized.
 */
export function agentName(model: string | undefined, sender: string): string {
    const lower = model?.toLowerCase() ?? "";
    const family = MODEL_FAMILIES.find((name) => lower.includes(name));
    if (family) return capitalize(family);
    if (/\b(gpt|codex|openai|o\d)\b/.test(lower)) return "Codex";
    const separator = sender.indexOf(":");
    return capitalize(separator === -1 ? sender : sender.slice(separator + 1));
}

/** "Opus · high": the agent's name and its effort level, for the header's second line. */
export function modelEffortLine(model: string, effort: string | null | undefined): string {
    const name = agentName(model, model);
    const level = effort?.trim();
    return level ? `${name} · ${level}` : name;
}

function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
}

/**
 * The words after "N steps" on a folded run of tool calls: what the run did, biggest kinds of work
 * first ("Ran 3 commands · Changed 2 files"). Empty when the run has no steps.
 */
export function stepsSummary(items: readonly TurnItem[]): string {
    const steps = stepsOf(items);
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
    const changed = changedFiles(items).length;
    const parts = [
        commands && `Ran ${plural(commands, "command", "commands")}`,
        changed && `Changed ${plural(changed, "file", "files")}`,
        reads && `Read ${plural(reads, "file", "files")}`,
        searches && `Searched ${plural(searches, "time", "times")}`,
        web && `Looked up ${plural(web, "page", "pages")}`,
        helpers && `Started ${plural(helpers, "helper", "helpers")}`,
    ].filter((part): part is string => Boolean(part));
    return parts.join(" · ");
}

/** A file chip's attachment, as a file preview surface needs it. */
export interface ChatFile {
    mediaId: string;
    name?: string;
    contentType?: string;
    size?: number;
}

export type OpenFile = (file: ChatFile) => void;

let openFileHandler: OpenFile | undefined;

/**
 * Registers what a file chip in the chat opens (a preview panel). Returns the call that removes
 * it. With nothing registered a chip keeps its current behaviour (preview or download).
 */
export function setOnOpenFile(handler: OpenFile | undefined): () => void {
    openFileHandler = handler;
    return () => {
        if (openFileHandler === handler) openFileHandler = undefined;
    };
}

/** The registered file opener, if any. */
export function onOpenFile(): OpenFile | undefined {
    return openFileHandler;
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Rules for the new chat screen: the agent's name above its messages, the summary on a
 * folded run of tool steps, and header fitting. No React:
 * the screen's markup reads these through the skin context.
 */

import { usageOrderRank } from "../../status";
import { isSystemNoticeEvent } from "../../system-notice";
import { displaySender, type JournalEvent, type SessionStatus } from "../../types";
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

/** New look: account meters first, box vitals last (the old look keeps its own order). */
export function newHeaderMeters(meters: NonNullable<SessionStatus["limits"]>): NonNullable<SessionStatus["limits"]> {
    const rank = (meter: NonNullable<SessionStatus["limits"]>[number]): number => {
        const base = usageOrderRank(meter);
        return base < 2 ? base + 7 : base === 4 ? 5 : base === 5 ? 4 : base;
    };
    return meters
        .map((meter, index) => ({ meter, index }))
        .sort((a, b) => rank(a.meter) - rank(b.meter) || a.index - b.index)
        .map((entry) => entry.meter);
}

/** Measure the new chat header's natural second line and determine its narrow band. */
function measureHeaderFit(
    header: HTMLElement,
    codex: boolean,
    contextPercent: number | undefined,
    hasMeters: boolean,
    hasRooms: boolean,
): { step: number; vitalsHidden: boolean } | undefined {
    const css = getComputedStyle(header);
    const px = (prop: string): number => parseFloat(css.getPropertyValue(prop)) || 0;
    const content = header.clientWidth - px("padding-left") - px("padding-right");
    // Source: the Claude grid (Context | Week/Fable) fits above 810px,
    // the two-cell Codex account above 670px; their vitals columns at
    // 940px and above 810px respectively.
    const vitalsHidden = codex ? content <= 810 : content < 940;
    let step = 0;
    if (content <= (codex ? 670 : 810)) {
        const meta = header.querySelector<HTMLElement>(".mj_HeaderMeta");
        const avatar = header.querySelector<HTMLElement>(".mn_ChatAvatar");
        const button = header.querySelector<HTMLElement>(".mj_HeaderControls .mj_IconButton");
        if (!meta || !avatar || !button) return;
        // Measure the untruncated line in its actual fonts. Absolute layout
        // prevents the intrinsic width from affecting the header's tracks.
        const saved = meta.style.cssText;
        meta.style.position = "absolute";
        meta.style.width = "max-content";
        meta.style.maxWidth = "none";
        meta.style.contain = "none";
        const natural = meta.getBoundingClientRect().width;
        meta.style.cssText = saved;
        const gap = px("column-gap");
        const controls = header.querySelector<HTMLElement>(".mj_HeaderControls");
        const buttonGap = controls ? parseFloat(getComputedStyle(controls).columnGap) || 0 : 0;
        const buttonWidth = button.getBoundingClientRect().width;
        // 16px of clearance from the second line before the next control.
        // Back stays where the app places it; do not count it as a control
        // in the prototype's fitting algorithm.
        const available = content - avatar.getBoundingClientRect().width - gap - natural - 16;
        let count = 4 + Number(hasRooms) + Number(contextPercent !== undefined) + Number(hasMeters);
        const controlsWidth = (): number => count * buttonWidth + (count - 1) * buttonGap;
        // The remaining Context cell has ordinary 8px label/track/value
        // gaps. Measure its figure because a 100% reading is wider.
        const canvas = document.createElement("canvas").getContext("2d");
        const font = getComputedStyle(meta);
        let contextWidth = 0;
        if (canvas && contextPercent !== undefined) {
            canvas.font = `400 ${font.fontSize} ${font.fontFamily}`;
            const label = canvas.measureText("Context").width;
            canvas.font = `500 ${font.fontSize} ${font.fontFamily}`;
            // The visible figure uses tabular numbers; Canvas has no
            // font-variant-numeric setting. The font's zero has that
            // advance (unlike the narrower proportional 1).
            const digits = String(Math.round(contextPercent)).replace(/\d/g, "0");
            const percent = canvas.measureText(`${digits}%`).width;
            contextWidth = label + 44 + percent + 16;
        }
        step = 1;
        if (!contextWidth || available < controlsWidth() + gap + contextWidth) {
            step = 2;
            if (available < controlsWidth()) {
                step = 3;
                count -= Number(hasRooms);
                if (available < controlsWidth()) {
                    step = 4;
                    count -= Number(contextPercent !== undefined);
                    if (available < controlsWidth()) step = 5;
                }
            }
        }
    }
    return { step, vitalsHidden };
}

/** The model an agent's own message says it was written by, when the event carries one. */
export function ownAgentModel(event: JournalEvent): string | undefined {
    if (!event.sender.startsWith("agent:") || isSystemNoticeEvent(event)) return undefined;
    const model = event.payload?.model;
    return typeof model === "string" && model.trim() ? model : undefined;
}

/** Name a streaming reply as the most recent agent message was named. */
export function streamAgentName(events: readonly JournalEvent[]): string {
    for (let index = events.length - 1; index >= 0; index -= 1) {
        const event = events[index];
        if (!event.sender.startsWith("agent:") || isSystemNoticeEvent(event)) continue;
        const model = ownAgentModel(event);
        return model ? agentName(model, event.sender) : displaySender(event.sender);
    }
    return "agent";
}

/** Observe layout changes only while the skin's header is mounted. */
export function observeHeaderFit(
    header: HTMLElement | null,
    narrowWidth: number,
    codex: boolean,
    contextPercent: number | undefined,
    hasMeters: boolean,
    hasRooms: boolean,
    setFit: (
        update: (previous: { step: number; vitalsHidden: boolean } | undefined) => {
            step: number;
            vitalsHidden: boolean;
        },
    ) => void,
): (() => void) | undefined {
    if (!header) return;
    let active = true;
    const measure = (): void => {
        if (!active || !header.clientWidth || window.innerWidth <= narrowWidth) return;
        const measured = measureHeaderFit(header, codex, contextPercent, hasMeters, hasRooms);
        if (!measured) return;
        const { step, vitalsHidden } = measured;
        setFit((prev) => (prev?.step === step && prev.vitalsHidden === vitalsHidden ? prev : measured));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(header);
    void document.fonts?.ready.then(measure);
    return () => {
        active = false;
        observer?.disconnect();
    };
}

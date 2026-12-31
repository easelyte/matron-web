/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One-tap New session (redesign v6 surface C): the box's start options, the operator's
 * remembered defaults (client-side, per box — CONTRACTS 4).
 */

import { type RecentFolder, type Session } from "./types";

export type AgentKind = "claude" | "codex";

export interface ModelOption {
    value: string;
    label: string;
}

/** What a box offers for a new session: the bridge's `recent_folders` reply. */
export interface SessionOptions {
    folders: RecentFolder[];
    models: ModelOption[];
    /** The model a start with no pick runs on, when the box knows it. */
    defaultModel?: string;
    agents: AgentKind[];
    defaultAgent?: AgentKind;
    /** The folder a start with no workdir uses, when the box reports it. */
    defaultFolder?: string;
    /** Claude effort levels a start may name (without the bridge's own `default` alias). */
    effortOptions: ModelOption[];
    /** What a start with no effort runs at, when the box says. Display only. */
    defaultEffort?: string;
}

/** The operator's stored choice for one-tap start ("Remember as my defaults"). */
export interface RememberedDefaults {
    folder?: string;
    model?: string;
    agent?: AgentKind;
    effort?: string;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

export const asAgent = (value: unknown): AgentKind | undefined =>
    value === "claude" || value === "codex" ? value : undefined;

function readChoices(key: string): RememberedDefaults | undefined {
    try {
        const raw = JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
        if (!isRecord(raw)) return undefined;
        return {
            folder: typeof raw.folder === "string" ? raw.folder : undefined,
            model: typeof raw.model === "string" ? raw.model : undefined,
            agent: asAgent(raw.agent),
            effort: typeof raw.effort === "string" ? raw.effort : undefined,
        };
    } catch {
        return undefined;
    }
}

export function readRememberedDefaults(boxId: number | string): RememberedDefaults | undefined {
    return readChoices(`matron.newSessionDefaults.${boxId}`);
}

function lastChoicesKey(session: Session, box?: number): string {
    return `matron.lastChoices:${encodeURIComponent(session.serverUrl)}:${session.userId}${box === undefined ? "" : `:${box}`}`;
}

export function remembersLastChoices(session?: Session): boolean {
    try {
        return !!session && localStorage.getItem(lastChoicesKey(session)) === "true";
    } catch {
        return false;
    }
}

function writeChoice(key: string, value: boolean | RememberedDefaults): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Storage may be unavailable.
    }
}

export function setRememberLastChoices(session: Session, enabled: boolean): void {
    writeChoice(lastChoicesKey(session), enabled);
}

export function readLastChoices(session: Session | undefined, box: number): RememberedDefaults | undefined {
    if (!session || !remembersLastChoices(session)) return;
    return readChoices(lastChoicesKey(session, box));
}

export function writeLastChoices(session: Session | undefined, box: number, picks: RememberedDefaults): void {
    if (!session || !remembersLastChoices(session)) return;
    writeChoice(lastChoicesKey(session, box), picks);
}

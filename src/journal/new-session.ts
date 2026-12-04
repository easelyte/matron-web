/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One-tap New session (redesign v6 surface C): the box's start options, the operator's
 * remembered defaults (client-side, per box — CONTRACTS 4).
 */

import { type RecentFolder } from "./types";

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const asAgent = (value: unknown): AgentKind | undefined =>
    value === "claude" || value === "codex" ? value : undefined;

export function parseSessionOptions(result: unknown): SessionOptions {
    const body = isRecord(result) ? result : {};
    const folders = Array.isArray(body.folders)
        ? body.folders.flatMap((raw): RecentFolder[] => {
              if (!isRecord(raw) || typeof raw.path !== "string" || !raw.path) return [];
              const lastUsed =
                  typeof raw.last_used === "number" && Number.isFinite(raw.last_used) ? raw.last_used : null;
              return [{ path: raw.path, last_used: lastUsed }];
          })
        : [];
    const models = Array.isArray(body.model_options)
        ? body.model_options.flatMap((raw): ModelOption[] =>
              isRecord(raw) && typeof raw.value === "string" && raw.value
                  ? [{ value: raw.value, label: typeof raw.label === "string" && raw.label ? raw.label : raw.value }]
                  : [],
          )
        : [];
    const efforts = Array.isArray(body.effort_options)
        ? body.effort_options.flatMap((raw): ModelOption[] =>
              isRecord(raw) && typeof raw.value === "string" && raw.value && raw.value !== "default"
                  ? [{ value: raw.value, label: typeof raw.label === "string" && raw.label ? raw.label : raw.value }]
                  : [],
          )
        : [];
    const agents = Array.isArray(body.agent_options)
        ? body.agent_options.flatMap((raw): AgentKind[] => {
              const agent = asAgent(isRecord(raw) ? raw.value : raw);
              return agent ? [agent] : [];
          })
        : [];
    return {
        folders,
        models,
        defaultModel: typeof body.default_model === "string" && body.default_model ? body.default_model : undefined,
        agents: agents.length ? agents : ["claude"],
        defaultAgent: asAgent(body.default_agent),
        defaultFolder: typeof body.default_folder === "string" && body.default_folder ? body.default_folder : undefined,
        effortOptions: efforts,
        defaultEffort: typeof body.default_effort === "string" && body.default_effort ? body.default_effort : undefined,
    };
}

const rememberKey = (boxId: number | string): string => `matron.newSessionDefaults.${boxId}`;

export function readRememberedDefaults(boxId: number | string): RememberedDefaults | undefined {
    try {
        const raw = JSON.parse(localStorage.getItem(rememberKey(boxId)) ?? "null") as unknown;
        if (!isRecord(raw)) return undefined;
        return {
            folder: typeof raw.folder === "string" && raw.folder ? raw.folder : undefined,
            model: typeof raw.model === "string" && raw.model ? raw.model : undefined,
            agent: asAgent(raw.agent),
            effort: typeof raw.effort === "string" && raw.effort ? raw.effort : undefined,
        };
    } catch {
        return undefined;
    }
}

/**
 * Merges a start's choices into the box's stored defaults. A key present in `update` replaces the
 * stored one (undefined clears it, as for a box-default pick); a key left out keeps what is stored,
 * so a Codex start, which picks no model or effort, leaves the Claude ones as they were.
 */
export function writeRememberedDefaults(boxId: number | string, update: RememberedDefaults): void {
    try {
        localStorage.setItem(rememberKey(boxId), JSON.stringify({ ...readRememberedDefaults(boxId), ...update }));
    } catch {
        // Storage unavailable: the choice applies to this start only.
    }
}
const REMEMBERED_BOX_KEY = "matron.newSessionBox";

export function writeRememberedBox(boxId: number): void {
    try {
        localStorage.setItem(REMEMBERED_BOX_KEY, String(boxId));
    } catch {
        // Storage unavailable: the choice applies to this start only.
    }
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Wire decoding for the New Chat options, loaded only when the sheet requests them. */

import type { RecentFolder, StartOption } from "./types";
import { type AgentKind, asAgent, isRecord, type SessionOptions } from "./new-session";

export function parseSessionOptions(result: unknown): SessionOptions {
    const body = isRecord(result) ? result : {};
    const agents = new Set<AgentKind>();
    if (Array.isArray(body.agent_options)) {
        for (const raw of body.agent_options) {
            const agent = asAgent(isRecord(raw) ? raw.value : raw);
            if (agent) agents.add(agent);
        }
    }
    return {
        folders: parseRecentFolders(body.folders),
        models: parseStartOptions(body.model_options),
        defaultModel: parseOfferDefault(body.default_model),
        agents: agents.size ? [...agents] : ["claude"],
        defaultAgent: asAgent(body.default_agent),
        defaultFolder: parseOfferDefault(body.default_folder),
        effortOptions: parseStartOptions(body.effort_options),
        defaultEffort: parseOfferDefault(body.default_effort),
    };
}

function parseRecentFolders(raw: unknown): RecentFolder[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((entry): RecentFolder[] => {
        if (!isRecord(entry)) return [];
        const { path, last_used: lastUsed } = entry;
        if (typeof path !== "string" || !path) return [];
        return [{ path, last_used: typeof lastUsed === "number" && Number.isFinite(lastUsed) ? lastUsed : null }];
    });
}

// Keep bridge order, with one row per value and a single Default choice.
function parseStartOptions(raw: unknown): StartOption[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set(["default"]);
    return raw.flatMap((entry): StartOption[] => {
        if (!isRecord(entry)) return [];
        const { value, label } = entry;
        if (typeof value !== "string" || value.length === 0 || seen.has(value)) return [];
        seen.add(value);
        return [{ value, label: typeof label === "string" && label.length > 0 ? label : value }];
    });
}

function parseOfferDefault(raw: unknown): string | undefined {
    return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

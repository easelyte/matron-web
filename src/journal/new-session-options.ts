/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Wire decoding for the New Chat options, loaded only when the sheet requests them. */

import type { NewSessionOffer, RecentFolder, StartOption } from "./types";
import { type AgentKind, asAgent, isRecord, type SessionOptions } from "./new-session";

export function parseSessionOptions(result: unknown): SessionOptions {
    const body = isRecord(result) ? result : {};
    const agents = Array.isArray(body.agent_options)
        ? body.agent_options.flatMap((raw): AgentKind[] => {
              const agent = asAgent(isRecord(raw) ? raw.value : raw);
              return agent ? [agent] : [];
          })
        : [];
    return {
        folders: parseRecentFolders(body.folders, false),
        models: parseStartOptions(body.model_options, false),
        defaultModel: parseOfferDefault(body.default_model) ?? undefined,
        agents: agents.length ? agents : ["claude"],
        defaultAgent: asAgent(body.default_agent),
        defaultFolder: parseOfferDefault(body.default_folder) ?? undefined,
        effortOptions: parseEffortOptions(body.effort_options, false),
        defaultEffort: parseOfferDefault(body.default_effort) ?? undefined,
    };
}

function parseRecentFolders(raw: unknown, strict = true): RecentFolder[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((entry): RecentFolder[] => {
        if (!isRecord(entry)) return [];
        const { path, last_used: lastUsed } = entry;
        if (typeof path !== "string" || !path) return [];
        if (typeof lastUsed === "number" && (strict || Number.isFinite(lastUsed))) {
            return [{ path, last_used: lastUsed }];
        }
        return !strict || lastUsed === null ? [{ path, last_used: null }] : [];
    });
}

// Keep bridge order. The Coordinator sheet also drops repeated option values.
function parseStartOptions(raw: unknown, dedupe = true): StartOption[] {
    if (!Array.isArray(raw)) return [];
    const seen = dedupe ? new Set<string>() : undefined;
    return raw.flatMap((entry): StartOption[] => {
        if (!isRecord(entry)) return [];
        const { value, label } = entry;
        if (typeof value !== "string" || value.length === 0 || seen?.has(value)) return [];
        seen?.add(value);
        return [{ value, label: typeof label === "string" && label.length > 0 ? label : value }];
    });
}

function parseEffortOptions(raw: unknown, dedupe?: boolean): StartOption[] {
    return parseStartOptions(raw, dedupe).filter((option) => option.value !== "default");
}

function parseOfferDefault(raw: unknown): string | null {
    return typeof raw === "string" && raw.length > 0 ? raw : null;
}

export function parseNewSessionOffer(value: unknown): NewSessionOffer {
    const result = isRecord(value) ? value : {};
    return {
        folders: parseRecentFolders(result.folders),
        agentOptions: parseStartOptions(result.agent_options),
        defaultAgent: parseOfferDefault(result.default_agent),
        // The bridge's model list mirrors its /model buttons, which lead with the `default`
        // alias; the sheet's own Default row already stands for that, so drop the duplicate.
        modelOptions: parseStartOptions(result.model_options).filter((option) => option.value !== "default"),
        defaultModel: parseOfferDefault(result.default_model),
        effortOptions: parseEffortOptions(result.effort_options),
        defaultEffort: parseOfferDefault(result.default_effort),
    };
}

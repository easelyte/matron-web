/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Wire decoding for the New Chat options, loaded only when the sheet requests them. */

import type { NewSessionOffer, RecentFolder, StartOption } from "./types";
import type { AgentKind, ModelOption, SessionOptions } from "./new-session";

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

function parseRecentFolders(raw: unknown): RecentFolder[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((entry): RecentFolder[] => {
        if (!isRecord(entry)) return [];
        if (
            typeof entry.path !== "string" ||
            entry.path.length === 0 ||
            (entry.last_used !== null && (typeof entry.last_used !== "number" || !Number.isFinite(entry.last_used)))
        ) {
            return [];
        }
        return [{ path: entry.path, last_used: entry.last_used }];
    });
}

// Bridge order is kept. A repeated value is dropped: the value is the option's identity.
function parseStartOptions(raw: unknown): StartOption[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    return raw.flatMap((entry): StartOption[] => {
        if (!isRecord(entry)) return [];
        const { value, label } = entry;
        if (typeof value !== "string" || value.length === 0 || seen.has(value)) return [];
        seen.add(value);
        return [{ value, label: typeof label === "string" && label.length > 0 ? label : value }];
    });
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
        effortOptions: parseStartOptions(result.effort_options).filter((option) => option.value !== "default"),
        defaultEffort: parseOfferDefault(result.default_effort),
    };
}

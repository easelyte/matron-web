/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* Wire decoding for the New Chat options, loaded only when the sheet requests them. */

import type { RecentFolder } from "./types";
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

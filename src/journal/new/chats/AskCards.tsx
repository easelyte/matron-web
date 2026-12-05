/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { promptCardHeader, type AgentSpawnDecision } from "../../agent-spawn-card";

export const consentDecisions: AgentSpawnDecision[] = ["approve", "deny"];
export const spawnDenyLabel = "Decline";

export function askCardClass(settled: boolean, spawn = false): string {
    return (spawn ? "" : " mj_AskCard") + (settled ? " mj_AskCard_settled" : "");
}

export function spawnHeader(ts: number, name: string, convoTitle: string, needsYou: boolean): React.ReactElement {
    return promptCardHeader(
        ts,
        `${name || convoTitle || "Agent"} wants to start a session`,
        needsYou && <span className="mj_CardNeedsYou">Needs you</span>,
    );
}

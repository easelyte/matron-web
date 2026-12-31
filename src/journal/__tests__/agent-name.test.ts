/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { agentKindName, midSentence } from "../agent-name";
import { usagePanelMeters } from "../new/chats/ChatScreen";

it.each([
    ["claude", "Claude", "Claude"],
    ["codex", "Codex", "Codex"],
    [null, "Your agent", "your agent"],
    ["other", "Your agent", "your agent"],
])("names agent kind %s", (kind, byline, sentence) => {
    expect(agentKindName(kind)).toBe(byline);
    expect(midSentence(agentKindName(kind))).toBe(sentence);
});

it.each([
    ["claude", "Claude"],
    ["codex", "Codex"],
    [null, "Your agent"],
])("names the session usage line of agent kind %s", (agentKind, agent) => {
    const { limits } = usagePanelMeters({
        agentKind,
        meters: [{ id: "session", label: "Session", percent: 1 }],
        now: 0,
    });
    expect(limits.map((line) => line.agent)).toEqual([agent]);
});

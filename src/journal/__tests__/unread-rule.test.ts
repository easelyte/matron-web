/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { counted } from "../unread-rule";

it.each([
    ["agent reply", "agent:dev", "text", { body: "Done" }, true],
    ["person reply", "person:alice", "text", {}, true],
    ["person in a room", "person:alice", "text", { via: "user" }, true],
    ["person's agent in a room", "person:alice", "text", { via: "agent" }, false],
    ["person's agent in a people chat", "person:alice", "text", { via: "agent", sent_at: 5 }, true],
    ["file from a person's agent", "person:alice", "file", { via: "agent" }, true],
    ["integration message", "integration:build", "text", { quiet: true }, true],
    ["user message", "user:alice", "text", {}, false],
    ["silent prompt", "agent:dev", "prompt", { silent: true }, false],
    ["non-boolean silent flag", "agent:dev", "text", { silent: 1 }, true],
    ["status frame", "journal", "session_status", {}, false],
    ["tracker item", "journal", "item", {}, false],
    ["tool output", "agent:dev", "tool_output", {}, false],
    ["diff", "agent:dev", "diff", {}, false],
    ["prompt", "agent:dev", "prompt", {}, true],
    ["permission request", "agent:dev", "permission_request", {}, true],
    ["file", "agent:dev", "file", {}, true],
    ["image", "agent:dev", "image", {}, true],
    ["failed spawn", "journal", "spawn_outcome", { outcome: "failed" }, true],
    ["silent failed spawn", "journal", "spawn_outcome", { outcome: "failed", silent: true }, false],
    ["started spawn", "journal", "spawn_outcome", { outcome: "started" }, false],
    ["declined spawn", "journal", "spawn_outcome", { outcome: "declined" }, false],
    ["expired spawn", "journal", "spawn_outcome", { outcome: "expired" }, false],
    ["missing spawn outcome", "journal", "spawn_outcome", null, false],
    ["notice text", "agent:dev", "text", { notice: {} }, false],
    ["step text", "agent:dev", "text", { step: {} }, false],
    ["tracker fallback", "agent:dev", "text", { fallback_for: "item" }, false],
    ["room line by sender role", "agent:dev", "text", { from: "agent" }, false],
    ["room line by session", "agent:dev", "text", { from_session: {} }, false],
    ["array markers", "agent:dev", "text", { notice: [], step: [], from_session: [] }, true],
    ["null markers", "agent:dev", "text", { notice: null, step: null, from_session: null }, true],
    ["scalar markers", "agent:dev", "text", { notice: "x", step: true, from_session: 1 }, true],
    ["empty fallback", "agent:dev", "text", { fallback_for: "" }, true],
    ["non-string fallback", "agent:dev", "text", { fallback_for: true }, true],
    ["markers on an attachment", "agent:dev", "file", { notice: {}, from: "agent" }, true],
    ["missing payload", "agent:dev", "text", undefined, true],
    ["null payload", "agent:dev", "prompt", null, true],
    ["string payload", "agent:dev", "text", "{", true],
    ["array payload", "agent:dev", "text", [{ notice: {} }], true],
])("classifies %s", (_label, sender, type, payload, expected) => {
    expect(counted({ sender, type, payload })).toBe(expected);
});

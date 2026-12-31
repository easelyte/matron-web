/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../src/journal/client";
import type { Box, Service } from "../../src/journal/new/integrations/model";

export function mockIntegrations(client: MatronJournalClient, mode: string) {
    const checked_at = Date.now() - 5 * 60_000;
    const service = (id: string, name: string, overrides: Partial<Service> = {}): Service => ({
        id,
        name,
        agent: "claude",
        connected: true,
        checked_at,
        when: "every_chat",
        access: "read",
        blocked: null,
        ...overrides,
    });
    const boxes: Box[] = [
        {
            device_id: 1,
            name: "laptop",
            reported_at: checked_at,
            services: [
                service("gmail", "Gmail"),
                service("gmail", "Gmail", { agent: "codex", when: "off", connected: false, access: null }),
                service("google_calendar", "Google Calendar"),
                service("google_drive", "Google Drive"),
                service("google_contacts", "Google Contacts"),
                service("claude_docs", "Claude Docs", { when: "off", access: null }),
            ],
            tools: [
                {
                    id: "browser",
                    name: "Browser",
                    description: "",
                    when: "per_chat",
                    needs_key: false,
                },
                {
                    id: "workspace",
                    name: "Design library",
                    description: "Find shared design assets",
                    when: "off",
                    needs_key: true,
                },
            ],
        },
        {
            device_id: 2,
            name: "desk",
            reported_at: checked_at,
            services: [
                service("gmail", "Gmail", { when: "per_chat", access: "write" }),
                service("gmail", "Gmail", { agent: "codex", when: "unknown", connected: null }),
                service("google_calendar", "Google Calendar"),
                service("google_drive", "Google Drive"),
            ],
            tools: [],
        },
    ];
    if (mode === "search") {
        for (const name of ["Book notes", "Dictionary", "Map library", "Reading list"]) {
            boxes[0].services.push(service(name.toLowerCase(), name));
        }
    }
    let attempts = 0;
    client.readIntegrations = async () => {
        if (mode === "error" && attempts++ === 0) throw new Error("Fixture load failure");
        return { boxes: mode === "empty" ? [] : mode === "one-box" ? boxes.slice(0, 1) : boxes };
    };
}

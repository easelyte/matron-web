/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Made-up data for the design harness's Memories (?memories=demo) and Search (?search=demo)
 * screens and the New Chat sheet: the design repo has no fixtures for them yet. Every name here
 * is invented.
 */

import type { GlobalSearchResponse, Memory } from "../../src/journal/types";

const HOUR = 3_600_000;

function memory(
    name: string,
    type: Memory["type"],
    description: string,
    body: string,
    scope: string,
    ago: number,
    now: number,
): Memory {
    return {
        id: `mem_${name}`,
        name,
        type,
        description,
        body,
        scope,
        origin_convo_id: null,
        origin_device_id: null,
        created_by: "agent",
        updated_by: "agent",
        created_at: now - ago - 48 * HOUR,
        updated_at: now - ago,
    };
}

export function memoriesDemo(now: number): Memory[] {
    return [
        memory(
            "prefer-short-replies",
            "user",
            "Alice prefers short replies with the answer first",
            "Lead with the answer, then the reasons.\n\n- one line when it fits\n- no preamble",
            "global",
            2 * HOUR,
            now,
        ),
        memory(
            "release-checklist-before-tagging-a-new-version-of-the-web-client",
            "reference",
            "Run the full test suite, the lint and the perf budget before tagging a release of the web client",
            "1. `pnpm test`\n2. `pnpm lint`\n3. `pnpm perf`",
            "repo:web-client,box:box-a",
            5 * HOUR,
            now,
        ),
        memory("no-force-push", "feedback", "Never force-push a shared branch", "", "coordinator", 26 * HOUR, now),
        memory(
            "box-b-backups",
            "project",
            "Backups on box-b run nightly at two and keep fourteen days",
            "Check the log under `$HOME/backups` when one fails.",
            "box:box-b",
            80 * HOUR,
            now,
        ),
    ];
}

/** What Search answers for any query: an item, a mission, a memory and a chat. */
export function searchDemo(now: number): GlobalSearchResponse {
    return {
        results: [
            {
                kind: "item",
                id: "it_1",
                num: 2171,
                name: null,
                title: "Start a session on box-a to run the battery trace in a real hidden tab",
                state: "open",
                mission_num: null,
                why: "title",
                field: "title",
                snippet: "run the battery trace in a real hidden tab",
            },
            {
                kind: "mission",
                id: "ms_1",
                num: 2188,
                name: null,
                title: "Battery and wakeups",
                state: "open",
                mission_num: null,
                why: "title",
                field: "title",
                snippet: null,
            },
            {
                kind: "memory",
                id: "mem_1",
                num: null,
                name: "battery-trace-steps",
                title: "battery-trace-steps",
                state: null,
                mission_num: null,
                why: "body",
                field: "body",
                snippet: "Open the trace in a hidden tab and leave it for ten minutes before reading the wakeups",
            },
        ],
        chats: [
            {
                convo_id: "c1",
                title: "Battery trace on box-a",
                count: 4,
                exact: true,
                live: false,
                top: {
                    seq: 9,
                    ts: now - 3_600_000,
                    sender: "agent:ash",
                    excerpt: "The battery trace shows 12 wakeups a minute",
                },
            },
        ],
    };
}

/**
 * Bytes for the fixture files the viewer opens, by name: notes with a wide table and a long code
 * line for a .md, and a picture far wider than a phone for a "wide" .svg. Null for any other file
 * (the harness's stand-in chart).
 */
export function demoFile(blobRef: string): Blob | null {
    if (blobRef.endsWith(".md")) {
        const head = ["run", "box", "started", "wakeups/min", "timers", "fetches", "animations", "p50 ms", "p95 ms"];
        const rows = Array.from({ length: 6 }, (_, i) => [
            i + 1,
            i % 2 ? "box-a" : "box-b",
            `2026-06-0${i + 1} 02:00`,
            12 - i,
            7,
            3,
            1,
            40 + i,
            120 + 3 * i,
        ]);
        const table = [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");
        const code =
            "export function visibleRows(rows: Row[], filter: Filter): Row[] {\n" +
            '    return rows.filter((row) => (filter.box === null || row.box === filter.box) && (filter.tab === "all" || row.tab === filter.tab));\n' +
            "}";
        const text = `# Wakeup runs\n\nEach nightly run, by box.\n\n${table}\n\n## The filter\n\n\`\`\`ts\n${code}\n\`\`\`\n`;
        return new Blob([text], { type: "text/markdown" });
    }
    if (blobRef.includes("wide") && blobRef.endsWith(".svg")) {
        return new Blob(
            [
                '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="300" viewBox="0 0 1600 300">' +
                    '<rect width="1600" height="300" fill="#ffffff"/>' +
                    '<path d="M20 280L400 200L800 220L1200 80L1580 40" fill="none" stroke="#0a606d" stroke-width="4"/>' +
                    "</svg>",
            ],
            { type: "image/svg+xml" },
        );
    }
    return null;
}

/** A box's `recent_folders` answer for the New Chat sheet: made-up folders, both agents, models
 *  and efforts (the wire shape parseSessionOptions reads). */
export function newSessionDemo(now: number): unknown {
    return {
        folders: [
            { path: "/srv/app/web", last_used: now - 150 * 60_000 },
            { path: "/srv/app/api", last_used: now - 3 * 24 * 60 * 60_000 },
            { path: "/srv/app", last_used: null },
        ],
        agent_options: [{ value: "claude" }, { value: "codex" }],
        default_agent: "claude",
        model_options: [
            { value: "opus", label: "Opus" },
            { value: "sonnet", label: "Sonnet" },
            { value: "haiku", label: "Haiku" },
        ],
        default_model: "opus",
        effort_options: [
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
            { value: "max", label: "Max" },
        ],
        default_effort: "high",
    };
}

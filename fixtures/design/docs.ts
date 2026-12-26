/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { DocsSource, DocSummary, DocVersion } from "../../src/journal/new/docs/source";
import { NO_DOCS, noneDocsSource } from "../../src/journal/new/docs/source";
import type { JournalEvent } from "../../src/journal/types";

const start = `*Family trip · 9–16 August*

One week by the sea. Keep the things we’ll use on the drive within reach.

## In the car

Pack the car the night before. `;
const packing = `${start}Put the beach bag in the boot.

## For the beach

- Swimsuits, towels and sun cream
- Sun hats and a spare set of clothes
- Water bottles and snacks

## Before we leave

Check the windows, take out the rubbish and leave a key with the neighbour.`;

export function homeDocs(
    conversationId: string,
    now: number,
    failed = false,
): { source: DocsSource; cardDocId: string } {
    const make = (
        docId: string,
        number: number,
        title: string,
        body: string,

        minutesAgo: number,
    ): DocVersion => ({
        id: docId,
        version: number,
        title,
        markdown: body,
        home: { kind: "chat", id: conversationId },
        updated_by: "agent",
        updated_at: now - minutesAgo * 60000,
        bytes: new TextEncoder().encode(body).length,
    });

    const latest = [
        make("packing", 2, "Packing plan", packing, 1),
        make(
            "budget",
            1,
            "Budget",
            `*Trip costs for four people*

Cottage: 1,180. Fuel: 220. Food: 600. Outings: up to 500.

## Total

Set aside 2,500 for the week.`,

            18,
        ),
        make(
            "trains",
            1,
            "Grandma’s trains",
            `*Tuesday 11 August*

Leave Rennes at 10:12. Arrive in Saint-Malo at 11:05.

## Pick-up

Meet by the taxi rank. The cottage is 25 minutes away by car.`,

            42,
        ),
    ];
    const summaries = latest.map(({ markdown, ...doc }) => doc);
    let list: readonly DocSummary[] = summaries;
    let notify: (() => void) | undefined;
    return {
        source: {
            ...noneDocsSource,
            listDocs: (id) => (id === conversationId ? list : NO_DOCS),
            getVersion: async (id, docId, number, signal) =>
                !failed && !signal?.aborted && id === conversationId && list.some((doc) => doc.id === docId)
                    ? latest.find((version) => version.id === docId && version.version === number)
                    : undefined,
            subscribe: (_, change) => {
                notify = change;
                return () => {
                    notify = undefined;
                };
            },
            remove: async (doc) => {
                list = list.filter((item) => item.id !== doc.id);
                notify?.();
            },
        },
        cardDocId: latest[0].id,
    };
}

export function homeDocsChat(conversationId: string, now: number): JournalEvent[] {
    return [
        [
            "user:alice",
            "Can you make us a packing plan for a week by the sea? Keep it simple enough to use while we load the car.",
        ],
        ["agent:Claude", "I’ll put the things you need on the road first, then make a short list for the cottage."],
    ].map(([sender, body], index) => ({
        seq: index + 1,
        convo_id: conversationId,
        type: "text",
        sender,
        ts: now - (5 - index) * 60_000,
        payload: { body },
    }));
}

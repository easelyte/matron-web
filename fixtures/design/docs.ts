/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { DocActor, DocsSource, DocSummary, DocVersion } from "../../src/journal/new/docs/source";
import { NO_DOCS } from "../../src/journal/new/docs/source";
import type { JournalEvent } from "../../src/journal/types";

const claude: DocActor = { kind: "agent", name: "Claude" };
const you: DocActor = { kind: "owner", name: "You" };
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

export function homeDocs(conversationId: string, now: number): { source: DocsSource; cardDocId: string } {
    const make = (
        docId: string,
        number: number,
        title: string,
        body: string,
        actor: DocActor,
        minutesAgo: number,
    ): DocVersion => ({
        docId,
        number,
        title,
        body,
        actor,
        format: "markdown-v1",
        createdAt: now - minutesAgo * 60_000,
        byteSize: new TextEncoder().encode(body).length,
    });
    const first = make("packing", 1, "Packing plan", `${start}Put the beach bag in the boot.`, claude, 5);
    const latest = [
        make("packing", 2, "Packing plan", packing, claude, 1),
        make(
            "budget",
            1,
            "Budget",
            `*Trip costs for four people*

Cottage: 1,180. Fuel: 220. Food: 600. Outings: up to 500.

## Total

Set aside 2,500 for the week.`,
            you,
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
            claude,
            42,
        ),
    ];
    const versions = [first, ...latest];
    const summaries: readonly DocSummary[] = latest.map((doc) => ({
        id: doc.docId,
        ownerId: 2,
        home: { kind: "chat", conversationId },
        originConversationId: conversationId,
        originDeviceId: 11,
        private: false,
        currentVersion: doc.number,
        currentVersionAt: doc.createdAt,
        changeStamp: doc.number,
        createdAt: doc.docId === first.docId ? first.createdAt : doc.createdAt,
        updatedAt: doc.createdAt,
        title: doc.title,
        actor: doc.actor,
    }));
    for (const doc of summaries) {
        Object.freeze(doc.home);
        Object.freeze(doc.actor);
        Object.freeze(doc);
    }
    Object.freeze(summaries);
    for (const version of versions) Object.freeze(version);
    return {
        source: {
            listDocs: (id) => (id === conversationId ? summaries : NO_DOCS),
            getVersion: async (id, docId, number, signal) =>
                !signal?.aborted && id === conversationId
                    ? versions.find((version) => version.docId === docId && version.number === number)
                    : undefined,
            subscribe: () => () => {},
        },
        cardDocId: first.docId,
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

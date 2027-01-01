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
export const packing = `${start}Put the beach bag in the boot.

## For the beach

- Swimsuits, towels and sun cream
- Sun hats and a spare set of clothes
- Water bottles and snacks

## Before we leave

Check the windows, take out the rubbish and leave a key with the neighbour.`;

export const proposalTitle = "Spring launch proposal";
export const proposalId = "spring-launch";
export const proposal = `*Prepared for Bloom Bakery*

Let’s give your spring menu a warm welcome. Pick a package and we’ll plan the launch around your bake schedule.

## Packages

| Package | Includes | Price |
| --- | --- | ---: |
| Starter | Menu photos | $600 |
| Launch | Photos + social posts | $1,200 |
| Full Bloom | Launch + email | $1,800 |

## Next steps

Choose a package and send us your launch date. We’ll confirm the shoot and send a draft schedule.`;

/** The page the document editor is shown with (`edit-page`). */
export const launchPlan = `# Launch plan

We open the summer menu on Monday 22 June. This page has what is decided and what is left.

## Before we open

- [x] Agree the menu with the kitchen
- [x] Book the photographer
- [ ] Send the invitations

## Who does what

| What | Who | By |
| --- | --- | --- |
| Photos | Priya | Friday 12 June |
| Invitations | Sam | Monday 15 June |
| Posters | Priya | Thursday 18 June |

## On the day

Doors open at 8. Sam welcomes people, Priya looks after the photo wall.

> Keep it small: one menu, one photo wall.`;

export function proposalMarkdown(version: number) {
    const nextSteps = proposal.indexOf("## Next steps");
    let body = proposal.slice(0, nextSteps) + "Delivery starts on 2 March.";
    if (version >= 4) {
        body = body.replace("$1,800", "$1,450") + "\n\n" + proposal.slice(nextSteps);
    }
    if (version >= 5) {
        body = body
            .replace("2 March", "9 March")
            .replace("Photos + social posts", "Photos, social posts + window posters");
    }
    return body;
}

export function proposalEditMarkdown(version: number) {
    const passage =
        version === 7
            ? "We’ll photograph the menu before opening and use the photos for social posts and a launch email."
            : version === 6
              ? "We’ll photograph the seasonal menu before the shop opens, then use those images to put together a week of social posts and a welcome email for regular customers."
              : "We’ll photograph the seasonal menu before the shop opens.";
    return proposal.replace(/## Packages[\s\S]*?(?=## Next steps)/, passage + "\n\n");
}

const route = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" font-family="sans-serif" font-size="13">
  <title>Grandma’s route: Rennes to Saint-Malo by train, then by car to the cottage</title>
  <path d="M0 0h320v44c-40 20-76-6-116 10S124 34 80 50 26 42 0 54z" fill="#cfe8f3"/>
  <path d="M282 168C262 136 230 146 210 118S186 76 160 76" fill="none" stroke="#0a6170" stroke-width="4"/>
  <path d="M160 76C128 76 104 104 52 100" fill="none" stroke="#b4541a" stroke-width="4" stroke-dasharray="8 6"/>
  <g fill="#fff" stroke="#1b1815" stroke-width="2"><circle cx="282" cy="168" r="6"/><circle cx="160" cy="76" r="6"/><circle cx="52" cy="100" r="6"/></g>
  <g fill="#1b1815"><text x="266" y="184" text-anchor="end">Rennes 10:12</text><text x="172" y="72">Saint-Malo 11:05</text><text x="52" y="124" text-anchor="middle">Cottage</text></g>
  <text x="236" y="124" fill="#0a6170">Train</text><text x="92" y="118" fill="#b4541a">Car, 25 min</text>
</svg>`;

export function homeDocs(
    conversationId: string,
    now: number,
    failed = false,
    google = false,
    initialProposalVersion?: number,
    sampleMarkdown?: (version: number) => string,
    sampleTitle = proposalTitle,
) {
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

    const makeProposal = (
        version: number,
        markdown = sampleMarkdown?.(version) ?? (initialProposalVersion ? proposalMarkdown(version) : proposal),
    ) => make(proposalId, version, sampleTitle, markdown, sampleMarkdown && version === 6 ? 6 : 1);
    const latest = google
        ? [makeProposal(initialProposalVersion ?? 2)]
        : [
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

\`\`\`svg
${route}
\`\`\`

## Pick-up

Meet by the taxi rank. The cottage is 25 minutes away by car.`,

                  42,
              ),
          ];
    const summaries = latest.map(({ markdown, ...doc }) => doc);
    let list: readonly DocSummary[] = summaries;
    let notify: (() => void) | undefined;
    const source: DocsSource = {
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
    };
    return {
        source,
        cardDocId: latest[0].id,
        proposalVersion: () => latest[0],
        setProposalVersion: (version: number, text?: string) => {
            const next = makeProposal(version, text);
            latest[0] = next;
            const { markdown, ...summary } = next;
            list = [summary];
            notify?.();
        },
    };
}

export function homeDocsChat(conversationId: string, now: number, google = false): JournalEvent[] {
    if (google) {
        return [
            [
                "user:alex",
                "Put together a short spring launch proposal for Bloom Bakery. Give Maya three packages to choose from.",
            ],
            ["agent:Claude", "I’ve drafted the proposal with prices for all three packages and next steps for Maya."],
        ].map(([sender, body], index) => ({
            seq: index + 1,
            convo_id: conversationId,
            type: "text",
            sender,
            ts: now - (5 - index) * 60_000,
            payload: { body },
        }));
    }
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

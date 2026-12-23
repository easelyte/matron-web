/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { homeDocs } from "../../../fixtures/design/docs";
import { noneDocsSource, serverSupportsDocs } from "../../../src/journal/new/docs/source";

describe("Docs sources", () => {
    it("keeps all Docs entrances hidden with today's journal", async () => {
        const listener = jest.fn();
        const stop = noneDocsSource.subscribe("chat", listener);
        const documents = noneDocsSource.listDocs("chat");
        expect(documents).toEqual([]);
        expect(noneDocsSource.listDocs("chat")).toBe(documents);
        expect(await noneDocsSource.getVersion("chat", "doc", 1)).toBeUndefined();
        expect(serverSupportsDocs()).toBe(false);
        expect(serverSupportsDocs({ capabilities: ["session_outcome"] })).toBe(false);
        expect(serverSupportsDocs({ capabilities: ["docs"] })).toBe(true);
        stop();
        expect(listener).not.toHaveBeenCalled();
    });

    it("scopes the fixture to one conversation and returns immutable version snapshots", async () => {
        const { source } = homeDocs("trip", Date.parse("2026-08-03T10:42:00Z"));
        const docs = source.listDocs("trip");
        expect(docs.map((doc) => doc.title)).toEqual(["Packing plan", "Budget", "Grandma’s trains"]);
        expect(source.listDocs("trip")).toBe(docs);
        expect(Object.isFrozen(docs)).toBe(true);
        expect(Object.isFrozen(docs[0].home)).toBe(true);
        expect(source.listDocs("other")).toEqual([]);
        expect(await source.getVersion("other", "packing", 2)).toBeUndefined();
        expect(await source.getVersion("trip", "packing", 3)).toBeUndefined();
        const head = await source.getVersion("trip", "packing", 2);
        expect(head).toMatchObject({ number: 2, format: "markdown-v1", title: "Packing plan" });
        expect(Object.isFrozen(head)).toBe(true);
        expect(head?.body).toContain("## Before we leave");
        expect((await source.getVersion("trip", "packing", 1))?.body).not.toContain("## Before we leave");
    });
});

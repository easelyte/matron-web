/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { DocHome } from "../../types";

export interface DocSummary {
    id: string;
    title: string;
    home: DocHome;
    version: number;
    updated_at: number;
    updated_by: "agent" | "user" | "recipient" | "recipient_agent";
    bytes: number;
    /** Who changed it last, where the documents of a list are not all one agent's. */
    by?: string;
}
export interface DocVersion extends DocSummary {
    markdown: string;
}

/** `stale` where it has changed since the reader looked at it, `stop` while somebody has it in Google Docs. */
export type Removed = "stale" | "stop" | void;

export interface DocsSource {
    listDocs(conversationId: string): readonly DocSummary[];
    getVersion(
        conversationId: string,
        docId: string,
        version: number,
        signal?: AbortSignal,
    ): Promise<DocVersion | undefined>;
    subscribe(conversationId: string, onChange: () => void): () => void;
    remove(doc: DocSummary): Promise<Removed>;
    retry(): void;
    status?: "loading" | "failed";
}

export const NO_DOCS: readonly DocSummary[] = [];
export const noneDocsSource: DocsSource = {
    listDocs: () => NO_DOCS,
    getVersion: async () => undefined,
    subscribe: () => () => {},
    remove: async () => {},
    retry: () => {},
};

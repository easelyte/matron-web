/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { SnapshotResponse } from "../../types";

export type DocHome = { kind: "chat"; conversationId: string } | { kind: "mission"; missionId: string; title: string };

export interface DocActor {
    kind: "owner" | "agent";
    name: string;
}

export interface DocSummary {
    id: string;
    ownerId: number;
    home: DocHome;
    originConversationId: string;
    originDeviceId: number;
    private: boolean;
    currentVersion: number;
    currentVersionAt: number;
    changeStamp: number;
    createdAt: number;
    updatedAt: number;
    title: string;
    actor: DocActor;
}

export interface DocVersion {
    docId: string;
    number: number;
    title: string;
    format: "markdown-v1";
    body: string;
    actor: DocActor;
    createdAt: number;
    byteSize: number;
    sourceThreadId?: string;
    restoredFrom?: number;
}

/** One signed-in account. Lists contain only Docs this conversation is allowed to see.
 *  Snapshots are stable between change notifications. Version reads are scoped as well.
 */
export interface DocsSource {
    listDocs(conversationId: string): readonly DocSummary[];
    getVersion(conversationId: string, docId: string, number: number): Promise<DocVersion | undefined>;
    subscribe(conversationId: string, onChange: () => void): () => void;
}

export const NO_DOCS: readonly DocSummary[] = [];
const unsubscribe = () => {};

export const noneDocsSource: DocsSource = {
    listDocs: () => NO_DOCS,
    getVersion: async () => undefined,
    subscribe: () => unsubscribe,
};

export function serverSupportsDocs(snapshot?: Pick<SnapshotResponse, "capabilities">): boolean {
    return snapshot?.capabilities?.includes("docs") === true;
}

export function showDocs(documents: readonly DocSummary[], serverHasDocs: boolean): boolean {
    return documents.length > 0 || serverHasDocs;
}

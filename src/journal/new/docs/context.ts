/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { SnapshotResponse } from "../../types";
import { NO_DOCS, noneDocsSource, serverSupportsDocs, showDocs, type DocSummary, type DocsSource } from "./source";

/** The harness supplies a source here. A future journal adapter owns the account-local store. */
export const DocsSourceContext = /* #__PURE__ */ createContext<{
    source: DocsSource;
    serverSnapshot?: Pick<SnapshotResponse, "capabilities">;
    cardDocId?: string;
}>({ source: noneDocsSource });

export interface ChatDocs {
    conversationId: string;
    source: DocsSource;
    documents: readonly DocSummary[];
    card?: DocSummary;
    selected?: DocSummary;
    reading: boolean;
    open(docId: string, opener: HTMLElement | null): void;
    close(restoreFocus?: boolean): void;
    setReading(reading: boolean): void;
}

export const ChatDocsContext = /* #__PURE__ */ createContext<ChatDocs | undefined>(undefined);

export function useChatDocs(
    conversationId: string | undefined,
    account: object | undefined,
    closeNeighbours: () => void,
    neighboursOpen: boolean,
): ChatDocs | undefined {
    const { source, serverSnapshot, cardDocId } = useContext(DocsSourceContext);
    const subscribe = useCallback(
        (onChange: () => void) => (conversationId ? source.subscribe(conversationId, onChange) : () => {}),
        [source, conversationId],
    );
    const documents = useSyncExternalStore(subscribe, () =>
        conversationId ? source.listDocs(conversationId) : NO_DOCS,
    );
    const [selection, select] = useState<{
        docId: string;
        conversationId: string;
        account: object | undefined;
        source: DocsSource;
    }>();
    const [reading, setReading] = useState(false);
    const opener = useRef<HTMLElement | null>(null);
    const close = useCallback((restoreFocus = false) => {
        select(undefined);
        if (restoreFocus) {
            const target = opener.current;
            requestAnimationFrame(() => {
                if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true });
                else document.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger")?.focus({ preventScroll: true });
            });
        }
        opener.current = null;
    }, []);
    const selected =
        selection?.conversationId === conversationId &&
        selection?.account === account &&
        selection?.source === source &&
        !neighboursOpen
            ? documents.find((doc) => doc.id === selection?.docId)
            : undefined;
    useEffect(() => {
        if (selection && !selected) close();
    }, [selection, selected, close]);

    if (!conversationId || !showDocs(documents, serverSupportsDocs(serverSnapshot))) return undefined;
    return {
        conversationId,
        source,
        documents,
        card: documents.find((doc) => doc.id === cardDocId && doc.originConversationId === conversationId),
        selected,
        reading,
        open(docId, trigger) {
            if (!documents.some((doc) => doc.id === docId)) return;
            closeNeighbours();
            if (trigger) opener.current = trigger;
            select({ docId, conversationId, account, source });
            setReading(true);
        },
        close,
        setReading,
    };
}

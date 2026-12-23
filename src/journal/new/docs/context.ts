/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type RefObject,
} from "react";

import { useBelowSidePanelWidth } from "../side-panel/use-side-panel";
import type { Session, SnapshotResponse } from "../../types";
import { NO_DOCS, noneDocsSource, serverSupportsDocs, type DocSummary, type DocsSource } from "./source";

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
    narrow: boolean;
    open(docId: string, opener: HTMLElement | null): void;
    close(restoreFocus?: boolean): void;
    setReading(reading: boolean): void;
}

export const ChatDocsContext = /* #__PURE__ */ createContext<ChatDocs | undefined>(undefined);

export function useChatDocs(
    conversationId: string | undefined,
    account: Session | undefined,
    closeNeighbours: () => void,
    neighboursOpen: boolean,
    host: RefObject<HTMLElement | null>,
): ChatDocs | undefined {
    const { source, serverSnapshot, cardDocId } = useContext(DocsSourceContext);
    const enabled = serverSupportsDocs(serverSnapshot);
    const narrow = useBelowSidePanelWidth();
    const activeChat = enabled && account ? conversationId : undefined;
    const subscribe = useCallback(
        (onChange: () => void) => (activeChat ? source.subscribe(activeChat, onChange) : () => {}),
        [source, activeChat, account],
    );
    const documents = useSyncExternalStore(subscribe, () => (activeChat ? source.listDocs(activeChat) : NO_DOCS));
    const [selection, select] = useState<{
        docId: string;
        conversationId: string;
        account: Session | undefined;
        source: DocsSource;
    }>();
    const [reading, setReading] = useState(false);
    const opener = useRef<HTMLElement | null>(null);
    const restoreFrame = useRef<number | undefined>(undefined);
    const cancelRestore = useCallback(() => {
        if (restoreFrame.current !== undefined) cancelAnimationFrame(restoreFrame.current);
        restoreFrame.current = undefined;
    }, []);
    useLayoutEffect(() => cancelRestore, [activeChat, account, source, cancelRestore]);
    const close = useCallback(
        (restoreFocus = false) => {
            select(undefined);
            cancelRestore();
            if (restoreFocus) {
                const target = opener.current;
                const focused = document.activeElement;
                restoreFrame.current = requestAnimationFrame(() => {
                    restoreFrame.current = undefined;
                    if (document.activeElement !== document.body && document.activeElement !== focused) return;
                    const fallback = host.current?.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger");
                    for (const control of [target, fallback]) {
                        if (!control?.isConnected || control.closest("[hidden], [inert]")) continue;
                        control.focus({ preventScroll: true });
                        if (document.activeElement === control) break;
                    }
                });
            }
            opener.current = null;
        },
        [cancelRestore, host],
    );
    const selected =
        selection?.conversationId === activeChat &&
        selection?.account === account &&
        selection?.source === source &&
        !neighboursOpen
            ? documents.find((doc) => doc.id === selection?.docId)
            : undefined;
    useEffect(() => {
        if (selection && !selected) close();
    }, [selection, selected, close]);

    const showing = selected !== undefined;
    useEffect(() => {
        if (!showing) return;
        const onPopState = () => close();
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, [showing, close]);

    if (!activeChat) return undefined;
    return {
        conversationId: activeChat,
        source,
        documents,
        card: documents.find((doc) => doc.id === cardDocId && doc.originConversationId === conversationId),
        selected,
        reading,
        narrow,
        open(docId, trigger) {
            if (!documents.some((doc) => doc.id === docId)) return;
            cancelRestore();
            closeNeighbours();
            if (trigger) opener.current = trigger;
            select({ docId, conversationId: activeChat, account, source });
            setReading(true);
        },
        close,
        setReading,
    };
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type RefObject,
} from "react";

import { MoreNavigationContext } from "../shell/routes";
import { useBelowSidePanelWidth } from "../side-panel/use-side-panel";
import type { JournalEvent, Session } from "../../types";
import type { MatronJournalClient } from "../../client";
import { useFeedback } from "../../feedback";
import { JournalApi } from "../../api";
import { DocsSourceContext, type ChatDocs } from "./context";
import * as ui from "./entrances";
import Panel from "./panel";
import { JournalDocs } from "./journal";
import type { DocsSource } from "./source";

interface Props {
    client: MatronJournalClient;
    conversationId: string;
    account: Session;
    streamAgentName: (events: readonly JournalEvent[]) => string;
    closeNeighbours: () => void;
    neighboursOpen: boolean;
    host: RefObject<HTMLElement | null>;
    publish: (value: ChatDocs | undefined) => void;
}

export default function DocsController({
    client,
    conversationId,
    account,
    streamAgentName,
    closeNeighbours,
    neighboursOpen,
    host,
    publish,
}: Props) {
    const state = client.getSnapshot();
    const kind = client.selectedConversation()?.agent_kind;
    const agent =
        kind === "claude"
            ? "Claude"
            : kind === "codex"
              ? "Codex"
              : streamAgentName(state.events).replace(/^agent$/i, "Agent");
    const mission =
        state.conversationMissions?.convoId === conversationId
            ? state.conversationMissions.links.find((link) => link.current)?.id
            : undefined;
    const fixture = useContext(DocsSourceContext);
    const shareEnabled = useSyncExternalStore(client.subscribe, () => client.getSnapshot().docsShareEnabled === true);
    const editEnabled = useSyncExternalStore(client.subscribe, () => client.getSnapshot().docsEditEnabled === true);
    const googleEnabled = useSyncExternalStore(client.subscribe, () => client.getSnapshot().googleDocsEnabled === true);
    const cardDocId = fixture?.cardDocId;
    const confirmDelete = fixture?.confirmDelete;
    const feedback = useFeedback();
    const current = useRef<string | undefined>(undefined);
    const onGone = useCallback(
        (id: string) => {
            if (id === current.current) feedback?.({ message: "This document was deleted." });
        },
        [feedback],
    );
    const source = useMemo(
        () =>
            fixture?.source ??
            new JournalDocs(new JournalApi(account.serverUrl, account.token), conversationId, undefined, onGone),
        [fixture?.source, account, conversationId, onGone],
    );
    useLayoutEffect(() => {
        if (source instanceof JournalDocs) source.mission = mission;
    }, [source, mission]);
    useLayoutEffect(() => {
        if (!(source instanceof JournalDocs)) return;
        const stop = client.addLiveListener({ frame: source.frame });
        return () => {
            stop();
            source.clear();
        };
    }, [client, source]);
    const narrow = useBelowSidePanelWidth();

    const subscribe = useCallback(
        (onChange: () => void) => source.subscribe(conversationId, onChange),
        [source, conversationId],
    );
    const documents = useSyncExternalStore(subscribe, () => source.listDocs(conversationId));
    const [selection, select] = useState<{ docId: string; source: DocsSource }>();
    const [reading, setReading] = useState(false);
    const opener = useRef<HTMLElement | null>(null);
    const restoreFrame = useRef<number | undefined>(undefined);
    const cancelRestore = useCallback(() => {
        if (restoreFrame.current !== undefined) cancelAnimationFrame(restoreFrame.current);
        restoreFrame.current = undefined;
    }, []);
    useLayoutEffect(() => cancelRestore, [conversationId, account, source, cancelRestore]);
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
        selection?.source === source && !neighboursOpen
            ? documents.find((doc) => doc.id === selection?.docId)
            : undefined;
    useEffect(() => {
        if (selection && !selected) close(selection.source === source && !neighboursOpen);
    }, [selection, selected, source, neighboursOpen, close]);

    useLayoutEffect(() => {
        current.current = selected?.id;
    }, [selected]);
    const cover = useContext(MoreNavigationContext)?.cover;
    const covering = narrow && reading && !!selected;
    useLayoutEffect(() => {
        if (covering && cover) return cover(() => close(true));
    }, [covering, cover, close]);
    const showing = selected !== undefined;
    useEffect(() => {
        if (!showing || cover) return;
        const onPopState = () => close();
        window.addEventListener("popstate", onPopState);
        return () => window.removeEventListener("popstate", onPopState);
    }, [showing, close, cover]);

    // Back from Google sign-in: the document the sign-in started from. Its line opens Share.
    const back = useSyncExternalStore(client.subscribe, () => client.getSnapshot().googleReturn);
    useEffect(() => {
        if (back?.chat !== conversationId || source.status === "loading") return;
        const found = documents.some((doc) => doc.id === back.doc);
        back.done(found);
        if (!found) return;
        select({ docId: back.doc, source });
        setReading(true);
    }, [back, conversationId, documents, source]);

    // The app owns the header, timeline and side panel slots. Give them one
    // consistent snapshot before paint without remounting the chat when the chunk arrives.
    useLayoutEffect(() => {
        publish(
            documents.length || source.status
                ? {
                      ui,
                      Panel,
                      account,
                      shareClient: shareEnabled ? client : undefined,
                      editClient: editEnabled ? client : undefined,
                      googleClient: googleEnabled ? client : undefined,
                      agent: fixture ? "Claude" : agent,
                      conversationId,
                      source,
                      documents,
                      confirmDelete,
                      card: cardDocId ? documents.find((doc) => doc.id === cardDocId) : undefined,
                      selected,
                      reading,
                      narrow,
                      open(docId, trigger) {
                          if (!documents.some((doc) => doc.id === docId)) return;
                          cancelRestore();
                          closeNeighbours();
                          if (trigger) opener.current = trigger;
                          select({ docId, source });
                          setReading(true);
                      },
                      close,
                      setReading,
                  }
                : undefined,
        );
    }, [
        publish,
        documents,
        conversationId,
        source,
        account,
        agent,
        confirmDelete,
        client,
        shareEnabled,
        editEnabled,
        googleEnabled,
        cardDocId,
        selected,
        reading,
        narrow,
        cancelRestore,
        closeNeighbours,
        close,
    ]);
    useLayoutEffect(() => () => publish(undefined), [publish]);
    return null;
}

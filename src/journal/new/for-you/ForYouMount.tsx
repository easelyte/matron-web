/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new For you screen on the live client: maps tracker items through model.ts and turns
 * taps into the same client calls the current For you makes. Shown in place of the current list
 * when `look.for-you` is `new` (see TrackerPane).
 */

import { isAffirmativeAnswer, isPeopleChatConsent } from "../../tracker/format";
import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import { copyFeedback, type Feedback } from "../../feedback";
import { FeedbackToast } from "../primitives/primitives";
import { copyText } from "../../clipboard";
import {
    type ClientState,
    type Session,
    type TrackerComment,
    type TrackerItem,
    type TrackerResolution,
} from "../../types";
import { fromTrackerItem, rowOffersItemAnswers, type ForYouItem, type ForYouTab } from "./model";
import { ApprovalKeySetupBanner, approvalSetupStorageKey } from "./ApprovalKeySetupBanner";
import { ForYouScreen, type RowMenuAction } from "./ForYouScreen";

export { itemLink } from "../../link-path";
import { itemLink } from "../../link-path";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { docAskOn } from "../docs/doc-asks";
import { itemOwnerChat } from "../../tracker/item-context";
import type { ShareCard } from "../docs/share-api";
import { partialShares, useShareList } from "../docs/share-list";
import type { SharedTarget } from "../docs/SharedDocument";

const ShareCardRow = lazy(() => import("../docs/ShareCardRow"));
const SharedDocument = lazy(() => import("../docs/SharedDocument"));
const GoogleCard = lazy(() =>
    import(/* webpackChunkName: "docs-google" */ "../docs/google").then((ui) => ({ default: ui.GoogleCard })),
);

/** What decides whether a loaded thread is still the item's: a new comment moves either. */
function threadKey(item: Pick<TrackerItem, "comment_count" | "last_comment_at">): string {
    return `${item.comment_count}:${item.last_comment_at ?? ""}`;
}

/**
 * Each open item's comments, so a row can offer the newest set of answers (a follow-up's) and not
 * the item's own, older one. An item with no comments needs none. A thread is loaded once per
 * change to the item's comments, so a comment that lands refreshes the row; the open detail's
 * thread is used as is. `null` while an item's thread is not in yet.
 */
function useRowThreads(
    client: MatronJournalClient,
    state: ClientState,
    inbox: TrackerItem[] | undefined,
): (item: TrackerItem) => readonly TrackerComment[] | null | undefined {
    const [loaded, setLoaded] = useState<ReadonlyMap<string, { key: string; comments: TrackerComment[] }>>(
        () => new Map(),
    );
    const requested = useRef(new Map<string, string>());
    const detail = state.trackerItem;
    const detailThread = useCallback(
        (item: TrackerItem): TrackerComment[] | undefined =>
            detail && detail.item.id === item.id && threadKey(detail.item) === threadKey(item)
                ? detail.comments
                : undefined,
        [detail],
    );
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    useEffect(() => {
        for (const item of inbox ?? []) {
            if (item.consent === "doc_share" || item.comment_count === 0 || !rowOffersItemAnswers(item)) continue;
            const key = threadKey(item);
            if (loaded.get(item.id)?.key === key || requested.current.get(item.id) === key) continue;
            requested.current.set(item.id, key);
            client.readItem(item.num).then(
                (read) => {
                    if (!mounted.current || !read || requested.current.get(item.id) !== key) return;
                    setLoaded((current) => new Map(current).set(item.id, { key, comments: read.comments }));
                },
                () => {
                    // Retried the next time the item's comments change.
                    if (requested.current.get(item.id) === key) requested.current.delete(item.id);
                },
            );
        }
    }, [client, inbox, loaded]);
    return useCallback(
        (item: TrackerItem) => {
            if (item.comment_count === 0) return [];
            // No button on this row whatever the thread says: its own set stands, nothing is fetched.
            if (!rowOffersItemAnswers(item)) return undefined;
            const own = detailThread(item);
            if (own) return own;
            const entry = loaded.get(item.id);
            return entry && entry.key === threadKey(item) ? entry.comments : null;
        },
        [detailThread, loaded],
    );
}

/** A state without its conversation list (not loaded yet): no row offers Go to chat. */
const NO_CONVERSATIONS: ClientState["conversations"] = [];

export function ForYouMount({
    client,
    state,
    detail,
}: {
    client: MatronJournalClient;
    state: ClientState;
    detail?: React.ReactNode;
}): React.ReactElement {
    const [feedback, setFeedback] = useState<Feedback>();
    const [twoFactorOffFor, setTwoFactorOffFor] = useState<Session>();
    const session = state.session;
    const sharing = state.docsShareEnabled ? session : undefined;
    const [shared, setShared] = useState<{ account: Session; target: SharedTarget }>();
    const google = state.googleForYou;
    const [googleDoc, openGoogleDoc] = useState<{ account: Session; docId: string; title: string }>();
    useLayoutEffect(() => setShared(undefined), [sharing]);
    useEffect(() => {
        if (!sharing) return;
        const refresh = () => void client.loadInbox();
        const stop = client.addLiveListener({
            frame: (frame) => {
                if (frame.kind === "docs_share" && frame.op === "refresh") refresh();
            },
        });
        window.addEventListener("focus", refresh);
        return () => {
            stop();
            window.removeEventListener("focus", refresh);
        };
    }, [client, sharing]);
    const openShare = (card: ShareCard) => {
        if (!sharing) return;
        setShared({
            account: sharing,
            target: { shareId: card.share_id, docId: card.doc_id, threadId: card.thread_id, card },
        });
    };
    const setupKey = session && state.approvalSetupEligible ? approvalSetupStorageKey(session) : undefined;
    useEffect(() => {
        if (!session) return;
        let revision = 0;
        const refresh = async (): Promise<void> => {
            const read = ++revision;
            await client.loadApprovalKeys(true);
            if (read !== revision || !client.getSnapshot().approvalSetupEligible) return;
            let off = false;
            try {
                const status = await client.twoFactorStatus();
                off = status.available === true && status.enabled === false;
            } catch {
                // The invitation still works when the authenticator status is unknown.
            }
            if (read === revision) setTwoFactorOffFor(off ? session : undefined);
        };
        void refresh();
        let timer: ReturnType<typeof setTimeout>;
        const onReturn = (): void => {
            if (document.visibilityState !== "visible") return;
            // The browser can dispatch focus and visibility changes in separate tasks.
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (document.visibilityState === "visible") void refresh();
            }, 50);
        };
        window.addEventListener("focus", onReturn);
        document.addEventListener("visibilitychange", onReturn);
        return () => {
            revision++;
            clearTimeout(timer);
            window.removeEventListener("focus", onReturn);
            document.removeEventListener("visibilitychange", onReturn);
        };
    }, [client, session]);

    const agents = state.agents;
    const missions = state.missions;
    const names = useMemo(() => {
        const boxes = new Map(agents.map((agent) => [agent.device_id, agent.name.trim()]));
        const missionNames = new Map((missions ?? []).map((mission) => [mission.num, mission.title]));
        return {
            box: (id: number) => boxes.get(id) || undefined,
            mission: (num: number) => missionNames.get(num),
        };
    }, [agents, missions]);

    const doneSource = state.inboxDone?.items;
    const inbox = useMemo(
        () =>
            state.inboxItems?.filter((item) =>
                item.consent === "doc_share"
                    ? !!sharing
                    : docAskOn(state, item.consent) && (state.peopleChatEnabled || !isPeopleChatConsent(item.consent)),
            ),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [state.inboxItems, state.peopleChatEnabled, state.googleDocsEnabled, sharing],
    );
    const done = useMemo(
        () =>
            doneSource?.filter((item) =>
                item.consent === "doc_share"
                    ? !!sharing
                    : docAskOn(state, item.consent) && (state.peopleChatEnabled || !isPeopleChatConsent(item.consent)),
            ),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [doneSource, state.peopleChatEnabled, state.googleDocsEnabled, sharing],
    );
    const conversations = state.conversations ?? NO_CONVERSATIONS;
    const threadOf = useRowThreads(client, state, inbox);
    // The row menu's "Go to chat": only for a chat in this account's list, as the item header links.
    const withOwnerChat = useCallback(
        (item: TrackerItem, mapped: ForYouItem): ForYouItem => {
            if (item.consent === "doc_share") return { ...mapped, shareCardId: item.id, kind: "notice" };
            if (item.consent === "share") {
                const [headline, detail] = item.body.trim().split(/\n\s*\n/, 2);
                if (headline.includes(" wants to share the whole project “")) {
                    mapped = {
                        ...mapped,
                        title: headline,
                        latestMessage: detail,
                        wholeTitle: true,
                        projectShare: true,
                    };
                    if (!state.projectShareEnabled) {
                        mapped.latestMessage = "Sharing whole projects is off. You can only decline.";
                        mapped.consentAnswers = mapped.consentAnswers?.filter((label) => !isAffirmativeAnswer(label));
                    }
                }
            }
            const ownerChat = itemOwnerChat(item, conversations, agents);
            return ownerChat ? { ...mapped, ownerChat } : mapped;
        },
        [conversations, agents, state.projectShareEnabled],
    );
    const items = useMemo(
        () => [
            ...(inbox ?? []).map((item) => ({
                ...withOwnerChat(item, fromTrackerItem(item, names, threadOf(item))),
                ...google?.asks[item.id],
            })),
            ...(google?.cards ?? []),
        ],
        [inbox, names, threadOf, withOwnerChat, google],
    );
    const shareItems = useMemo(
        () =>
            new Map(
                inbox?.filter((item) => item.consent === "doc_share").map((item) => [item.id, item.origin_convo_id]),
            ),
        [inbox],
    );
    const cards = useShareList(
        client,
        sharing,
        "cards",
        (frame) => frame.kind === "journal" && frame.type === "item" && frame.payload.consent === "doc_share",
    );
    const doneItems = useMemo(
        () =>
            done
                ? done.map((item) => {
                      const mapped = withOwnerChat(item, fromTrackerItem(item, names));
                      return mapped.open ? { ...mapped, answered: true } : mapped;
                  })
                : undefined,
        [done, names, withOwnerChat],
    );
    const byNum = useMemo(() => {
        const map = new Map<number, ForYouItem>();
        for (const item of [...items, ...(doneItems ?? [])]) map.set(item.num, item);
        return map;
    }, [items, doneItems]);
    const byNumRef = useRef(byNum);
    byNumRef.current = byNum;

    // Rows whose answer is in flight, so a double tap cannot answer twice. A retry of the same
    // answer reuses its idempotency key.
    const [busy, setBusy] = useState<ReadonlySet<number>>(() => new Set());
    const busyRef = useRef(busy);
    busyRef.current = busy;
    const keys = useRef(new Map<string, string>());
    const withBusy = useCallback(async (num: number, run: () => Promise<unknown>): Promise<void> => {
        if (busyRef.current.has(num)) return;
        setBusy((current) => new Set(current).add(num));
        try {
            await run();
        } finally {
            setBusy((current) => {
                const next = new Set(current);
                next.delete(num);
                return next;
            });
        }
    }, []);

    const answer = useCallback(
        (num: number, label: string): void => {
            const item = byNumRef.current.get(num);
            if (item?.kind === "notice") {
                void withBusy(num, () => client.markItemSeen(num));
                return;
            }
            const slot = `${num}\n${label}`;
            const key = keys.current.get(slot) ?? crypto.randomUUID();
            keys.current.set(slot, key);
            const replyTo = item?.replyTo;
            void withBusy(num, async () => {
                if (await client.answerConsentItem(num, label, key, replyTo)) keys.current.delete(slot);
            });
        },
        [client, withBusy],
    );

    const onOpen = useCallback((num: number) => client.openTrackerItem(num), [client]);

    const onMenu = useCallback(
        (num: number, action: RowMenuAction, label?: string): void => {
            const item = byNumRef.current.get(num);
            switch (action) {
                case "secondary":
                    if (label) answer(num, label);
                    return;
                case "open":
                    client.openTrackerItem(num);
                    return;
                case "go-to-chat":
                    // As the item header's owner chat link: leave For you for that chat.
                    if (item?.ownerChat) {
                        client.closeTrackerView();
                        void client.selectConversation(item.ownerChat.id);
                    }
                    return;
                case "copy-link": {
                    const session = client.getSnapshot().session;
                    if (session)
                        void copyText(itemLink(session.serverUrl, session.username, num)).then((ok) =>
                            setFeedback(copyFeedback(ok)),
                        );
                    return;
                }
                case "mark-done": {
                    if (item?.kind === "notice") {
                        void withBusy(num, () => client.markItemSeen(num));
                        return;
                    }
                    const resolution: TrackerResolution =
                        item?.kind === "question" || item?.kind === "approval"
                            ? "answered"
                            : item?.kind === "decision"
                              ? "decided"
                              : "done";
                    void withBusy(num, () => client.closeTrackerItem(num, resolution));
                    return;
                }
                case "dismiss":
                    void withBusy(num, () => client.closeTrackerItem(num, "cancelled"));
                    return;
            }
        },
        [answer, client, withBusy],
    );

    const onTabChange = useCallback(
        (tab: ForYouTab) => {
            if (tab === "done") void client.loadInboxDone();
        },
        [client],
    );

    const reload = useCallback(() => void client.loadInbox(), [client]);
    const listStatus =
        inbox === undefined
            ? state.inboxError
                ? { title: "Couldn't load the inbox", retry: reload }
                : { title: "Loading…" }
            : undefined;
    // As in the current look: a failed refresh keeps the loaded list, so say it may be out of date.
    const notices = [
        ...(inbox !== undefined && state.inboxError
            ? [{ text: "Couldn't refresh the inbox, so it may be out of date.", retry: reload }]
            : []),
        ...(sharing && cards.incomplete ? [{ text: partialShares, retry: cards.refresh }] : []),
        ...(state.inboxTruncated
            ? [{ text: "Showing a partial inbox — too many open items to load them all. Some rows may be missing." }]
            : []),
    ];

    return (
        <>
            <ForYouScreen
                items={items}
                renderShareCard={(id, time) => {
                    const card = google?.cards.find((entry) => entry.shareCardId === id);
                    if (card && session)
                        return (
                            <li className="mn_FyRow" data-kind="notice">
                                <button
                                    type="button"
                                    className="mn_FyRow_open"
                                    aria-label={card.title}
                                    onClick={() =>
                                        openGoogleDoc({ account: session, docId: card.docId, title: card.docTitle })
                                    }
                                >
                                    <span className="mn_KindGlyph">
                                        <ChatBubbleIcon aria-hidden />
                                    </span>
                                    <span className="mn_FyRow_head">
                                        <span className="mn_FyRow_title">{card.title}</span>
                                    </span>
                                    <span className="mn_FyRow_summary">Google Docs</span>
                                </button>
                            </li>
                        );
                    return (
                        sharing && (
                            <Suspense fallback={null}>
                                <ShareCardRow
                                    client={client}
                                    account={sharing}
                                    id={id}
                                    conversationId={shareItems.get(id)}
                                    cached={cards.rows?.get(id)}
                                    time={time}
                                    onOpen={openShare}
                                />
                            </Suspense>
                        )
                    );
                }}
                doneItems={doneItems}
                counts={doneItems ? undefined : { done: null }}
                now={Date.now()}
                selectedNum={state.trackerView?.selectedItemId ?? null}
                detail={detail}
                onOpen={onOpen}
                onAnswer={answer}
                onMenu={onMenu}
                onTabChange={onTabChange}
                busy={busy}
                needsYouBanner={
                    setupKey && (
                        <ApprovalKeySetupBanner
                            key={setupKey}
                            storageKey={setupKey}
                            twoFactorOff={twoFactorOffFor === session}
                        />
                    )
                }
                listStatus={listStatus}
                notices={notices}
            />
            {sharing && shared?.account === sharing && (
                <Suspense fallback={null}>
                    <SharedDocument
                        key={shared.target.shareId}
                        client={client}
                        account={sharing}
                        target={shared.target}
                        close={() => setShared(undefined)}
                    />
                </Suspense>
            )}
            {session && state.googleDocsEnabled && googleDoc?.account === session && (
                <Suspense fallback={null}>
                    <GoogleCard
                        key={googleDoc.docId}
                        client={client}
                        {...googleDoc}
                        close={() => openGoogleDoc(undefined)}
                    />
                </Suspense>
            )}
            {feedback && <FeedbackToast feedback={feedback} onExpire={() => setFeedback(undefined)} />}
        </>
    );
}

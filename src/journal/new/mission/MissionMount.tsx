/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Mounts the new mission page on the live client: the loaded mission detail in, taps out to the
 * same client calls the current mission page makes. Shown in place of the current page when
 * `look.mission` is `new`, or `next` for the staged brief layout (see TrackerPane).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { MatronJournalClient } from "../../client";
import type { Feedback } from "../../feedback";
import { copyText } from "../../clipboard";
import { useLook } from "../../look";
import { itemImageRef } from "../../tracker/format";
import { ItemThumbnail, type RenderItemThumbnail } from "../../tracker/ItemThumbnail";
import { moveTargets } from "../../tracker/ProjectFiling";
import type { MissionDetail, MissionItemRef, Milestone, Project, TrackerComment, TrackerItem } from "../../types";
import { FeedbackToast } from "../primitives/primitives";
import { boardColumns, missionLink, waitingAsk, type WaitingAsk } from "./model";
import { ShareSurface } from "../sharing/entry";
import { MissionScreen } from "./MissionScreen";
import type { MissionLayout } from "./model";

/**
 * The Waiting card's asks: each item that waits on the user read with its thread, so the card offers
 * the live set of answers (a follow-up's, not the item's older own) and Claude's pick. Read again
 * whenever the item changes (`updated_at`); an item whose read fails shows its title alone and is
 * read again on its next change.
 */
function useWaitingAsks(
    client: MatronJournalClient,
    waiting: readonly MissionItemRef[],
): ReadonlyMap<number, WaitingAsk> {
    const [read, setRead] = useState<
        ReadonlyMap<number, { key: string; item: TrackerItem; comments: TrackerComment[] }>
    >(() => new Map());
    const requested = useRef(new Map<number, string>());
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    useEffect(() => {
        for (const ref of waiting) {
            const key = `${ref.id}:${ref.updated_at}`;
            if (requested.current.get(ref.num) === key) continue;
            requested.current.set(ref.num, key);
            client.readItem(ref.num).then(
                (detail) => {
                    if (!mounted.current || !detail || requested.current.get(ref.num) !== key) return;
                    setRead((current) =>
                        new Map(current).set(ref.num, { key, item: detail.item, comments: detail.comments }),
                    );
                },
                () => {
                    if (requested.current.get(ref.num) === key) requested.current.delete(ref.num);
                },
            );
        }
    }, [client, waiting]);
    return useMemo(() => {
        const asks = new Map<number, WaitingAsk>();
        for (const ref of waiting) {
            const entry = read.get(ref.num);
            // A read from before the item's last change is not offered: its answers may be gone.
            if (entry && entry.key === `${ref.id}:${ref.updated_at}`)
                asks.set(ref.num, waitingAsk(ref, entry.item, entry.comments));
        }
        return asks;
    }, [waiting, read]);
}

export function MissionMount({
    client,
    detail,
    inboxItems,
    project,
    projects,
    onBack,
    onOpenProject,
    layout = "cards",
    now = Date.now(),
}: {
    client: MatronJournalClient;
    detail: MissionDetail;
    inboxItems?: readonly TrackerItem[];
    project?: Pick<Project, "num" | "title"> | null;
    /** Every known project: the move choices are its open ones. Undefined without projects. */
    projects?: Project[];
    onBack: () => void;
    onOpenProject?: (num: number) => void;
    layout?: MissionLayout;
    now?: number;
}): React.ReactElement {
    const { mission } = detail;
    // Mission refs can omit attachments. Use items already read for the inbox when the ref has
    // no attachment metadata, without issuing item-detail requests for the list.
    const inboxById = useMemo(() => new Map(inboxItems?.map((item) => [item.id, item])), [inboxItems]);
    const renderThumbnail: RenderItemThumbnail = (ref) => {
        const inboxItem = inboxById.get(ref.id);
        const blobRef = itemImageRef({
            attachments: ref.attachments ?? inboxItem?.attachments,
            has_image: ref.has_image ?? inboxItem?.has_image,
        });
        return blobRef !== undefined ? <ItemThumbnail key={blobRef} client={client} blobRef={blobRef} /> : null;
    };
    const onJump = useCallback(
        (milestone: Milestone) => void client.focusMessage(milestone.convo_id, milestone.seq),
        [client],
    );
    const onOpenConversation = useCallback((id: string) => void client.selectConversation(id), [client]);
    const [notice, setNotice] = useState<Feedback | null>(null);
    // The Files pill opens the project page's Files section, which only the new project page has.
    const projectsLook = useLook("projects");

    const brief = layout === "brief";
    const waiting = useMemo(() => (brief ? boardColumns(detail.items).needsYou : []), [brief, detail.items]);
    const read = useWaitingAsks(client, waiting);
    // An answered item keeps no buttons until the mission's next read moves it on (or back).
    const [sent, setSent] = useState<ReadonlyMap<number, number>>(() => new Map());
    const asks = useMemo(() => {
        const out = new Map(read);
        for (const ref of waiting) {
            const ask = out.get(ref.num);
            if (ask && sent.get(ref.num) === ref.updated_at) out.set(ref.num, { ...ask, options: [] });
        }
        return out;
    }, [read, sent, waiting]);
    const updatedAt = useRef(new Map<number, number>());
    updatedAt.current = new Map(waiting.map((ref) => [ref.num, ref.updated_at]));
    // One idempotency key per answer slot until it lands, so a retried tap is not a second answer.
    const keys = useRef(new Map<string, string>());
    const [answering, setAnswering] = useState<ReadonlySet<number>>(() => new Set());
    const answeringRef = useRef(answering);
    answeringRef.current = answering;
    const onAnswer = useCallback(
        (ask: WaitingAsk, label: string): void => {
            if (answeringRef.current.has(ask.num)) return;
            const slot = `${ask.num}\n${ask.replyTo ?? ""}\n${label}`;
            const key = keys.current.get(slot) ?? crypto.randomUUID();
            keys.current.set(slot, key);
            setAnswering((current) => new Set(current).add(ask.num));
            // The item as tapped: a read that has already moved on is not hidden.
            const at = updatedAt.current.get(ask.num);
            const sent = ask.notice
                ? client.markItemSeen(ask.num)
                : client.answerConsentItem(ask.num, label, key, ask.replyTo);
            void sent
                .then((ok) => {
                    // The write refreshes the inbox, not this mission: read it again, while it is
                    // still the one shown, so an answered or closed item leaves the card even when
                    // no live marker arrives, and a refused answer (another device got there first)
                    // brings the item's current state.
                    if (client.getSnapshot().trackerView?.selectedMissionId === mission.num)
                        void client.loadMission(mission.num);
                    if (!ok) return;
                    keys.current.delete(slot);
                    if (at !== undefined) setSent((current) => new Map(current).set(ask.num, at));
                })
                .finally(() =>
                    setAnswering((current) => {
                        const next = new Set(current);
                        next.delete(ask.num);
                        return next;
                    }),
                );
        },
        [client, mission.num],
    );
    const onCopyLink = useCallback(async () => {
        const session = client.getSnapshot().session;
        const ok = !!session && (await copyText(missionLink(session.serverUrl, session.username, mission.num)));
        setNotice({ failed: !ok, message: ok ? "Link copied" : session ? "Couldn't copy link." : "Not signed in." });
    }, [client, mission.num]);

    return (
        <>
            <MissionScreen
                key={mission.id}
                sharedWith={<ShareSurface key={mission.id} client={client} kind="mission" id={mission.id} />}
                detail={detail}
                renderThumbnail={renderThumbnail}
                layout={layout}
                project={project}
                now={now}
                onBack={onBack}
                onOpenProject={onOpenProject}
                onOpenItem={(num) => client.openTrackerItem(num)}
                onOpenConversation={onOpenConversation}
                onJump={onJump}
                onTrackerLink={(kind, target) => client.openTrackerLink(kind, target)}
                moveTargets={projects ? moveTargets(projects) : []}
                onMove={projects ? (projectId) => client.moveTrackerMission(mission.id, projectId) : undefined}
                onClose={(summary) => client.closeTrackerMission(mission.id, summary)}
                onCopyLink={onCopyLink}
                loadClosedItems={(cursor) => client.fetchMissionClosedItems(mission, cursor)}
                asks={asks}
                answering={answering}
                onAnswer={onAnswer}
                onOpenFiles={
                    project && projectsLook === "new"
                        ? () => client.openTrackerProject(project.num, "files")
                        : undefined
                }
            />
            {notice && <FeedbackToast feedback={notice} onExpire={() => setNotice(null)} />}
        </>
    );
}

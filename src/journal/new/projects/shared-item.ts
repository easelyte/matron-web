/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Another person's item on the item detail (../../tracker/ItemDetail.tsx). The detail is written
 * for the user's own items: "You" is their owner, numbers are the user's, and the chats, boxes and
 * missions it names come from the client's state. Here the item is put in the viewer's words, and
 * the detail gets a stand-in client that knows this one item and its mission and nothing else of
 * the viewer's, so nothing private of theirs can show on it or be changed from it.
 */

import { isMediaExpiredError, isTrackerNotFound, JournalApiError, type JournalApi } from "../../api";
import { commentFailureMessage, type MatronJournalClient, type TrackerCommentOutcome } from "../../client";
import { parseOwnTrackerUrl } from "../../link-path";
import { contributorWords } from "../../tracker/format";
import type {
    MissionItemRef,
    Session,
    SharedMission,
    TrackerComment,
    TrackerCommentWrite,
    TrackerContributor,
    TrackerItem,
    TrackerLinkHandler,
    TrackerResolution,
} from "../../types";
import { personName } from "./shared";

export interface SharedItemRecord {
    item: TrackerItem;
    comments: TrackerComment[];
}

/** Whose numbers the item's links name: the owner's address on another journal, else their name. */
export const ownerKey = (mission: SharedMission): string => mission.owner.address?.trim() || mission.owner.name;

/** Did the user (or their agent) write it? On another journal they go by their address. */
function isMine(by: TrackerContributor, mission: SharedMission, session: Session | undefined): boolean {
    if (!session) return false;
    if (!mission.owner.address) return by.name === session.username;
    try {
        return by.name === `${session.username}@${new URL(session.serverUrl).host}`;
    } catch {
        return false;
    }
}

/**
 * Who wrote an item or a comment, in the viewer's words; null for the viewer. A row with no
 * contributor is the owner's own, or their agent's.
 */
function writer(
    by: TrackerContributor | null | undefined,
    actor: TrackerItem["created_by"],
    mission: SharedMission,
    session: Session | undefined,
): string | null {
    if (by && isMine(by, mission, session)) return by.via === "agent" ? "Your agent" : null;
    const owner = personName(mission);
    return contributorWords(by) ?? (actor === "user" ? owner : `${owner}'s agent`);
}

/** Buttons, recommendations and approvals are the owner's to answer. */
const NO_ANSWERS = {
    actions: [],
    chosen_action: null,
    multi_select: false,
    chosen_actions: [],
    recommended_action: null,
    recommended_reason: null,
    step_up: false,
    subject: null,
};

/** The record in the viewer's words, and the name of who filed the item (null for the viewer). */
export function asSharedItem(
    { item, comments }: SharedItemRecord,
    mission: SharedMission,
    session: Session | undefined,
): SharedItemRecord & { filedBy: string | null } {
    const filedBy = writer(item.contributor, item.created_by, mission, session);
    return {
        filedBy,
        item: {
            ...item,
            ...NO_ANSWERS,
            // What waits for the owner is not waiting for the viewer.
            ...(item.awaiting === "user" && { awaiting: "agent", waiting_for: personName(mission) }),
            created_by: filedBy === null ? "user" : "agent",
            contributor: undefined,
            origin_convo_id: "",
            origin_convo_title: null,
            origin_device_id: 0,
            working: null,
            handover: null,
            consent: null,
        },
        comments: comments.flatMap((comment): TrackerComment[] => {
            // A journal's copy of another journal's thread keeps the contributor inside `meta`.
            const meta = comment.meta as (TrackerComment["meta"] & { contributor?: TrackerContributor }) | undefined;
            const { withdrawn } = comment as { withdrawn?: boolean };
            if (withdrawn || comment.withdrawn_at != null) return [];
            const moved = comment.kind === "status" && meta?.to?.state !== meta?.from?.state;
            // Whose turn it is on the owner's side is not the viewer's: only a note is left of it.
            if (comment.kind === "status" && !moved && !comment.body.trim()) return [];
            const who = writer(comment.contributor ?? meta?.contributor, comment.author, mission, session);
            return [
                {
                    ...comment,
                    ...NO_ANSWERS,
                    kind: moved ? "status" : "comment",
                    author: who === null ? "user" : "agent",
                    attribution: who ?? undefined,
                    contributor: undefined,
                    device_id: 0,
                    device_name: null,
                    convo_id: null,
                    convo_title: null,
                },
            ];
        }),
    };
}

/** Why a write did not go through, in the viewer's words. */
function writeFailure(error: unknown, owner: string): string {
    if (error instanceof JournalApiError) {
        if (error.status === 403) return `${owner} lets you read this now, not change it.`;
        if (error.status === 409)
            return error.body?.blocked_by === "closed"
                ? `${owner} closed this mission.`
                : "This changed in the meantime. Check it and try again.";
    }
    return commentFailureMessage(error);
}

/** What the stand-in client asks of the page. */
export interface SharedItemHost {
    client: MatronJournalClient;
    mission: SharedMission;
    itemId: string;
    /** The mission's items the user has listed, for links between them. */
    items: MissionItemRef[];
    /** Who filed the item (asSharedItem). */
    filedBy: string | null;
    /** A write landed. `queued`: the owner's journal is another one and has yet to take it. */
    onWritten: (queued: boolean) => Promise<void>;
    canWrite: () => boolean;
    /** Read it again: something says the share may have ended. */
    onDoubt: (denied?: boolean, refused?: boolean) => void;
    onStateWrite?: () => void;
    onNotice: (text: string) => void;
    onOpenItem: (id: string) => void;
    onBack: () => void;
}

const nothing = (): void => undefined;

/**
 * The stand-in client. It names what the detail uses, call by call; `host` gives the page as it is
 * now, so one stand-in serves the item for as long as it is open.
 */
export function sharedItemClient(host: () => SharedItemHost): MatronJournalClient {
    const write = async (
        send: (api: JournalApi, id: string) => Promise<unknown>,
        changesState = false,
    ): Promise<string | null> => {
        const { client, itemId, mission, canWrite } = host();
        if (!canWrite()) return "Writing is unavailable.";
        const generation = client.sessionGeneration;
        try {
            const out = await send(client.timelineApi(), itemId);
            if (generation === client.sessionGeneration) {
                const queued = (out as { queued?: boolean } | undefined)?.queued === true;
                if (changesState && !queued) host().onStateWrite?.();
                await host().onWritten(queued);
            }
            return null;
        } catch (error) {
            if (
                generation === client.sessionGeneration &&
                error instanceof JournalApiError &&
                (error.status === 403 ||
                    isTrackerNotFound(error) ||
                    (error.status === 409 && error.body?.blocked_by === "closed"))
            )
                host().onDoubt(error.status === 404, true);
            return writeFailure(error, personName(mission));
        }
    };
    const act = async (send: Parameters<typeof write>[0]): Promise<boolean> => {
        const failure = await write(send, true);
        if (failure !== null) host().onNotice(failure);
        return failure === null;
    };
    const openNumber = async (num: number): Promise<void> => {
        const { client, mission, items, onBack, onOpenItem, onNotice } = host();
        if (num === mission.num) return onBack();
        const listed = items.find((item) => item.num === num);
        if (listed) return onOpenItem(listed.id);
        const generation = client.sessionGeneration;
        const current = (): boolean => generation === client.sessionGeneration;
        const unavailable = `You can't open #${num} from here.`;
        const failed = `Couldn't open #${num}. Check your connection and try again.`;
        const outcome = await client.trackerLinkInfo(ownerKey(mission), num);
        if (!current()) return;
        if (outcome.status !== "found" || outcome.hit.kind !== "item")
            return onNotice(outcome.status === "failed" ? failed : unavailable);
        const { id } = outcome.hit;
        try {
            // The number lookup may omit the parent for items.
            const parent = outcome.hit.mission?.id ?? (await client.timelineApi().item(id)).item.mission_id;
            if (current()) {
                if (parent === mission.id) onOpenItem(id);
                else onNotice(unavailable);
            }
        } catch (error) {
            if (current()) onNotice(isTrackerNotFound(error) ? unavailable : failed);
        }
    };
    const openTrackerLink: TrackerLinkHandler = (kind, target) => {
        const { client, mission, onNotice } = host();
        const link = kind === "link" ? parseOwnTrackerUrl(String(target)) : null;
        if (link?.user === mission.owner.name) void openNumber(link.num);
        else if (kind === "link" || kind === "contact") client.openTrackerLink(kind, target);
        else if (kind === "convo") onNotice(`That chat is ${personName(mission)}'s.`);
        else void openNumber(Number(target));
    };
    let snapshot: { key: unknown[]; value: object } | undefined;
    const stand = {
        get sessionGeneration() {
            return host().client.sessionGeneration;
        },
        subscribe: () => nothing,
        // The same object until something in it changes, as the detail's memos expect.
        getSnapshot: () => {
            const { client, mission, filedBy } = host();
            const { session } = client.getSnapshot();
            const key = [session, mission, filedBy];
            if (!snapshot || key.some((part, index) => part !== snapshot?.key[index]))
                snapshot = {
                    key,
                    value: {
                        phase: "signed-in",
                        session,
                        conversations: [],
                        // The item is filed from device 0: this names who that is.
                        agents: filedBy ? [{ device_id: 0, name: filedBy }] : [],
                        missions: [mission],
                    },
                };
            return snapshot.value;
        },
        seen: { setItemOnScreen: nothing, removeItem: nothing },
        mediaUrl: (id: string, preview?: boolean) =>
            host()
                .client.mediaUrl(id, preview)
                .catch((error: unknown) => {
                    if (isMediaExpiredError(error)) host().onDoubt();
                    throw error;
                }),
        isMediaExpired: (id: string) => host().client.isMediaExpired(id),
        postTrackerComment: async (
            _num: number,
            { body = "" }: TrackerCommentWrite,
            key?: string,
        ): Promise<TrackerCommentOutcome> => {
            const reason = await write((api, id) => api.postItemComment(id, { body }, key));
            return reason === null ? { ok: true } : { ok: false, reason };
        },
        closeTrackerItem: (_num: number, resolution: TrackerResolution) =>
            act((api, id) => api.closeItem(id, { resolution }, crypto.randomUUID())),
        reopenTrackerItem: () => act((api, id) => api.reopenItem(id, {}, crypto.randomUUID())),
        openTrackerLink,
        openTrackerMission: () => host().onBack(),
    };
    return stand as unknown as MatronJournalClient;
}

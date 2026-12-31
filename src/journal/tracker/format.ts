/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Pure display helpers for the tracker (missions + item inbox). Unit-testable; no DOM, no React.
// Status text ALWAYS derives from the structured item/comment fields (never a raw comment body),
// so a privacy-elided body never leaks and the labels stay consistent across surfaces.

import { SHARE_DOC, isDocAsk } from "../types";
import { snippetText } from "../plain-text";
import { dateTimeFormat } from "../date-format";
import type {
    Mission,
    TrackerActor,
    TrackerComment,
    TrackerContributor,
    TrackerItem,
    TrackerItemKind,
    TrackerMilestoneKind,
    TrackerResolution,
} from "../types";

/** Another person's write in words: "bob" when they wrote it, "bob's agent" when their agent did;
 *  null when there is no usable contributor. */
/** "1 item", "3 items"; pass the plural when it isn't the noun plus "s". */
export function plural(count: number, noun: string, nounPlural = `${noun}s`): string {
    return `${count} ${count === 1 ? noun : nounPlural}`;
}

export function contributorWords(contributor: TrackerContributor | null | undefined): string | null {
    const name = typeof contributor?.name === "string" ? contributor.name.trim() : "";
    if (!name) return null;
    return contributor?.via === "agent" ? `${name}'s agent` : name;
}

/** Who wrote a comment when it is not this log's own: the journal's `attribution` first, then the
 *  contributor; null for the user's and their agents' own comments. */
export function commentAttribution(comment: Pick<TrackerComment, "attribution" | "contributor">): string | null {
    const attribution = typeof comment.attribution === "string" ? comment.attribution.trim() : "";
    return attribution || contributorWords(comment.contributor);
}

/** An open item that is waiting on the user — the one urgent "needs you" state (orange). */
export function needsUser(item: Pick<TrackerItem, "state" | "awaiting">): boolean {
    return item.state === "open" && item.awaiting === "user";
}

/**
 * Whether the item belongs on For you's Done tab, as the journal's `state=done` view decides it: a
 * question, decision or notice that is closed, or open but answered (the user acted on it and it no
 * longer waits on them). Tasks are the agents' work list. Only an agent's item counts while open: one the user filed
 * is work they handed out, not something they answered.
 */
export function inDone(
    item: Pick<TrackerItem, "kind" | "state" | "awaiting" | "last_user_input_at" | "created_by">,
): boolean {
    if (item.kind === "task") return false;
    return (
        item.state === "closed" ||
        (item.created_by === "agent" && item.awaiting !== "user" && item.last_user_input_at != null)
    );
}

/** The Done tab's order (the journal's `sort=acted`): the user's own last action on the item, else
 *  when it was closed, else its last update. Newest first. */
export function doneSortKey(item: Pick<TrackerItem, "last_user_input_at" | "closed_at" | "updated_at">): number {
    return item.last_user_input_at ?? item.closed_at ?? item.updated_at;
}

/** A notice the user has not marked seen yet: it offers the one-tap Seen button. */
export function awaitsSeen(item: Pick<TrackerItem, "kind" | "state">): boolean {
    return item.kind === "notice" && item.state === "open";
}

/** The label the journal puts on every consent request's item (journal `CONSENT_LABEL`). */
export function isPeopleChatConsent(kind: string | null | undefined): boolean {
    return kind === "people_chat" || kind === "people_chat_card" || kind === "people_chat_work";
}

export const CONSENT_LABEL = "consent";
// The answers a For you row may offer in place: each is final in one tap. A request whose buttons
// need more (a hand-over's "Pick a box" opens a picker) is answered from its item instead.
const ROW_ANSWERS: ReadonlySet<string> = new Set(["Approve", "Accept", "Decline"]);
const AFFIRMATIVE_ANSWERS: ReadonlySet<string> = new Set([
    "Approve",
    "Accept",
    "Open chat",
    "Yes",
    "Ask my Coordinator about this",
]);

/**
 * A consent request's one-tap answers for its For you row: its own Approve and Decline (or Accept
 * and Decline) while it waits on the user, so it can be answered without finding the request card.
 * The journal answers the tap exactly as the card. Empty for anything else.
 */
export function rowConsentAnswers(
    item: Pick<TrackerItem, "kind" | "state" | "awaiting" | "labels" | "actions" | "multi_select" | "consent">,
): string[] {
    if (item.kind !== "question" || !needsUser(item) || item.multi_select) return [];
    const actions = item.actions ?? [];
    if (isDocAsk(item.consent)) return actions.filter((label) => label === SHARE_DOC || label === "Decline");
    if (item.consent === "people_chat_card")
        return actions.filter((label) => label === "Ask my Coordinator about this" || label === "Dismiss");
    if (item.consent === "people_chat_work") return actions.filter((label) => label === "Yes" || label === "Not now");
    if (item.consent === "people_chat") return actions.filter((label) => label === "Open chat" || label === "Not now");
    if (!item.labels.includes(CONSENT_LABEL)) return [];
    return actions.length > 0 && actions.every((label) => ROW_ANSWERS.has(label)) ? actions : [];
}

/** Whether a consent answer says yes, for the filled button. */
export function isAffirmativeAnswer(label: string): boolean {
    return AFFIRMATIVE_ANSWERS.has(label);
}

/**
 * The label the agent recommends among `actions` (the item's own, or one comment's), or null: none
 * was given, the journal predates the field, the label is no longer offered, or the set is ticked
 * rather than tapped. Narrowed with typeof because the field crosses a JSON boundary.
 */
export function recommendedAction(
    row: Pick<TrackerItem, "recommended_action" | "multi_select" | "consent">,
    actions: readonly string[],
): string | null {
    const label = isDocAsk(row.consent) ? SHARE_DOC : row.recommended_action;
    if (typeof label !== "string" || row.multi_select === true) return null;
    return actions.includes(label) ? label : null;
}

/** The one-line reason that goes with `recommendedAction`, or null. */
export function recommendedReason(
    row: Pick<TrackerItem, "recommended_action" | "recommended_reason" | "multi_select" | "consent">,
    actions: readonly string[],
): string | null {
    const reason = row.recommended_reason;
    if (recommendedAction(row, actions) === null || typeof reason !== "string") return null;
    return reason.trim() || null;
}

/**
 * What a button that needs the user's approval key says in this app. Only the iPhone and Mac apps
 * hold a key, so such a tap is made there.
 */
export const APPROVE_ON_DEVICE = "Approve on your iPhone or Mac";

/**
 * The line under a row of buttons some of which need the approval key: every one of them (a
 * step-up question), or only the yes of a consent request, whose decline still works here.
 */
export function approvalKeyNote(everyButton: boolean): string {
    return everyButton
        ? "This needs your approval key. Answer it on your iPhone or Mac."
        : "Approving needs your approval key. Approve on your iPhone or Mac, or decline here.";
}

// The consent requests whose approval the journal can ask to be signed: an agent's session start,
// chat invite or file transfer aimed at a protected box.
const SIGNED_CONSENT: ReadonlySet<string> = new Set(["spawn", "chat", "transfer"]);

/**
 * Whether tapping `label` needs a signature from one of the account's approval keys, which this app
 * cannot make. A step-up item covers every button in its thread (its own, and every follow-up
 * question's); a step-up comment covers its own buttons. On a consent request only the yes needs a
 * signature: a decline never does.
 */
export function needsApprovalKey(
    item: Pick<TrackerItem, "step_up" | "consent">,
    label: string,
    comment?: Pick<TrackerComment, "step_up"> | null,
): boolean {
    if (item.step_up !== true && comment?.step_up !== true) return false;
    if (!comment && item.consent && SIGNED_CONSENT.has(item.consent)) return isAffirmativeAnswer(label);
    return true;
}

/**
 * Every label of the user's latest answer to an item's or a comment's `actions`, in the order they
 * are offered. A journal that predates multi-select sends only `chosen_action`, which reads as a
 * one-label answer. Labels no longer offered are dropped, so nothing withdrawn is shown as chosen.
 */
export function chosenLabels(
    answered: { chosen_actions?: string[]; chosen_action?: string | null },
    offered: string[],
): string[] {
    const chosen = Array.isArray(answered.chosen_actions)
        ? answered.chosen_actions
        : answered.chosen_action
          ? [answered.chosen_action]
          : [];
    return offered.filter((label) => chosen.includes(label));
}

/**
 * The item's own one-tap answers to draw under its body: all of them while the item is open, none
 * once it is closed (a closed item takes a reply, not a button press). A journal that predates item
 * actions sends no `actions`; an open notice from one still offers its Seen button.
 */
export function offeredItemActions(item: Pick<TrackerItem, "kind" | "state" | "actions">): string[] {
    if (item.state !== "open") return [];
    return item.actions ?? (item.kind === "notice" ? ["Seen"] : []);
}

/** Whether the user has answered a set of answers (an item's or a comment's own). */
export function answeredSet(set: {
    chosen_action?: string | null;
    chosen_actions?: string[];
    retired?: boolean;
}): boolean {
    return !!set.retired || !!set.chosen_action || (set.chosen_actions?.length ?? 0) > 0;
}

/** Whether a set of answers stays live after a typed reply, by the journal's own rule: an approval
 * card, a notice and a Face ID question keep their buttons, since asking about a request does not
 * answer it. `set` is the item itself, or the comment that offers the answers.
 */
export function keepsAnswersAfterReply(
    item: Pick<TrackerItem, "kind" | "consent" | "labels">,
    set: Pick<TrackerComment, "step_up"> | undefined,
): boolean {
    // A journal that predates `consent` marks its approvals with the label alone.
    return !!item.consent || item.labels.includes(CONSENT_LABEL) || item.kind === "notice" || set?.step_up === true;
}

/** A reply retires the outstanding question, even if it did not use an offered label, unless that
 * set stays live after a typed reply (`keepsAnswersAfterReply`).
 * A targeted tap retires its own question, not a newer one. Status transitions are not replies.
 * The thread is in display order (oldest first).
 */
export function retiredActionSets(
    item: Pick<
        TrackerItem,
        "id" | "kind" | "consent" | "labels" | "step_up" | "chosen_action" | "chosen_actions" | "retired"
    >,
    thread: readonly TrackerComment[],
    withdrawn?: Map<string, number>,
): Set<string> {
    const retired = new Set<string>();
    if (answeredSet(item)) retired.add(item.id);
    let current = item.id;
    let keepsCurrent = keepsAnswersAfterReply(item, item);
    for (const entry of thread) {
        const tapped = !!entry.reply_to || !!entry.action || !!entry.selected?.length;
        if (entry.author === "user" && entry.kind === "comment" && (tapped || !keepsCurrent)) {
            const id = entry.reply_to ?? (tapped ? item.id : current);
            if (entry.withdrawn_at == null) retired.add(id);
            else if (withdrawn) withdrawn.set(id, Math.max(withdrawn.get(id) ?? 0, entry.withdrawn_at));
        }
        if (entry.actions?.length) {
            current = entry.id;
            keepsCurrent = keepsAnswersAfterReply(item, entry);
            if (answeredSet(entry)) retired.add(current);
        }
    }
    return retired;
}

/** The newest set of answers on an item: where it was posed and whether it has been answered. */
export interface NewestActionSet {
    /** The item's id when the item's own set is the newest, else the asking comment's id. */
    id: string;
    /** The asking comment's id; null when the item's own set is the newest. */
    commentId: string | null;
    actions: string[];
    multiSelect: boolean;
    answered: boolean;
    /** The label the agent recommends in this set (`recommendedAction`), or null. */
    recommended: string | null;
}

/**
 * The one set of answers that is current on an item: the newest comment that offers some, else the
 * item's own. Every earlier set is superseded. The item detail and the For you row both read it, so
 * they cannot disagree on which question is live. `itemActions` is what the item itself offers
 * (`offeredItemActions`). Null when nothing offers answers.
 */
export function newestActionSet(
    item: Pick<
        TrackerItem,
        | "id"
        | "kind"
        | "consent"
        | "labels"
        | "step_up"
        | "multi_select"
        | "chosen_action"
        | "chosen_actions"
        | "retired"
        | "recommended_action"
    >,
    itemActions: string[],
    thread: readonly TrackerComment[],
): NewestActionSet | null {
    const retired = retiredActionSets(item, thread);
    const comment = [...thread].reverse().find((entry) => (entry.actions?.length ?? 0) > 0);
    if (comment) {
        return {
            id: comment.id,
            commentId: comment.id,
            actions: comment.actions ?? [],
            multiSelect: comment.multi_select === true,
            answered: retired.has(comment.id),
            recommended: recommendedAction(comment, comment.actions ?? []),
        };
    }
    if (itemActions.length === 0) return null;
    return {
        id: item.id,
        commentId: null,
        actions: itemActions,
        multiSelect: item.multi_select === true,
        answered: retired.has(item.id),
        recommended: recommendedAction(item, itemActions),
    };
}

/** The origin conversation's title as carried on the item, or null when the journal did not send
 *  one (an older journal, a deleted or untitled conversation). Narrowed with typeof because the
 *  field crosses a JSON boundary: a non-string must degrade to "no title", not throw in a render. */
export function itemOriginTitle(item: Pick<TrackerItem, "origin_convo_title">): string | null {
    const raw = item.origin_convo_title;
    return typeof raw === "string" ? raw.trim() || null : null;
}

/** Whether the item was filed from the conversation being viewed. An unknown viewer is never
 *  "this session", so provenance falls back to labelling the origin rather than hiding it. */
export function isFromViewedConvo(
    item: Pick<TrackerItem, "origin_convo_id">,
    viewedConvoId: string | null | undefined,
): boolean {
    return !!viewedConvoId && item.origin_convo_id === viewedConvoId;
}

/** The reserved label that marks an item as "handle elsewhere" — the explicit, actionable routing
 * state. Set/cleared via the item's labels; distinct from the informational "this came
 *  from another session" state so an operator can say "route this to its home" without collapsing
 *  the two. */
export const ROUTE_ELSEWHERE_LABEL = "route-elsewhere";

export function isRouteElsewhere(item: Pick<TrackerItem, "labels">): boolean {
    return item.labels.includes(ROUTE_ELSEWHERE_LABEL);
}

/** An item's relationship to the session currently viewing it: `here` (same origin as
 *  the viewer — no badge), `other` (a different session — informational "from «title»"), or
 *  `elsewhere` (the explicit route-elsewhere label — actionable). */
export type ItemProvenance =
    { kind: "here" } | { kind: "other"; title: string | null } | { kind: "elsewhere"; title: string | null };

// The route-elsewhere label is ACTIONABLE and wins over the origin comparison: an item flagged
// "handle elsewhere" reads that way even when viewed from its own origin. Otherwise same origin as
// the viewer is "here"; a different (or unknown) viewer is "other". An unknown viewer therefore
// degrades to labelling everything "other" — the pre-#213 all-scope behaviour, never a wrong "here".
export function itemProvenance(
    item: Pick<TrackerItem, "labels" | "origin_convo_id" | "origin_convo_title">,
    currentConvoId: string | null | undefined,
): ItemProvenance {
    const title = itemOriginTitle(item);
    if (isRouteElsewhere(item)) return { kind: "elsewhere", title };
    if (isFromViewedConvo(item, currentConvoId)) return { kind: "here" };
    return { kind: "other", title };
}

/** Human label for a resolution (title case). */
export function resolutionLabel(resolution: TrackerResolution): string {
    switch (resolution) {
        case "done":
            return "Done";
        case "answered":
            return "Answered";
        case "decided":
            return "Decided";
        case "reversed":
            return "Reversed";
        case "cancelled":
            return "Cancelled";
    }
}

/** A closed row's one-word status. A notice the user closed with its own button was read, not
 *  done, so it says "Seen". */
export function closedStatusLabel(
    item: Pick<TrackerItem, "resolution"> & Partial<Pick<TrackerItem, "kind" | "chosen_action">>,
): string {
    if (item.kind === "notice" && item.resolution !== "cancelled" && item.chosen_action?.toLowerCase() === "seen")
        return "Seen";
    return item.resolution ? resolutionLabel(item.resolution) : "Closed";
}

/** One-line status text for an item row / detail pill. */
export function itemStatusText(
    item: Pick<TrackerItem, "state" | "awaiting" | "resolution" | "waiting_for"> &
        Partial<Pick<TrackerItem, "kind" | "chosen_action">>,
): string {
    if (needsUser(item)) return "Needs you";
    if (item.state === "closed") {
        const status = closedStatusLabel(item);
        return status === "Closed" ? status : `Closed · ${status}`;
    }
    if (item.awaiting === "agent") return item.waiting_for ? `Waiting for ${item.waiting_for}` : "With the agent";
    return "Open";
}

/**
 * True for a consent card: an item the journal filed for a chat or spawn request, carrying a
 * `matron://consent/...` link. It closes when the request is decided and cannot be reopened.
 */
export function isConsentItem(item: Pick<TrackerItem, "links" | "consent">): boolean {
    if (isDocAsk(item.consent)) return true;
    return (item.links ?? []).some((link) => typeof link?.url === "string" && link.url.startsWith("matron://consent/"));
}

/**
 * The spawn request id a consent item stands for, from its `matron://consent/spawn/<id>` link;
 * null for any other item (an agent-chat consent item included). Strict like the Apple client:
 * only the exact form the journal writes counts, with scheme and host compared case-insensitively
 * and the kind and id as written, so no query, fragment, trailing slash or extra segment. The
 * first well-formed link wins; the journal writes one.
 */
export function spawnConsentRequestId(item: Pick<TrackerItem, "links">): string | null {
    const prefix = "matron://consent/";
    for (const link of item.links ?? []) {
        const url = typeof link?.url === "string" ? link.url : "";
        if (url.slice(0, prefix.length).toLowerCase() !== prefix) continue;
        const match = /^spawn\/([^/?#]+)$/.exec(url.slice(prefix.length));
        if (match) return match[1];
    }
    return null;
}

/**
 * Resolutions offered for an item, primary first (client convention; the server accepts any).
 * A question can only be "answered" once the user has actually replied.
 */
export function availableResolutions(item: Pick<TrackerItem, "kind">, hasUserReply: boolean): TrackerResolution[] {
    switch (item.kind) {
        case "task":
            return ["done", "cancelled"];
        case "question":
            return hasUserReply ? ["answered", "cancelled"] : ["cancelled"];
        case "decision":
            return ["reversed", "decided", "cancelled"];
        // A notice is closed by its Seen button; the menu offers only Dismiss for one that is moot.
        case "notice":
            return ["cancelled"];
        default:
            return [];
    }
}

/** The action-menu verb for a resolution (imperative). */
export function resolveActionLabel(resolution: TrackerResolution): string {
    switch (resolution) {
        case "done":
            return "Mark done";
        case "answered":
            return "Mark answered";
        case "decided":
            return "Mark decided";
        case "reversed":
            return "Reverse";
        case "cancelled":
            return "Dismiss";
    }
}

/**
 * Centered "status" comment text, derived from the structured `meta.to`/`meta.from` transition —
 * NEVER the raw body (which may be privacy-elided). Returns null when the transition carries no
 * displayable change, so the caller can fall back to the body if one is present.
 */
export function statusRowText(
    comment: Pick<TrackerComment, "author" | "meta" | "attribution" | "contributor">,
): string | null {
    const to = comment.meta?.to;
    const from = comment.meta?.from;
    const who = commentAttribution(comment) ?? (comment.author === "user" ? "You" : "Agent");
    if (!to) return null;
    if (to.state === "closed") {
        return `${who} closed this${to.resolution ? ` as ${resolutionLabel(to.resolution).toLowerCase()}` : ""}`;
    }
    if (from?.state === "closed" && to.state === "open") {
        return `${who} reopened this`;
    }
    if (from && to.awaiting !== from.awaiting) {
        return to.awaiting === "agent" ? "Now with the agent" : "Needs you";
    }
    return null;
}

/** A mission's display label — its title, or `#num` when the title is blank/elided. */
export function missionLabel(mission: Pick<Mission, "title" | "num">): string {
    return mission.title?.trim() || `#${mission.num}`;
}

/** Human label for an item kind. */
export function kindLabel(kind: TrackerItemKind): string {
    switch (kind) {
        case "question":
            return "Question";
        case "task":
            return "Task";
        case "decision":
            return "Decision";
        case "notice":
            return "To read";
    }
}

/** Human label for a milestone kind. */
export function milestoneKindLabel(kind: TrackerMilestoneKind): string {
    return kind === "user_input" ? "Your input" : "Progress";
}

/**
 * Relative age for a timestamp ("just now", "5m ago", "3d ago", then a short date). Epoch ms;
 * `now` injectable for tests. Null/0/non-finite → "".
 */
export function formatRelativeTime(ms: number | null | undefined, now: number = Date.now()): string {
    if (ms == null || !Number.isFinite(ms) || ms <= 0) return "";
    const deltaSec = Math.max(0, Math.round((now - ms) / 1000));
    if (deltaSec < 45) return "just now";
    const min = Math.round(deltaSec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.round(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.round(hr / 24);
    if (day < 7) return `${day}d ago`;
    return dateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(new Date(ms));
}

/** Collapse newlines to spaces for a single-line row preview. */
export function oneLine(text: string): string {
    return snippetText(text);
}

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"];

/** Human-readable byte size. 0 → "0 B"; keeps one decimal above KB (e.g. "1.5 MB"). */
export function humanizeSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    let value = bytes;
    let unit = 0;
    while (value >= 1000 && unit < SIZE_UNITS.length - 1) {
        value /= 1000;
        unit += 1;
    }
    let rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
    // Rounding can reach 1000 (999,960 B → 1000 KB); roll over to the next unit.
    while (rounded >= 1000 && unit < SIZE_UNITS.length - 1) {
        value /= 1000;
        unit += 1;
        rounded = Math.round(value * 10) / 10;
    }
    return `${rounded} ${SIZE_UNITS[unit]}`;
}

/**
 * A filename split for middle truncation: `head` may be cut with an ellipsis, `tail` (the last few
 * characters of the stem and the extension) always shows, so "divider_4867x3071.png" narrows to
 * "divid…3071.png" rather than losing its extension.
 */
export function splitFilenameForMiddleTruncation(name: string): { head: string; tail: string } {
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 && name.length - dot <= 10 ? name.length - dot : 0;
    const cut = Math.max(0, name.length - extension - 4);
    return { head: name.slice(0, cut), tail: name.slice(cut) };
}

/**
 * A status line's byline: "Updated 12m ago by an agent" / "… by you", a week or more back
 * "Updated on <date> …". Null when the status carries no time; no "by" clause when the author is
 * unknown.
 */
export function statusByline(
    updatedAt: number | null | undefined,
    by: TrackerActor | null | undefined,
    now: number = Date.now(),
    contributor?: string | null,
): string | null {
    const when = formatRelativeTime(updatedAt, now);
    const name = contributor?.trim();
    // A contributor's status names them; the owner's next status clears the field.
    if (name)
        return when
            ? `Status by ${name} · updated ${when.endsWith(" ago") || when === "just now" ? when : `on ${when}`}`
            : `Status by ${name}`;
    if (!when) return null;
    const phrase = when === "just now" || when.endsWith(" ago") ? when : `on ${when}`;
    const who = by === "user" ? " by you" : by === "agent" ? " by an agent" : "";
    return `Updated ${phrase}${who}`;
}

/**
 * A mission's open items in the two groups its page shows: what waits on the user ("Needs you")
 * and everything else open ("Open tasks & decisions"), each in the journal's order.
 */
export function missionItemGroups<T extends Pick<TrackerItem, "state" | "awaiting">>(
    items: readonly T[],
): { needsYou: T[]; others: T[] } {
    const needsYou: T[] = [];
    const others: T[] = [];
    for (const item of items) {
        if (item.state !== "open") continue;
        (needsUser(item) ? needsYou : others).push(item);
    }
    return { needsYou, others };
}

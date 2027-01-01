/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { formatClockTime, formatShortDate } from "../../date-format";
import { formatMessageTime, messageTimeHasDate } from "../../room-sender";
import type { GoogleKind, GooglePerson } from "./google-api";
import { tapBusy, unknownOp, type Tap } from "./google-store";

/** The one step that gets past a problem, when there is one. */
export type Fix = "reconnect" | "connect" | "review" | "access" | "stop" | "copy" | "retry";
export interface Problem {
    text: string;
    fix?: Fix;
    /** Words that didn't go out, to keep. */
    unsent?: string;
}

const later = "Google sharing is temporarily unavailable. Try again.";
export const unavailable: Problem = { text: later, fix: "retry" };
const problems: Record<string, Problem> = {
    file_deleted: { text: "This Google Doc was deleted. Stop sharing to start a new round.", fix: "stop" },
    access_removed: { text: "Matron can’t open this Google Doc. Check access in Google and try again.", fix: "access" },
    changed_since: {
        text: "The Google Doc changed since you looked. Review the latest feedback first.",
        fix: "review",
    },
    stale_version: { text: "The draft changed. Look at the latest version first." },
    busy: { text: "A Google change is already in progress. Check again in a moment." },
    suggestions_pending: {
        text: "Someone’s suggestions are still open in Google. Accept or reject them there first.",
    },
    feedback_too_large: { text: "There’s too much feedback to show here. Open the Google Doc to read it." },
    unsafe_update: {
        text: "Matron can’t update this link safely. Review in Google Docs or start a new copy.",
        fix: "copy",
    },
    too_large: { text: "This Google Doc is too large to share or check safely." },
    unsupported_content: { text: "This draft has content Matron can’t copy safely." },
    rate_limited: { text: "Google sharing limit reached. Try again tomorrow." },
    needs_agent: { text: "Open the document’s chat to ask the agent." },
    already_shared: { text: "This document is already shared." },
    stop_first: { text: "Stop sharing the current Google Doc first.", fix: "stop" },
    send_again_first: { text: "Send the document once more, then agree." },
    not_found: { text: "This is no longer available." },
};

export function problemFor(code: string, company?: string, email?: string | null): Problem {
    switch (code) {
        case "sign_in_expired":
            return {
                text: company
                    ? `Google sign-in expired. Reconnect ${company}.`
                    : "Google sign-in didn’t finish. Connect again.",
                fix: company ? "reconnect" : "connect",
            };
        case "wrong_company":
            return { text: `Choose a Google account from ${company ?? "the right company"}.`, fix: "connect" };
        case "recipient_refused":
            return { text: email ? `Google couldn’t add ${email}.` : "Google couldn’t add this person." };
        case "outside_sharing_blocked":
            return { text: `${company ?? "This company"}’s Google account can’t share outside its company.` };
    }
    return problems[code] ?? { text: later };
}

/** A confirmation closed itself: what it was about isn't what is there now. */
export const movedText = "The document changed, so nothing was done. Look at it and try again.";

/** Why the words can't go out as written. */
export const wordsProblem = (code: string, company: string): Problem =>
    code === "too_large"
        ? { text: "This message is too long. Make it shorter." }
        : (checkProblem(code, company) ?? problemFor(code, company));

/** What a change says while it runs. */
export const progress = (tap: Tap | undefined, to: string) => (tap && tapBusy(tap) ? doing(tap, to) + "…" : undefined);

export function doing(tap: Tap, to = "Google Docs") {
    const { email } = tap.about ?? {};
    const kind: GoogleKind = tap.ops.find(({ state }) => state === "queued" || state === "claimed")?.kind ?? tap.kind;
    switch (kind) {
        case "create_and_share":
        case "new_copy":
            return "Making the Google Doc";
        case "set_access":
            return email ? `Adding ${email}` : "Saving who can open it";
        case "send_version":
            return `Sending to ${to}`;
        case "reply":
            return "Posting in Google Docs";
        case "agree":
            return "Saving the agreed version";
        case "stop":
            return "Stopping";
    }
    return "Connecting Google";
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** Whose invitations failed matters only on the Google Doc they were for. */
const about = ({ body, ops }: Tap, file?: string) =>
    !!file && [(body as { file_id?: string }).file_id, ...ops.map((op) => op.file_id)].includes(file);

/** How a finished or refused change went wrong, if it did, as told next to the Google Doc on screen. */
export function tapProblem(tap: Tap | undefined, company?: string, file?: string): Problem | undefined {
    if (!tap || tapBusy(tap) || unknownOp(tap)) return;
    const last = tap.refused?.code ?? tap.ops[0]?.error?.code;
    if (tap.kind === "agree" && last === "changed_since")
        return {
            text: "The Google Doc isn’t the same as the version you sent. Look at the feedback, or send it once more.",
            fix: "review",
        };
    // The journal has already been asked for the list again.
    if (tap.kind === "set_access" && last === "changed_since")
        return { text: "Who can open it changed on another device. This is the list now." };
    // Matron took its own access away, but a shared folder still lets somebody in.
    if (tap.kind === "stop" && last === "changed_since")
        return { text: "Someone can still open it, maybe through a shared Google folder.", fix: "access" };
    if (tap.refused) {
        const { code, email, retry } = tap.refused;
        return retry ? unavailable : problemFor(code, company, email);
    }
    const [first] = tap.ops;
    const failed = tap.ops.find(({ state }) => state !== "succeeded");
    if (tap.kind === "send_version" && first?.result?.published && failed && tap.ops.length > 1) {
        const unsent = tap.ops.filter((op) => op.kind === "reply" && op.state !== "succeeded");
        const note = tap.about?.note !== undefined && unsent.includes(tap.ops[tap.ops.length - 1]);
        const left = unsent.length - Number(note);
        const replies = left > 0 && ` ${left} ${plural(left, "reply still needs", "replies still need")} to be sent.`;
        return {
            text: "The new version was sent." + (replies || "") + (note ? " The note wasn’t sent." : ""),
            ...(replies && { fix: "review" }),
            ...(note && { unsent: tap.about?.note }),
        };
    }
    const missed = tap.ops.flatMap(({ result }) => result?.not_added ?? []);
    if (missed.length)
        return about(tap, file)
            ? { text: missed.map(({ code, email }) => problemFor(code, company, email).text).join(" ") }
            : undefined;
    if (failed) {
        if (tap.kind === "agree" && failed.result?.view_only_complete === false)
            return { text: "Agreement wasn’t saved. Check who can open the Google Doc.", fix: "access" };
        return problemFor(failed.error?.code ?? "failed", company, failed.error?.email);
    }
    const outside = tap.ops.reduce((sum, { result }) => sum + (result?.external_people ?? 0), 0);
    if (outside)
        return {
            text: `${outside} ${plural(outside, "person", "people")} added in Google can still open it.`,
        };
}

/** The people Google wouldn't add, with what each was going to be allowed, for another try. */
export function missedPeople(tap: Tap | undefined, file: string): GooglePerson[] {
    if (!tap || tapBusy(tap) || !about(tap, file)) return [];
    const { people = [] } = tap.body as { people?: GooglePerson[] };
    const missed = tap.ops.flatMap(({ result }) => result?.not_added ?? []);
    return people.filter(({ email }) => missed.some((entry) => entry.email === email));
}

/** Why a version can't be agreed yet, as the journal tells it before anyone tries. */
export const agreeBlocked = (code: string) =>
    ({
        feedback_too_large: "There’s too much feedback to check here.",
        send_again_first: "Send the document once more first.",
        suggestions_pending: problems.suggestions_pending.text,
    })[code] ?? "The Google Doc isn’t the same as your text. Send it first.";

/** A read of the Google Doc that didn't finish. Asking again changes nothing in Google. */
export function checkProblem(code: string | null | undefined, company?: string): Problem | undefined {
    if (!code) return;
    if (code === "access_removed") return { text: "Access changed in Google. Check who can open it.", fix: "access" };
    const problem = code === "changed_since" ? unavailable : problemFor(code, company);
    return problem.text === later ? unavailable : problem;
}

/** When a text was written, as short as it can be said: the hour today, else the day. */
export const textTime = (at: number) =>
    !messageTimeHasDate(at)
        ? formatClockTime(at)
        : new Date(at).getFullYear() === new Date().getFullYear()
          ? formatShortDate(at)
          : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Two of them that differ, with the hour where they share a day; undefined where the words can't tell them apart. */
export function textTimes(mine: number, theirs: number | undefined): [string, string] | undefined {
    if (theirs === undefined) return;
    for (const say of [textTime, formatMessageTime]) {
        const said: [string, string] = [say(mine), say(theirs)];
        if (said[0] !== said[1]) return said;
    }
}

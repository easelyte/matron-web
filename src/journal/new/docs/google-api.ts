/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { isolated, oneLine, personName } from "./google-names";
import { dateTimeFormat, formatShortDate } from "../../date-format";
import { JournalApiError } from "../../api";
import type { ClientState } from "../../types";
import { docPath } from "./doc-request";

export type GoogleRole = "reader" | "commenter" | "writer";
export interface GooglePerson {
    email: string;
    role: GoogleRole;
}

export interface GoogleAccount {
    id: string;
    email: string;
    company: string;
    state: "connected" | "needs_sign_in" | "disconnected";
    app_id: string;
}

export interface GoogleAccounts {
    apps: { id: string; company: string }[];
    accounts: GoogleAccount[];
    unused_files: { link: string }[];
}

export type GoogleKind =
    | "connect_account"
    | "disconnect_account"
    | "create_and_share"
    | "new_copy"
    | "set_access"
    | "send_version"
    | "reply"
    | "agree"
    | "stop";

export interface GoogleOp {
    op_id: string;
    after_op_id: string | null;
    kind: GoogleKind;
    state: "queued" | "claimed" | "succeeded" | "partial" | "failed" | "expired";
    file_id: string | null;
    error: { code: string; retry_after_ms: number | null; email: string | null } | null;
    result: {
        published: boolean | null;
        not_added: { email: string; code: string }[];
        view_only_complete: boolean | null;
        external_people: number | null;
        posted_ids: string[];
    } | null;
    authorize_url: string | null;
}

export interface GoogleFile {
    file_id: string;
    format: "doc";
    account: GoogleAccount;
    link: string;
    people: GooglePerson[];
    anyone: GoogleRole | null;
    copied_version: number;
    state: "active" | "agreed" | "stopped";
    agreed_version: number | null;
    external_access?: { id: string; type: string; email: string | null; role: string }[];
}

/** A Google Doc of an earlier round whose access was never stopped. */
export type OlderFile = Omit<GoogleFile, "format" | "external_access">;

/** What a copy can be made as, in the order the choice shows them. */
export const FORMATS: Record<string, string> = { doc: "Doc", sheet: "Sheet", slides: "Slides" };

/** GET /docs/:id/google. `version` is null once the Matron document itself is gone. */
export interface GoogleDoc {
    version: number | null;
    formats: string[];
    file: GoogleFile | null;
    older_files?: OlderFile[];
    review_revision: number | null;
    shown_revision: number | null;
    counts: { comments: number; suggestions: number; edits: number };
    /** Those the owner hasn't been shown. Older journals leave it out, and the next. */
    unseen?: { comments: number; suggestions: number; edits: number };
    /** Why the version they have can't be agreed yet. */
    agree_blocked?: string | null;
    checked_at: number | null;
    check_error: string | null;
    /** They typed while the last version was going out: look, then send once more. */
    changed_while_sending?: boolean;
    new_round: boolean;
    op: GoogleOp | null;
}

/** Outside words. Every string in it is shown as plain text. */
export interface GooglePoint {
    id: string;
    kind: "comment" | "suggestion" | "edit";
    source_revision: string;
    author_label: string;
    quote: string | null;
    text: string;
    old_text: string | null;
    new_text: string | null;
    occurred_at: number;
    state: "new" | "seen" | "used" | "left" | "answered";
    used_version: number | null;
    can_use: boolean;
    /** It held characters nobody can see. They are gone from the words here. */
    hidden_removed?: boolean;
    /** Its words may hold suggestions nobody accepted in Google. Such an edit can't be used as it is. */
    may_include_suggestions?: boolean;
    google_url?: string | null;
    thread_id: string | null;
}

export interface GoogleDraft {
    id: string;
    point_id: string;
    text: string;
    revision: number;
    state: "draft" | "sent" | "discarded";
    prepared_version: number | null;
}

export interface GoogleFeedback {
    file_id: string;
    review_revision: number;
    shown_revision: number | null;
    points: GooglePoint[];
    check_error: string | null;
    changed_while_sending?: boolean;
    review: {
        id: string;
        base_version: number;
        prepared_version: number | null;
        point_ids: string[];
        used_ids: string[];
        state: "requested" | "ready" | "stale" | "sent" | "cancelled";
        /** What the prepared draft changes, in a few plain lines. Older journals leave it out. */
        changes?: string[];
    } | null;
    drafts: GoogleDraft[];
}

export interface GooglePreview {
    preview_sha256: string;
    account: { id: string; company: string; email: string };
    messages: { kind: "reply" | "note"; point_id: string | null; text: string }[];
    removed_edits: {
        point_id: string;
        author_label: string;
        section: string | null;
        old_text: string | null;
        new_text: string | null;
    }[];
    /** What changed since the version they have, in at most three lines. Older journals leave it out. */
    changes?: string[];
}

export interface GoogleVersion {
    version: number;
    title: string;
    updated_at: number;
    updated_by: string | null;
    by_name?: string | null;
    sent: { file_id: string; at: number; to: string }[];
    agreed: { file_id: string; at: number; to: string; pdf_url: string }[];
}

export { oneLine, personName };
export const googlePath = (docId: string) => docPath(docId) + "/google";
export const googleEnabled = (state: ClientState) => state.googleDocsEnabled === true;
export const errorCode = (failure: unknown) =>
    (failure instanceof JournalApiError && failure.code) || (failure instanceof JournalApiError ? "failed" : "offline");
/** Lost, refused by the network or a server fault: the same request may be sent again. */
export const mayRetry = (failure: unknown) =>
    !(failure instanceof JournalApiError) || failure.status === 0 || failure.status >= 500;

export const roles: Record<GoogleRole, string> = {
    reader: "Can view",
    commenter: "Can comment",
    writer: "Can edit",
};
export const validEmail = (value: string) => /^[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value) && value.length <= 254;

/** An account as Google and the owner's setup name it: words from outside, which can't turn the text around them. */
export const labelled = <T extends { company: string; email?: string }>(account: T): T => ({
    ...account,
    company: isolated(account.company),
    ...(account.email && { email: oneLine(account.email) }),
});

/** Which Google Doc, and who can open it. */
export const accessKey = (file?: OlderFile) => JSON.stringify([file?.file_id, file?.people, file?.anyone]);

/** Who has the Google Doc, as the line, the windows and the history name them. */
export function whoHas({ people }: Pick<GoogleFile, "people">) {
    const [only] = people;
    if (!only) return { name: "Google Doc", has: "has", to: "Google Docs" };
    if (people.length > 1) {
        const name = `${people.length} people`;
        return { name, has: "have", to: name };
    }
    const name = personName(only.email);
    return { name, has: "has", to: name, one: true };
}

/** Who a finished version went to. The journal says "Google Doc" when only the link was shared. */
export const withWhom = (word: string, joint: string, to: string) =>
    to === "Google Doc" ? word : `${word} ${joint} ${personName(to)}`;

export function openGoogle(link: string) {
    if (googleLink(link)) window.open(link, "_blank", "noopener,noreferrer");
}
export const googleLink = (link: string) => (link.startsWith("https://docs.google.com/") ? link : undefined);
export const shortLink = (link: string) => link.replace(/^https:\/\//, "").replace(/\/edit$/, "");

/** "Today", a weekday within the week, else "7 Nov". */
export function dayName(time: number, now = Date.now()) {
    const day = (value: number) => new Date(value).setHours(0, 0, 0, 0);
    const ago = Math.round((day(now) - day(time)) / 86_400_000);
    if (ago === 0) return "Today";
    return ago > 0 && ago < 7 ? dateTimeFormat(undefined, { weekday: "long" }).format(time) : formatShortDate(time);
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useMemo, useRef, useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import { whoHas, type GoogleFile, type GooglePreview } from "./google-api";
import { useAllSeen, useFeedback, usePreview } from "./google-feedback";
import type { GoogleStore } from "./google-store";
import { Name, ProblemNote } from "./google-ui";
import { checkProblem, problemFor, wordsProblem, type Fix } from "./google-words";

export const confirmClass = "mn_DocShare_picker mn_DocShare_sharePicker mn_Google_sheet mn_Google_confirm";
export type Fixes = Partial<Record<Fix, () => void>>;
/** The journal has no name for someone who typed straight into the Google Doc. */
export const nameless = "Edited in Google Docs";

/** The account that posts, and the words as they will read. All of it plain text. */
export function Outward({ preview, to }: { preview: GooglePreview; to: string }) {
    const { account, messages } = preview;
    if (!messages.length) return null;
    return (
        <div className="mn_Google_field mn_Google_outward">
            {messages.map(({ kind, point_id, text }) => (
                <div key={point_id ?? kind}>
                    <strong>{kind === "note" ? `Note to ${to}` : "Reply"}</strong>
                    <p>{text}</p>
                </div>
            ))}
            <small>
                {messages.length === 1 && messages[0].kind === "note" ? "The note appears" : "Replies appear"} in Google
                Docs as <bdi>{account.company}</bdi> ({account.email})
            </small>
        </div>
    );
}

function Removed({ edits, version }: { edits: GooglePreview["removed_edits"]; version: number }) {
    if (!edits.length) return null;
    return (
        <div className="mn_Google_field">
            <strong>Will be removed</strong>
            <ul>
                {edits.map(({ point_id, author_label, section, old_text, new_text }) =>
                    !old_text && !new_text ? (
                        <li key={point_id}>What was typed in Google Docs during the last send will be removed</li>
                    ) : (
                        <li key={point_id}>
                            {author_label === nameless ? (
                                "An edit"
                            ) : (
                                <>
                                    <Name>{author_label}</Name>’s edit
                                </>
                            )}
                            {section && ` in “${section}”`} isn’t in v{version} and will be removed:{" "}
                            {old_text && <del>{old_text}</del>} {new_text && <ins>{new_text}</ins>}
                        </li>
                    ),
                )}
            </ul>
        </div>
    );
}

/** Everything that goes out with one tap, exactly as it will read. */
export function GoogleSend({
    client,
    account,
    store,
    file,
    version,
    reviewed,
    review,
    fix,
    close,
    lost,
}: {
    client: MatronJournalClient;
    account: Session;
    store: GoogleStore;
    file: GoogleFile;
    version: number;
    reviewed: boolean;
    review: () => void;
    fix: Fixes;
    close: () => void;
    /** Its answer was lost: where the same request can be sent again. */
    lost: () => void;
}) {
    const [note, setNote] = useState("");
    const [sending, setSending] = useState(false);
    const [refused, setRefused] = useState<string>();
    const feedback = useFeedback(client, account, store, file.file_id);
    const { value } = feedback.state;
    const seen = useAllSeen(feedback, store, review);
    const prepared = value?.review?.state === "ready" && value.review.prepared_version === version;
    // The agent's draft and its replies are looked at once before they can go out.
    const unread = prepared && !reviewed;
    const openReview = useRef(review);
    openReview.current = review;
    useEffect(() => {
        if (unread) openReview.current();
    }, [unread]);
    const outgoing = useMemo(
        () =>
            seen.ready && value
                ? {
                      file_id: file.file_id,
                      version,
                      review_revision: value.review_revision,
                      replies: value.drafts
                          .filter(
                              (draft) =>
                                  draft.state === "draft" && draft.prepared_version === version && draft.text.trim(),
                          )
                          .map(({ id, revision }) => ({ id, revision })),
                      note: note.trim() || null,
                      reply: null,
                  }
                : undefined,
        [seen.ready, value, file.file_id, version, note],
    );
    const { preview, last, code, retry } = usePreview(store, unread ? undefined : outgoing, !!note.trim());
    const { to } = whoHas(file);
    const shown = preview ?? last;
    const replies = outgoing?.replies.length ?? 0;

    async function send() {
        if (!outgoing || !preview || sending) return;
        const { file_id, review_revision, replies } = outgoing;
        setSending(true);
        const sent = await store.tap("doc", {
            kind: "send_version",
            path: store.path + "/send",
            method: "POST",
            about: { version, ...(outgoing.note && { note: outgoing.note }) },
            body: {
                file_id,
                version,
                review_revision,
                replies,
                note: outgoing.note,
                preview_sha256: preview.preview_sha256,
            },
        });
        setSending(false);
        const failed = sent ? undefined : store.snapshot().doc?.refused;
        if (failed?.retry) return lost();
        if (sent || !failed) return close();
        store.dismiss("doc");
        if (failed.code === "changed_since") return review();
        setRefused(failed.code);
        retry();
    }

    const problem = seen.code
        ? checkProblem(seen.code, file.account.company)
        : refused
          ? problemFor(refused, file.account.company)
          : code && wordsProblem(code, file.account.company);
    return (
        <Sheet
            confirmation
            className={confirmClass}
            title={`Send v${version} to ${to}?`}
            busy={sending}
            onClose={close}
            footer={
                <>
                    <PillButton variant="outline" disabled={sending} onClick={close}>
                        Cancel
                    </PillButton>
                    <PillButton disabled={!preview || sending} onClick={() => void send()}>
                        {sendLabel(version, replies)}
                    </PillButton>
                </>
            }
        >
            <div className="mn_Google_fields">
                <p className="mn_SheetText">
                    {file.people.length > 1
                        ? "Same link. They see the new version in the same Google Doc."
                        : `Same link. ${file.people.length ? to : "Everyone with it"} sees the new version in the same Google Doc.`}
                </p>
                {!!shown?.changes?.length && (
                    <div className="mn_Google_field">
                        <strong>Changes since v{file.copied_version}</strong>
                        <ul>
                            {shown.changes.map((change, index) => (
                                <li key={index}>{change}</li>
                            ))}
                        </ul>
                    </div>
                )}
                {shown && <Removed edits={shown.removed_edits} version={version} />}
                <details>
                    <summary>Add a note</summary>
                    <textarea
                        aria-label={`Note to ${to}`}
                        rows={2}
                        maxLength={2048}
                        value={note}
                        disabled={sending}
                        onChange={(event) => {
                            setRefused(undefined);
                            setNote(event.target.value);
                        }}
                    />
                </details>
                {shown && <Outward preview={shown} to={to} />}
                {problem ? (
                    <ProblemNote
                        problem={problem}
                        fix={{
                            ...fix,
                            retry: () => {
                                setRefused(undefined);
                                if (seen.code) seen.retry();
                                else retry();
                            },
                        }}
                    />
                ) : (
                    !preview && (
                        <p className="mn_Google_status" role="status">
                            {shown ? "Checking the words…" : "Checking the Google Doc…"}
                        </p>
                    )
                )}
            </div>
        </Sheet>
    );
}

export const sendLabel = (version: number, replies: number) =>
    `Send v${version}${replies ? ` and ${replies} ${replies === 1 ? "reply" : "replies"}` : ""}`;

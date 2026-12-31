/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useMemo, useRef, useState } from "react";
import { whoHas, type GoogleFile, type GooglePreview } from "./google-api";
import { useAllSeen, useFeedback, usePreview, useVersionTime } from "./google-feedback";
import { tapHeld, type GoogleStore, type OwnTap } from "./google-store";
import { Confirm, Name, type Fixes } from "./google-ui";
import { checkProblem, problemFor, textTime, wordsProblem } from "./google-words";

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
                Docs as {account.company} (<bdi>{account.email}</bdi>)
            </small>
        </div>
    );
}

function Removed({ edits }: { edits: GooglePreview["removed_edits"] }) {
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
                            {section && ` in “${section}”`} isn’t in your text and will be removed:{" "}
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
    store,
    tap,
    file,
    version,
    reviewed,
    review,
    fix,
    close,
}: {
    store: GoogleStore;
    tap: OwnTap;
    file: GoogleFile;
    version: number;
    reviewed: boolean;
    review: () => void;
    fix: Fixes;
    close: () => void;
}) {
    const [note, setNote] = useState("");
    const sending = !!tap.own?.sending;
    /** It got no answer: everything stays as it was sent, and only that goes out again. */
    const held = tapHeld(tap.own);
    const [refused, setRefused] = useState<string>();
    const feedback = useFeedback(store, file.file_id);
    const { value } = feedback.state;
    const seen = useAllSeen(feedback, store, review, held);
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
    const since = useVersionTime(store, !!shown?.changes?.length)(file.copied_version);
    const replies = outgoing?.replies.length ?? 0;

    async function send() {
        if (!held && (!outgoing || !preview)) return;
        const sent = await tap.send({
            kind: "send_version",
            about: outgoing?.note ? { note: outgoing.note } : undefined,
            body: { ...outgoing, reply: undefined, preview_sha256: preview?.preview_sha256 },
        });
        if (!sent || sent.refused?.retry) return;
        if (!sent.refused) return close();
        store.dismiss("doc");
        if (sent.refused.code === "changed_since") return review();
        setRefused(sent.refused.code);
        retry();
    }

    const { company } = file.account;
    const problem = seen.code
        ? checkProblem(seen.code, company)
        : refused
          ? problemFor(refused, company)
          : code
            ? wordsProblem(code, company)
            : undefined;
    return (
        <Confirm
            title={`Send your text to ${to}?`}
            action={sendLabel(replies)}
            ready={!!preview}
            waiting={shown && "Checking the words…"}
            run={send}
            close={close}
            tap={tap}
            store={store}
            problem={problem}
            fix={fix}
            retry={() => {
                setRefused(undefined);
                if (seen.code) seen.retry();
                else retry();
            }}
        >
            <p className="mn_SheetText">
                {file.people.length > 1
                    ? "Same link. They see the new version in the same Google Doc."
                    : `Same link. ${file.people.length ? to : "Everyone with it"} sees the new version in the same Google Doc.`}
            </p>
            {!!shown?.changes?.length && (
                <div className="mn_Google_field">
                    <strong>Changes since {since ? textTime(since) : "the last version sent"}</strong>
                    <ul>
                        {shown.changes.map((change, index) => (
                            <li key={index}>{change}</li>
                        ))}
                    </ul>
                </div>
            )}
            {shown && <Removed edits={shown.removed_edits} />}
            <details>
                <summary>Add a note</summary>
                <textarea
                    aria-label={`Note to ${to}`}
                    rows={2}
                    maxLength={2048}
                    value={note}
                    disabled={sending || held}
                    onChange={(event) => {
                        setRefused(undefined);
                        setNote(event.target.value);
                    }}
                />
            </details>
            {shown && <Outward preview={shown} to={to} />}
        </Confirm>
    );
}

export const sendLabel = (replies: number) =>
    replies ? `Send with ${replies} ${replies === 1 ? "reply" : "replies"}` : "Send";

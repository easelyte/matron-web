/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useRef, useState } from "react";
import type { GoogleDraft, GoogleFile } from "./google-api";
import { useGoogleWrite, usePreview } from "./google-feedback";
import type { GoogleStore } from "./google-store";
import { Answer, ProblemNote, TextAction } from "./google-ui";
import { wordsProblem } from "./google-words";

const MAX = 2048;

/** A reply of its own, posted with one tap once its exact words are on screen. */
export function ReplyBox({
    store,
    file,
    point,
    initial = "",
    revision,
    disabled,
}: {
    store: GoogleStore;
    file: GoogleFile;
    point: string;
    /** The agent's words, when their own send didn't take them along. */
    initial?: string;
    revision: number;
    disabled: boolean;
}) {
    const [text, setText] = useState(store.replies.get(point) ?? initial);
    const words = text.trim();
    const { preview, code, retry } = usePreview(
        store,
        words
            ? {
                  file_id: file.file_id,
                  version: null,
                  review_revision: revision,
                  replies: [],
                  note: null,
                  reply: { point_id: point, text: words },
              }
            : undefined,
        true,
    );
    const from = preview?.account ?? file.account;
    const goesOut = preview?.messages[0]?.text;
    return (
        <div className="mn_Google_draft">
            <label>
                <small>Your reply</small>
                <textarea
                    rows={2}
                    autoFocus
                    maxLength={MAX}
                    value={text}
                    disabled={disabled}
                    onChange={(event) => {
                        setText(event.target.value);
                        store.replies.set(point, event.target.value);
                    }}
                />
            </label>
            {goesOut !== undefined && goesOut !== words && (
                <p>
                    <strong>Goes out as:</strong> {goesOut}
                </p>
            )}
            <small>
                Replies appear in Google Docs as {from.company} (<bdi>{from.email}</bdi>)
            </small>
            {code && <ProblemNote problem={wordsProblem(code, file.account.company)} fix={{ retry }} />}
            <div className="mn_DocShare_actions">
                <Answer
                    disabled={disabled || !preview}
                    onClick={() =>
                        void store.tap("doc", {
                            kind: "reply",
                            body: {
                                file_id: file.file_id,
                                point_id: point,
                                text: words,
                                preview_sha256: preview!.preview_sha256,
                            },
                        })
                    }
                >
                    Send reply
                </Answer>
            </div>
        </div>
    );
}

/** The agent's draft of a reply. Every change is kept before Send can take it along. */
export function DraftReply({
    store,
    draft,
    disabled,
    unsaved,
    saved,
}: {
    store: GoogleStore;
    draft: GoogleDraft;
    disabled: boolean;
    /** Its words as typed, until the journal has them. */
    unsaved: (id: string, text?: string) => void;
    saved: () => void;
}) {
    const { writes, run } = useGoogleWrite(store);
    const [text, setText] = useState(store.replies.get(draft.id) ?? draft.text);
    const typed = useRef(text);
    const known = useRef(draft);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    if (draft.revision > known.current.revision) {
        // Changed on another device while nothing was being typed here.
        if (typed.current === known.current.text && draft.text !== typed.current) {
            typed.current = draft.text;
            setText(draft.text);
        }
        known.current = draft;
    }
    const name = "save" + draft.id;
    const write = writes[name] ?? {};
    async function save() {
        clearTimeout(timer.current);
        // Words whose answer was lost go out again as they were, before any newer ones.
        if (!store.writes.has(name) && typed.current === known.current.text) return done(typed.current);
        const saving = await run<{ draft: GoogleDraft }>(
            name,
            `/drafts/${encodeURIComponent(draft.id)}`,
            { revision: known.current.revision, text: typed.current },
            "PUT",
        );
        if (!saving) return;
        known.current = saving.answer.draft;
        if (typed.current !== (saving.body as { text: string }).text) return void save();
        done(typed.current);
        saved();
    }
    function done(sent: string) {
        if (typed.current !== sent) return;
        store.replies.delete(draft.id);
        unsaved(draft.id);
    }
    const last = useRef(save);
    last.current = save;
    useEffect(() => {
        // Typed before this window was closed and not kept yet.
        if (typed.current !== known.current.text) {
            unsaved(draft.id, typed.current);
            void last.current();
        }
        return () => {
            clearTimeout(timer.current);
            if (typed.current !== known.current.text) void last.current();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <label className="mn_Google_draft">
            <small>Draft reply</small>
            <textarea
                rows={2}
                maxLength={MAX}
                value={text}
                disabled={disabled}
                onChange={(event) => {
                    const next = event.target.value;
                    typed.current = next;
                    setText(next);
                    store.replies.set(draft.id, next);
                    unsaved(draft.id, next);
                    clearTimeout(timer.current);
                    // An empty reply is thrown away, so that waits until the owner moves on.
                    if (next.trim()) timer.current = setTimeout(() => void save(), 600);
                }}
                onBlur={() => void save()}
            />
            {write.code && (
                <small role="alert">
                    {write.code === "changed_since" ? "This reply changed somewhere else." : "Not saved."}{" "}
                    <TextAction
                        onClick={() => {
                            if (write.code !== "changed_since") return void save();
                            typed.current = known.current.text;
                            setText(typed.current);
                            done(typed.current);
                            saved();
                        }}
                    >
                        {write.code === "changed_since" ? "Show it" : "Retry"}
                    </TextAction>
                </small>
            )}
        </label>
    );
}

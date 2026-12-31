/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import type { MatronJournalClient } from "../../client";
import { formatClockTime } from "../../date-format";
import { KebabIcon } from "../../icons";
import { composer } from "./composer";
import type { ChatDocs } from "./context";
import { openGoogle, whoHas, type GoogleDoc, type GoogleFile } from "./google-api";
import { returnedDoc } from "./google-return";
import { tapBusy, tapHeld, useGoogleDoc } from "./google-store";
import { useGoogleWrite, useVersions } from "./google-feedback";
import { CopyButton, MenuButton, Name, ProblemNote, TextAction, UnknownNote } from "./google-ui";
import {
    agreeBlocked,
    checkProblem,
    movedText,
    problemFor,
    progress,
    tapProblem,
    textTime,
    textTimes,
} from "./google-words";
import { fixes, GoogleDialogs, type Dialog } from "./GoogleDialogs";
import { GoogleHistory } from "./GoogleVersions";
import type { DocSummary } from "./source";

const count = (amount: number, word: string) => (amount ? [`${amount} ${word}${amount === 1 ? "" : "s"}`] : []);
const counted = ({ comments, suggestions, edits }: GoogleDoc["counts"]) =>
    [...count(comments, "comment"), ...count(suggestions, "suggestion"), ...count(edits, "edit")].join(", ");
/** What the client said that the owner hasn't been shown yet. Older journals only say whether all of it was. */
const outstanding = ({ unseen, counts, shown_revision, review_revision }: GoogleDoc) =>
    unseen ? counted(unseen) : shown_revision === review_revision ? "" : counted(counts);
/** Something was typed during a send that nobody has looked at. */
const lookFirst = ({ shown_revision, review_revision }: GoogleDoc) => shown_revision !== review_revision;
/** Sending has to wait for these; anything else is checked again when Send opens. */
const blocked = ["feedback_too_large", "file_deleted", "access_removed", "unsafe_update"];

/** True once something has taken a moment: an unshared document answers at once and shows nothing. */
function useSlow(waiting: boolean) {
    const [slow, setSlow] = useState(false);
    useEffect(() => {
        if (!waiting) return;
        const timer = setTimeout(() => setSlow(true), 1000);
        return () => {
            clearTimeout(timer);
            setSlow(false);
        };
    }, [waiting]);
    return waiting && slow;
}

/** The line under the version: who has which version in Google, and the one thing to do next. */
export default function GoogleLine({
    client,
    docs,
    summary,
    host,
    shareSlot,
    onHistory,
}: {
    client: MatronJournalClient;
    docs: ChatDocs;
    summary: DocSummary;
    host?: RefObject<HTMLElement | null>;
    shareSlot: HTMLElement | null;
    onHistory: (history?: { open: () => void }) => void;
}) {
    const { store, state } = useGoogleDoc(client, docs.account, summary.id);
    const { value, doc: tap } = state;
    const [dialog, setDialog] = useState<Dialog | undefined>(() =>
        returnedDoc()?.doc === summary.id ? "share" : undefined,
    );
    const [moved, setMoved] = useState(false);
    const [history, showHistory] = useState(false);
    const { writes, run, clear } = useGoogleWrite(store);
    const action = useRef<HTMLButtonElement>(null);
    const more = useRef<HTMLSpanElement>(null);
    const file = value?.file ?? undefined;
    const known = !!file;
    useEffect(() => {
        onHistory(known ? { open: () => showHistory(true) } : undefined);
    }, [known, onHistory]);
    useEffect(() => () => onHistory(undefined), [onHistory]);

    const current = file && file.state !== "stopped" && !value?.new_round ? file : undefined;
    const show = (next?: Dialog) => {
        setMoved(false);
        setDialog(next);
    };
    /** To the chat's message box, where the owner and the agent work on the draft. */
    const edit = () => {
        flushSync(() => {
            show();
            docs.setReading(false);
        });
        composer(host)?.focus();
    };
    const slow = useSlow(!value && !state.failed);
    const busy = tapBusy(tap) || !!state.behind;
    const parked = tapHeld(tap);
    const who = whoHas(current ?? { people: [] });
    const head = Math.max(summary.version, value?.version ?? 0);
    const company = current?.account.company;
    const { versions } =
        useVersions(store, !!current && (current.state === "agreed" || head > current.copied_version)).state.value ??
        {};
    const writtenAt = (version: number) => versions?.find((entry) => entry.version === version)?.updated_at;
    const running = progress(tap, who.to) ?? (state.behind || slow ? "Checking the Google Doc…" : undefined);
    const expired = current?.account.state === "needs_sign_in" && current.state === "active";

    function button(label: string, onClick: () => void, attention = false) {
        return (
            <button
                ref={action}
                type="button"
                className={attention ? "mn_DocsAction mn_Google_attention" : "mn_DocsAction"}
                disabled={busy || parked || writes.draft?.busy}
                onClick={onClick}
            >
                {label}
            </button>
        );
    }
    async function newDraft(file?: GoogleFile) {
        const started = await run("draft", file && "/new-draft", file && { file_id: file.file_id, base_version: head });
        if (!started) return;
        store.restart();
        edit();
    }
    // Its answer was lost, and the document says it went through.
    const begun = !!value?.new_round && !state.stale && !!writes.draft?.retry;
    const complete = useRef(edit);
    complete.current = edit;
    useEffect(() => {
        if (!begun) return;
        store.writes.delete("draft");
        clear("draft");
        // React is still finishing the render that showed it.
        queueMicrotask(() => complete.current());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [begun, store]);

    let status: ReactNode, next: ReactNode;
    if (current && value) {
        const has = current.copied_version;
        const waiting = outstanding(value);
        const newer = head > has;
        const name = <Name>{who.name}</Name>;
        const whose = who.one ? <>{name}’s</> : current.people.length ? "their" : "the";
        const times = textTimes(writtenAt(head) ?? summary.updated_at, writtenAt(has));
        const apart = times ? (
            <>
                Your text {times[0]}, {whose} copy {times[1]}
            </>
        ) : (
            <>Your text is newer than {whose} copy</>
        );
        next = <CopyButton key={current.link} text={current.link} label="Copy link" quiet />;
        status = (
            <>
                {name} {who.has} the latest version
            </>
        );
        if (current.state === "agreed") {
            const { at } =
                versions?.flatMap(({ agreed }) => agreed).find(({ file_id }) => file_id === current.file_id) ?? {};
            status = `Agreed${at ? ` ${textTime(at)}` : ""} · PDF saved`;
            next = button("Start a new draft", () => void newDraft(current));
        } else if (value.changed_while_sending) {
            const look = lookFirst(value);
            status = (
                <>
                    <strong>{who.one ? name : "Someone"} typed while the last version was being sent</strong>
                    <small>{look ? "Look at that first" : "Send it once more"}</small>
                </>
            );
            next = look
                ? button("Review", () => show("review"), true)
                : !blocked.includes(value.check_error ?? "") && button("Send", () => show("send"), true);
        } else if (waiting && newer) {
            status = (
                <>
                    <strong>
                        {current.people.length ? name : "New feedback"}
                        {current.people.length > 0 && " replied"}, look at that first
                    </strong>
                    <small>{apart}</small>
                </>
            );
            next = button("Review", () => show("review"), true);
        } else if (waiting) {
            status = (
                <>
                    {name}: {waiting}
                </>
            );
            next = button("Review", () => show("review"), true);
        } else if (newer) {
            status = apart;
            if (!blocked.includes(value.check_error ?? "")) next = button("Send", () => show("send"), true);
        }
    }
    const old = current?.state === "active" && (value?.check_error || state.stale) && value?.checked_at;
    // Agreeing fixes the words both sides have, so nothing may still be open in Google.
    const blockedBy = value?.agree_blocked;
    const unsettled = blockedBy
        ? agreeBlocked(blockedBy)
        : blockedBy === null
          ? undefined
          : value?.counts.suggestions
            ? agreeBlocked("suggestions_pending")
            : value?.counts.edits
              ? "Use or leave the edits first."
              : undefined;
    const unread = value && (outstanding(value) || (value.changed_while_sending && lookFirst(value)));
    /** Why it can't be agreed now: whatever turns the entry off says so under it. */
    const notYet =
        busy || parked
            ? "Another change isn’t finished yet."
            : expired
              ? "Reconnect Google first."
              : [value?.check_error, blockedBy].includes("feedback_too_large")
                ? agreeBlocked("feedback_too_large")
                : value?.check_error
                  ? "The Google Doc couldn’t be checked."
                  : unread
                    ? "Look at the new feedback first."
                    : value?.changed_while_sending
                      ? agreeBlocked("send_again_first")
                      : current?.copied_version !== head
                        ? "Send your text first."
                        : unsettled;
    const active = current?.state === "active";

    const problem =
        tapProblem(tap, company, current?.file_id) ??
        (writes.draft?.code
            ? { ...problemFor(writes.draft.code, company), ...(writes.draft.retry && { fix: "retry" as const }) }
            : undefined) ??
        (expired
            ? checkProblem("sign_in_expired", company)
            : active
              ? checkProblem(value?.check_error, company)
              : undefined) ??
        (!value && state.failed
            ? { text: "Couldn’t check Google sharing. Try again.", fix: "retry" as const }
            : undefined);
    const fromTap = !!tapProblem(tap, company, current?.file_id);
    const retry = () => {
        if (fromTap) void store.retry("doc");
        else if (writes.draft?.code) void newDraft();
        else store.refresh();
    };
    const notes = problem || parked || moved;
    return (
        <>
            {shareSlot &&
                value &&
                createPortal(<TextAction onClick={() => show("share")}>Share</TextAction>, shareSlot)}
            {(current || running) && (
                <div className="mn_DocShare_bar mn_Google_row">
                    <span role="status">
                        {running ?? status}
                        {!running && old && <small>Last checked {formatClockTime(old)}</small>}
                    </span>
                    {current && (
                        <span className="mn_DocShare_actions" ref={more}>
                            {!running && next}
                            <MenuButton
                                label="More Google sharing options"
                                className="mn_DocsAction mn_Google_more"
                                items={[
                                    { label: "Open in Google Docs", onSelect: () => openGoogle(current.link) },
                                    ...(docs.editClient
                                        ? [{ label: "Google version history", onSelect: () => showHistory(true) }]
                                        : []),
                                    ...(value && (value.review_revision || counted(value.counts))
                                        ? [{ label: "See feedback", onSelect: () => show("review") }]
                                        : []),
                                    ...(active && blockedBy === "changed_since" && current.copied_version === head
                                        ? [
                                              {
                                                  label: "Send again",
                                                  disabled: busy || parked,
                                                  onSelect: () => show("send"),
                                              },
                                          ]
                                        : []),
                                    ...(active
                                        ? [
                                              { label: "Change who can open it", onSelect: () => show("access") },
                                              {
                                                  label: "Mark as agreed",
                                                  note: notYet,
                                                  disabled: !!notYet,
                                                  onSelect: () => show("agree"),
                                              },
                                          ]
                                        : []),
                                    {
                                        label: "Stop sharing",
                                        destructive: true,
                                        separated: true,
                                        disabled: parked,
                                        onSelect: () => show("stop"),
                                    },
                                ]}
                            >
                                <KebabIcon aria-hidden />
                            </MenuButton>
                        </span>
                    )}
                </div>
            )}
            {docs.editClient && file && !current && (
                <div className="mn_DocShare_bar">
                    <TextAction onClick={() => showHistory(true)}>Google version history</TextAction>
                </div>
            )}
            {notes && (
                <div className="mn_Google_notes">
                    {tap && parked && <UnknownNote tap={tap} slot="doc" store={store} />}
                    {moved && <ProblemNote problem={{ text: movedText }} dismiss={() => setMoved(false)} />}
                    {problem && (
                        <ProblemNote
                            problem={problem}
                            fix={{ ...fixes(show), retry }}
                            dismiss={
                                fromTap
                                    ? () => store.dismiss("doc")
                                    : writes.draft?.code
                                      ? () => clear("draft")
                                      : undefined
                            }
                        />
                    )}
                </div>
            )}
            <GoogleDialogs
                store={store}
                title={summary.title}
                version={head}
                file={current}
                tabs={!!docs.shareClient}
                dialog={dialog}
                show={show}
                moved={() => {
                    setDialog(undefined);
                    setMoved(true);
                }}
                edit={edit}
                // The panel over the chat isn't a dialog, so nothing else hands the keyboard back.
                reviewClosed={() => (action.current ?? more.current?.querySelector("button"))?.focus()}
            />
            {history && (
                <GoogleHistory
                    store={store}
                    title={summary.title}
                    agent={docs.agent}
                    close={() => showHistory(false)}
                />
            )}
        </>
    );
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState } from "react";
import { JournalApi } from "../../api";
import { CheckIcon } from "../../icons";
import { formatMessageTime } from "../../room-sender";
import { Sheet } from "../primitives/primitives";
import { dayName, oneLine, whoHas, withWhom, type GoogleFile, type OlderFile } from "./google-api";
import { personName } from "./google-names";
import { useAllSeen, useFeedback, useVersions, useVersionTime } from "./google-feedback";
import { tapHeld, type GoogleStore, type OwnTap } from "./google-store";
import { Confirm, ProblemNote, TextAction, type Fixes } from "./google-ui";
import { checkProblem, textTime, tapProblem } from "./google-words";
import { saveFile } from "./save-file";

/** Sends what a window asked about, which closes once the journal has it and says why if it hasn't. */
async function confirm(tap: OwnTap, request: Parameters<OwnTap["send"]>[0], done: () => void) {
    const sent = await tap.send(request);
    if (sent && !sent.refused) done();
}

export function GoogleAgree({
    store,
    tap,
    file,
    review,
    fix,
    close,
}: {
    tap: OwnTap;
    store: GoogleStore;
    file: GoogleFile;
    review: () => void;
    fix: Fixes;
    close: () => void;
}) {
    const [viewOnly, setViewOnly] = useState(true);
    const feedback = useFeedback(store, file.file_id);
    const seen = useAllSeen(feedback, store, review, tapHeld(tap.own));
    const version = file.copied_version;
    const { to } = whoHas(file);
    const at = useVersionTime(store)(version);
    const send = () =>
        confirm(
            tap,
            {
                kind: "agree",
                body: {
                    file_id: file.file_id,
                    version,
                    review_revision: feedback.state.value?.review_revision,
                    view_only: viewOnly,
                },
            },
            close,
        );
    return (
        <Confirm
            title="Mark as agreed?"
            action="Mark as agreed"
            ready={seen.ready}
            run={send}
            close={close}
            tap={tap}
            store={store}
            problem={checkProblem(seen.code, file.account.company)}
            fix={fix}
            retry={seen.retry}
        >
            <p className="mn_SheetText">
                Matron keeps a PDF of {at ? `your text from ${textTime(at)}` : "this text"} and stops updating the
                Google Doc. Later changes get a new link.
            </p>
            <label className="mn_Google_choice">
                <input
                    type="checkbox"
                    checked={viewOnly}
                    // What was sent stays on screen until its outcome is known.
                    disabled={!!tap.own?.sending || tapHeld(tap.own)}
                    onChange={(event) => setViewOnly(event.target.checked)}
                />
                {file.people.length === 1 ? to : "Everyone"} can only view it from now on
            </label>
        </Confirm>
    );
}

/** Ends access. A new copy starts here too: the current link has to stop first. */
export function GoogleStop({
    store,
    tap,
    file,
    copy,
    deleted,
    before,
    close,
    stopped,
}: {
    store: GoogleStore;
    tap: OwnTap;
    file: OlderFile;
    copy?: boolean;
    /** The Matron document is gone. */
    deleted?: boolean;
    /** The title of a document that is deleted after this. */
    before?: string;
    close: () => void;
    stopped: () => void;
}) {
    const { to } = whoHas(file);
    const several = file.people.length !== 1;
    const names = file.people.length > 3 ? [to] : file.people.map(({ email }) => personName(email));
    if (names.length && file.anyone) names.push("everyone with the link");
    const who = names.join(", ").replace(/, (?!.*, )/, " and ") || "Everyone with the link";
    return (
        <Confirm
            title={
                before
                    ? "Stop sharing on Google first"
                    : copy
                      ? "Start a new copy?"
                      : several
                        ? "Stop sharing?"
                        : `Stop sharing with ${to}?`
            }
            action="Stop sharing"
            danger
            run={() => confirm(tap, { kind: "stop", body: { file_id: file.file_id } }, stopped)}
            close={close}
            tap={tap}
            store={store}
            // Google's answer comes after the journal's: only then can the document go.
            ready={!before || !tap.own?.ops.length || !!tapProblem(tap.own)}
            waiting="Stopping…"
            // One window with the question that comes next.
            className={before && "mn_DocsConfirm"}
        >
            {deleted && <p className="mn_SheetText">This draft was deleted. Stop sharing its Google Doc.</p>}
            <p className="mn_SheetText">
                {before
                    ? `${who} can still open “${before}” in Google Docs. Stop sharing it there, then you can delete it here.`
                    : copy
                      ? "A new copy has a new link. Feedback stays on this Google Doc. Stop sharing this one first."
                      : `${file.people.length ? to : "People with the link"} will lose access to the Google Doc.`}
            </p>
        </Confirm>
    );
}

export function GoogleHistory({
    store,
    title,
    agent,
    close,
}: {
    store: GoogleStore;
    title: string;
    agent: string;
    close: () => void;
}) {
    const { client, account } = store;
    const { state, refresh } = useVersions(store);
    const [pdf, setPdf] = useState<{ url: string; failed?: boolean }>();
    async function save(url: string, at: number) {
        setPdf({ url });
        try {
            // The link needs the sign-in the browser wouldn't send, so it can't be a plain anchor.
            const { body } = await new JournalApi(account.serverUrl, account.token).request(url, { cache: "no-store" });
            if (client.getSnapshot().session !== account) return;
            // The browser replaces what a file name can't hold.
            saveFile(
                new Blob([body], { type: "application/pdf" }),
                `${oneLine(title).slice(0, 60)} agreed ${new Date(at).toLocaleDateString("sv")}.pdf`,
            );
            setPdf(undefined);
        } catch {
            setPdf({ url, failed: true });
        }
    }
    const versions = state.value?.versions;
    const editing = client.getSnapshot().docsEditEnabled;
    return (
        <Sheet
            confirmation
            className="mn_DocShare_picker mn_DocShare_sharePicker mn_Google_sheet mn_Google_history"
            title={editing ? "Google version history" : "Version history"}
            onClose={close}
        >
            <p className="mn_SheetText">{title}</p>
            {versions ? (
                <ol>
                    {versions.map(({ version, updated_at, updated_by, by_name, sent, agreed }) => {
                        const author =
                            updated_by === null
                                ? undefined
                                : (editing && by_name) ||
                                  (updated_by === "user"
                                      ? "You"
                                      : updated_by === "agent" || !editing
                                        ? agent
                                        : undefined);
                        const [kept] = agreed;
                        const [last] = sent;
                        return (
                            <li key={version} className="mn_DocShare_contact">
                                <span>
                                    <strong>{author ?? "Edited earlier"}</strong>
                                    <small>{formatMessageTime(updated_at)}</small>
                                </span>
                                {kept ? (
                                    <span className="mn_Google_mark">
                                        <small>
                                            <CheckIcon aria-hidden /> {withWhom("Agreed", "with", kept.to)}
                                        </small>
                                        <TextAction
                                            aria-label={`Download the agreed PDF of ${formatMessageTime(updated_at)}`}
                                            disabled={pdf?.url === kept.pdf_url && !pdf.failed}
                                            onClick={() => void save(kept.pdf_url, kept.at)}
                                        >
                                            {pdf?.url !== kept.pdf_url ? "PDF" : pdf.failed ? "Retry PDF" : "Saving…"}
                                        </TextAction>
                                    </span>
                                ) : (
                                    last && (
                                        <small>
                                            {withWhom("Sent", "to", last.to)} · {dayName(last.at)}
                                        </small>
                                    )
                                )}
                            </li>
                        );
                    })}
                </ol>
            ) : state.failed || state.ended ? (
                <ProblemNote
                    problem={{ text: "Couldn’t load the versions. Try again.", fix: "retry" }}
                    fix={{ retry: refresh }}
                />
            ) : (
                <p role="status">Loading…</p>
            )}
            {pdf?.failed && <p role="alert">Couldn’t download the PDF. Try again.</p>}
        </Sheet>
    );
}

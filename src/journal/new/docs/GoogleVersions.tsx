/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState } from "react";
import { JournalApi } from "../../api";
import type { MatronJournalClient } from "../../client";
import { CheckIcon } from "../../icons";
import type { Session } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import {
    dayName,
    googleEnabled,
    oneLine,
    whoHas,
    withWhom,
    type GoogleFile,
    type GoogleVersion,
    type OlderFile,
} from "./google-api";
import { useAllSeen, useFeedback } from "./google-feedback";
import { confirmClass, type Fixes } from "./GoogleSend";
import { tapHeld, type GoogleStore } from "./google-store";
import { ProblemNote } from "./google-ui";
import { checkProblem, tapProblem } from "./google-words";
import { useShareView } from "./share-view";

/** A tap from a confirmation: the window closes once the journal has it, and says why if it hasn't. */
function useConfirm(store: GoogleStore, tap: () => Parameters<GoogleStore["tap"]>[1], done: () => void) {
    const [busy, setBusy] = useState(false);
    const [tried, setTried] = useState(false);
    const { doc } = store.snapshot();
    const held = tapHeld(doc);
    return {
        busy,
        /** The request whose outcome isn't known yet. Until it is, the button only sends that one again. */
        held: held ? doc : undefined,
        problem: tried || held ? tapProblem(doc) : undefined,
        async run() {
            if (busy) return;
            const { kind, ...rest } = tap();
            setBusy(true);
            const sent = await (held ? store.retry("doc") : store.tap("doc", { kind, ...rest }));
            setBusy(false);
            setTried(true);
            if (sent && (!held || doc?.kind === kind)) done();
        },
    };
}

export function GoogleAgree({
    client,
    account,
    store,
    file,
    review,
    fix,
    close,
}: {
    client: MatronJournalClient;
    account: Session;
    store: GoogleStore;
    file: GoogleFile;
    review: () => void;
    fix: Fixes;
    close: () => void;
}) {
    const [viewOnly, setViewOnly] = useState(true);
    const feedback = useFeedback(client, account, store, file.file_id);
    const seen = useAllSeen(feedback, store, review);
    const version = file.copied_version;
    const { to } = whoHas(file);
    const confirm = useConfirm(
        store,
        () => ({
            kind: "agree",
            path: store.path + "/agree",
            method: "POST",
            about: { version },
            body: {
                file_id: file.file_id,
                version,
                review_revision: feedback.state.value?.review_revision,
                view_only: viewOnly,
            },
        }),
        close,
    );
    // What was sent stays on screen until its outcome is known.
    const sent = confirm.held?.kind === "agree" && (confirm.held.body as { view_only: boolean });
    const problem = confirm.problem ?? checkProblem(seen.code, file.account.company);
    return (
        <Sheet
            confirmation
            className={confirmClass}
            title={`Mark v${version} as agreed?`}
            busy={confirm.busy}
            onClose={close}
            footer={
                <>
                    <PillButton variant="outline" disabled={confirm.busy} onClick={close}>
                        Cancel
                    </PillButton>
                    <PillButton
                        disabled={confirm.busy || !(confirm.held || seen.ready)}
                        onClick={() => void confirm.run()}
                    >
                        {confirm.held ? "Retry" : "Mark as agreed"}
                    </PillButton>
                </>
            }
        >
            <div className="mn_Google_fields">
                <p className="mn_SheetText">
                    Matron keeps a PDF of v{version} and stops updating the Google Doc. Later changes get a new link.
                </p>
                <label className="mn_Google_choice">
                    <input
                        type="checkbox"
                        checked={sent ? sent.view_only : viewOnly}
                        disabled={confirm.busy || !!confirm.held}
                        onChange={(event) => setViewOnly(event.target.checked)}
                    />
                    {file.people.length === 1 ? to : "Everyone"} can only view it from now on
                </label>
                {problem ? (
                    <ProblemNote problem={problem} fix={{ ...fix, retry: confirm.held ? undefined : seen.retry }} />
                ) : (
                    !seen.ready && (
                        <p className="mn_Google_status" role="status">
                            Checking the Google Doc…
                        </p>
                    )
                )}
            </div>
        </Sheet>
    );
}

/** Ends access. A new copy starts here too: the current link has to stop first. */
export function GoogleStop({
    store,
    file,
    copy,
    deleted,
    close,
    stopped,
}: {
    store: GoogleStore;
    file: OlderFile;
    copy?: boolean;
    /** The Matron document is gone. */
    deleted?: boolean;
    close: () => void;
    stopped: () => void;
}) {
    const { to } = whoHas(file);
    const several = file.people.length !== 1;
    const confirm = useConfirm(
        store,
        () => ({ kind: "stop", path: store.path, method: "DELETE", body: { file_id: file.file_id } }),
        stopped,
    );
    return (
        <Sheet
            confirmation
            className={confirmClass}
            title={copy ? "Start a new copy?" : several ? "Stop sharing?" : `Stop sharing with ${to}?`}
            busy={confirm.busy}
            onClose={close}
            footer={
                <>
                    <PillButton variant="outline" disabled={confirm.busy} onClick={close}>
                        Cancel
                    </PillButton>
                    <PillButton
                        className="mn_PillButton_danger"
                        disabled={confirm.busy}
                        onClick={() => void confirm.run()}
                    >
                        {confirm.held ? "Retry" : "Stop sharing"}
                    </PillButton>
                </>
            }
        >
            <div className="mn_Google_fields">
                {deleted && <p className="mn_SheetText">This draft was deleted. Stop sharing its Google Doc.</p>}
                <p className="mn_SheetText">
                    {copy
                        ? "A new copy has a new link. Feedback stays on this Google Doc. Stop sharing this one first."
                        : `${file.people.length ? to : "People with the link"} will lose access to the Google Doc.`}
                </p>
                {confirm.problem && <ProblemNote problem={confirm.problem} />}
            </div>
        </Sheet>
    );
}

export function GoogleHistory({
    client,
    account,
    store,
    title,
    agent,
    close,
}: {
    client: MatronJournalClient;
    account: Session;
    store: GoogleStore;
    title: string;
    agent: string;
    close: () => void;
}) {
    const { state, refresh } = useShareView<{ versions: GoogleVersion[] }>(client, account, store.path + "/history", {
        enabled: googleEnabled,
        extra: store.concerns,
    });
    const [pdf, setPdf] = useState<{ url: string; failed?: boolean }>();
    async function save(url: string, version: number) {
        setPdf({ url });
        try {
            // The link needs the sign-in the browser wouldn't send, so it can't be a plain anchor.
            const { body } = await new JournalApi(account.serverUrl, account.token).request(url, { cache: "no-store" });
            if (client.getSnapshot().session !== account) return;
            const link = document.createElement("a");
            link.href = URL.createObjectURL(new Blob([body], { type: "application/pdf" }));
            // The browser replaces what a file name can't hold.
            link.download = `${oneLine(title).slice(0, 60)} v${version}.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            // Safari consumes the object URL asynchronously.
            setTimeout(() => URL.revokeObjectURL(link.href), 60000);
            setPdf(undefined);
        } catch {
            setPdf({ url, failed: true });
        }
    }
    const versions = state.value?.versions;
    return (
        <Sheet
            confirmation
            className="mn_DocShare_picker mn_DocShare_sharePicker mn_Google_sheet mn_Google_history"
            title="Version history"
            onClose={close}
        >
            <p className="mn_SheetText">{title}</p>
            {versions ? (
                <ol>
                    {versions.map(({ version, updated_at, updated_by, sent, agreed }) => {
                        const [kept] = agreed;
                        const [last] = sent;
                        return (
                            <li key={version} className="mn_DocShare_contact">
                                <span>
                                    <strong>v{version}</strong>
                                    <small>
                                        {dayName(updated_at)} · {updated_by === "user" ? "You" : agent}
                                    </small>
                                </span>
                                {kept ? (
                                    <span className="mn_Google_mark">
                                        <small>
                                            <CheckIcon aria-hidden /> {withWhom("Agreed", "with", kept.to)}
                                        </small>
                                        <button
                                            type="button"
                                            className="mn_DocsAction"
                                            aria-label={`Download the agreed PDF of v${version}`}
                                            disabled={pdf?.url === kept.pdf_url && !pdf.failed}
                                            onClick={() => void save(kept.pdf_url, version)}
                                        >
                                            {pdf?.url !== kept.pdf_url ? "PDF" : pdf.failed ? "Retry PDF" : "Saving…"}
                                        </button>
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

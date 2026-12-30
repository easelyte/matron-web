/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MatronJournalClient } from "../../client";
import type { DocsGoogleAsk, Session } from "../../types";
import { PillButton } from "../primitives/primitives";
import {
    FORMATS,
    googleEnabled,
    labelled,
    type GoogleAccount,
    type GoogleAccounts,
    type GoogleVersion,
} from "./google-api";
import { CompanyChoice, formAccess, GoogleForm, newForm, type FormState } from "./GoogleForm";
import { GoogleAccess } from "./GoogleAccess";
import { GoogleOlder } from "./GoogleOlder";
import { forgetReturn, leaveForGoogle, returnedDoc } from "./google-return";
import { tapBusy, tapHeld, useGoogleDoc } from "./google-store";
import { OutLink, ProblemNote, Status, UnknownNote } from "./google-ui";
import { checkProblem, progress, tapProblem, unavailable } from "./google-words";
import { useShareView } from "./share-view";

/** The Google Docs half of the Share window: sign in, choose, then the link and who has it. */
export default function GoogleShare({
    client,
    account,
    id,
    ask,
    footer,
    close,
    onTitle,
    form,
    setForm,
}: {
    client: MatronJournalClient;
    account: Session;
    id: string;
    ask?: DocsGoogleAsk;
    footer: HTMLElement | null;
    close: () => void;
    onTitle?: (title: string) => void;
    form?: FormState;
    setForm: (form: FormState) => void;
}) {
    const { store, state } = useGoogleDoc(client, account, id);
    const accounts = useShareView<GoogleAccounts>(client, account, "/google/accounts", {
        enabled: googleEnabled,
        extra: (frame) => frame.kind === "docs_google" && frame.op === "refresh",
    });
    const { value, doc: tap, connect } = state;
    const known = accounts.state.value;
    const fields = form ?? newForm(ask?.email);
    const [adding, setAdding] = useState(false);
    const [app, chooseApp] = useState<string>();
    const done = useRef<HTMLButtonElement>(null);
    // Follow the sign-in link only for a tap made here, never because a page was opened again.
    const leaving = useRef(false);

    useEffect(() => {
        const back = returnedDoc();
        if (back?.doc === id) store.follow(back.op);
        return forgetReturn;
    }, [store, id]);
    useEffect(() => {
        const op = connect?.ops[0];
        if (!op?.authorize_url || !leaving.current) return;
        leaving.current = false;
        leaveForGoogle(op.authorize_url, id, op.op_id, ask ? null : client.getSnapshot().selectedConversationId);
    }, [connect, id, ask, client]);
    const signedIn = !!connect?.ops.some(({ state }) => state === "succeeded");
    const { restart } = accounts;
    const reload = useRef(restart);
    reload.current = restart;
    useEffect(() => {
        if (signedIn) reload.current();
    }, [signedIn]);
    useEffect(() => {
        if (!signedIn || !known) return;
        store.dismiss("connect");
        setAdding(false);
    }, [signedIn, known, store]);
    useEffect(() => {
        if (!onTitle) return;
        const request = new AbortController();
        void store
            .api<{ versions: GoogleVersion[] }>(store.path + "/history", { signal: request.signal })
            .then(({ versions }) => versions[0] && onTitle(versions[0].title))
            .catch(() => undefined);
        return () => request.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [store]);

    const file = value?.file;
    const current = file && file.state !== "stopped" && !value.new_round ? file : undefined;
    const usable = (known?.accounts ?? []).filter(({ state }) => state !== "disconnected").map(labelled);
    // The question names its account and takes no other. Otherwise a single working one is taken; once it is on
    // screen it is the choice, and only the owner makes another.
    const ready = usable.filter(({ state }) => state === "connected");
    const named =
        current?.account.id ?? ask?.account_id ?? fields.account ?? (ready.length === 1 ? ready[0].id : undefined);
    const from: GoogleAccount | undefined = usable.find((entry) => entry.id === named);
    const missing = !current && !!ask?.account_id && !from;
    const pin = useRef(setForm);
    pin.current = setForm;
    useEffect(() => {
        if (named && !current && !fields.account) pin.current({ ...fields, account: named });
    }, [named, current, fields]);
    const formats = Object.keys(FORMATS).filter((entry) => value?.formats.includes(entry));
    const format = formats.find((entry) => entry === fields.format) ?? formats[0] ?? "doc";
    const busy = tapBusy(tap);
    const held = tapHeld(tap);
    const connecting = tapHeld(connect);
    const shown = useRef(false);
    useLayoutEffect(() => {
        // The button that made the copy is gone: keep the keyboard in the window.
        if (current && !shown.current && document.activeElement === document.body) done.current?.focus();
        shown.current = !!current;
    }, [current]);

    function signIn(existing?: GoogleAccount) {
        leaving.current = true;
        const app_id = existing?.app_id ?? app;
        void store.tap("connect", {
            kind: "connect_account",
            body: { ...(app_id && { app_id }), ...(existing && { account_id: existing.id }) },
        });
    }
    function share() {
        const access = formAccess(fields);
        if (!access || !from || !value?.version) return;
        const again = file?.file_id;
        void store.tap("doc", {
            kind: again ? "new_copy" : "create_and_share",
            body: {
                version: value.version,
                ...(again ? { mode: "new", previous_file_id: again } : ask?.ask_id && { ask_id: ask.ask_id }),
                account_id: from.id,
                format,
                ...access,
                notify: true,
                message: null,
            },
        });
    }

    const waiting = tapBusy(connect) && !connect?.ops[0]?.authorize_url;
    const connectStatus = waiting
        ? "Connecting Google…"
        : connect?.ops[0]?.authorize_url && "Finish signing in with Google.";
    const connectProblem = tapProblem(connect, from?.state === "needs_sign_in" ? from.company : undefined);
    const problem = tapProblem(tap, (current ?? { account: from }).account?.company, current?.file_id);
    const expired: GoogleAccount | undefined = [from, current?.account].find((a) => a?.state === "needs_sign_in");
    const failed = (!value && state.failed) || (!known && !current && accounts.state.failed);
    const retry = () => {
        store.refresh();
        accounts.refresh();
    };
    const notes = (
        <>
            {connect && <UnknownNote tap={connect} slot="connect" store={store} />}
            {connectStatus && <Status>{connectStatus}</Status>}
            {connectProblem && (
                <ProblemNote
                    problem={connectProblem}
                    fix={{
                        retry: () => {
                            leaving.current = true;
                            void store.retry("connect");
                        },
                    }}
                    dismiss={() => store.dismiss("connect")}
                />
            )}
            {busy && <Status>{progress(tap, "Google Docs")}</Status>}
            {tap && <UnknownNote tap={tap} slot="doc" store={store} />}
            {problem && (
                <ProblemNote
                    problem={problem}
                    fix={{ retry: () => void store.retry("doc"), reconnect: () => signIn(expired ?? from) }}
                    dismiss={() => store.dismiss("doc")}
                />
            )}
        </>
    );
    const spare = !!known?.unused_files.length && (
        <p className="mn_DocShare_shareExplanation">
            Unused private {known.unused_files.length === 1 ? "copy" : "copies"} in Google Drive:{" "}
            {known.unused_files.map(({ link }, index) => (
                <span key={link}>
                    {index > 0 && ", "}
                    <OutLink link={link} />
                </span>
            ))}
        </p>
    );

    const earlier = !!value?.older_files?.length && (
        <GoogleOlder files={value.older_files} store={store} busy={busy || held} />
    );

    let body, actions;
    const cancel = (label: string, onClick = close) => (
        <PillButton variant="outline" onClick={onClick}>
            {label}
        </PillButton>
    );
    if (failed) {
        body = <ProblemNote problem={unavailable} fix={{ retry }} />;
        actions = cancel("Cancel");
    } else if (state.ended || state.paused) {
        body = <p role="alert">Document unavailable</p>;
        actions = cancel("Cancel");
    } else if (!value || (!current && !known)) {
        body = <p role="status">Loading…</p>;
        actions = cancel("Cancel");
    } else if (current) {
        const expiredProblem =
            !problem && !connectProblem && expired && checkProblem("sign_in_expired", expired.company);
        body = (
            <div className="mn_Google_fields">
                <GoogleAccess file={current} store={store} tap={tap} busy={busy || !!state.behind || held} />
                {notes}
                {expiredProblem && <ProblemNote problem={expiredProblem} fix={{ reconnect: () => signIn(expired) }} />}
                {earlier}
                {spare}
            </div>
        );
        actions = (
            <>
                <OutLink link={current.link} className="mn_PillButton mn_PillButton_outline">
                    Open in Google
                </OutLink>
                <button ref={done} type="button" className="mn_PillButton mn_PillButton_filled" onClick={close}>
                    Done
                </button>
            </>
        );
    } else if (!usable.length || adding || missing) {
        const apps = (known?.apps ?? []).map(labelled);
        const choice = apps.length > 1;
        body = (
            <div className="mn_Google_fields">
                <p className="mn_DocShare_shareExplanation mn_Google_connect">
                    {!apps.length && known
                        ? "Google sharing isn’t set up on this journal yet."
                        : missing
                          ? "The Google account this question is for isn’t connected any more. Connect it to share."
                          : "Connect a Google account to share a copy from its Drive."}
                </p>
                {choice && (
                    <CompanyChoice apps={apps} chosen={app} choose={chooseApp} disabled={waiting || connecting} />
                )}
                {notes}
                {earlier}
                {spare}
            </div>
        );
        actions = (
            <>
                {missing ? cancel("Cancel") : adding && cancel("Cancel", () => setAdding(false))}
                <PillButton
                    disabled={waiting || connecting || !apps.length || (choice && !app)}
                    onClick={() => signIn()}
                >
                    Connect Google
                </PillButton>
            </>
        );
    } else {
        const signInFirst = from?.state === "needs_sign_in";
        const again = !problem && !connectProblem && signInFirst && checkProblem("sign_in_expired", from.company);
        body = (
            <GoogleForm
                form={fields}
                change={(next) => {
                    if (tap?.refused) store.dismiss("doc");
                    setForm({ ...fields, ...next });
                }}
                accounts={ask?.account_id && from ? [from] : usable}
                account={from}
                formats={formats}
                format={format}
                connectAnother={ask?.account_id ? undefined : () => setAdding(true)}
                disabled={busy || held}
            >
                {notes}
                {again && <ProblemNote problem={again} fix={{ reconnect: () => signIn(from) }} />}
                {earlier}
                {spare}
            </GoogleForm>
        );
        actions = (
            <>
                {cancel(busy ? "Close" : "Cancel")}
                <PillButton
                    disabled={busy || held || !from || signInFirst || !formAccess(fields) || !value.version}
                    onClick={share}
                >
                    Create and share
                </PillButton>
            </>
        );
    }
    return (
        <>
            {body}
            {footer && createPortal(actions, footer)}
        </>
    );
}

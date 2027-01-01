/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState,
    type ComponentProps,
    type ReactNode,
    type RefObject,
} from "react";
import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { deferred } from "../../lazy";
import { PillButton, Sheet } from "../primitives/primitives";
import type { Session } from "../../types";
import { docPath, shareApi } from "./doc-request";
import { unsentDrafts } from "./edit-drafts";
import { pageAt, usePage } from "./editor/save-state";
import type { Removed } from "./source";

interface Deletable {
    id: string;
    title: string;
    version: number;
}

/** GET /docs/:id/deletion: what deleting it takes away. */
interface Going {
    google: "none" | "shared";
    people: { name: string }[];
    comments: number;
    open_suggestions: number;
}

/** What was asked for. A lost answer leaves open whether it is gone: the same request then says so again. */
export type Removal = { id: string; base_version: number; mutation_key: string };

export async function removeDocument(
    api: ReturnType<typeof shareApi>,
    asked: RefObject<Removal | undefined>,
    { id, version }: Deletable,
): Promise<Removed> {
    if (asked.current?.id !== id || asked.current.base_version !== version)
        asked.current = { id, base_version: version, mutation_key: crypto.randomUUID() };
    const { id: _, ...body } = asked.current;
    try {
        await api(docPath(id), { method: "DELETE", body });
        // Restored and deleted again, that is another deletion.
        asked.current = undefined;
    } catch (failure) {
        const { status = 0, code } = failure instanceof JournalApiError ? failure : {};
        if (status === 409 && code === "stale_version") return "stale";
        if (status === 409 && code === "stop_first") return "stop";
        if (status !== 404) throw failure;
    }
}

const GoogleFirst = deferred<ComponentProps<typeof import("./GoogleFirst").default>>(
    () => import(/* webpackChunkName: "docs-google" */ "./google").then((ui) => ui.GoogleFirst),
    ({ close }, failed, retry) =>
        failed && (
            <Sheet confirmation className="mn_DocsConfirm" title="Stop sharing on Google first" onClose={close}>
                <p className="mn_SheetText" role="alert">
                    Couldn’t load this.{" "}
                    <button type="button" className="mn_DocsAction" onClick={retry}>
                        Retry
                    </button>
                </p>
            </Sheet>
        ),
    false,
);

/** Deletes a document of the reader's own, after they have confirmed it: the same wherever it is open. */
export function useDeletion<T extends Deletable>(
    doc: T | undefined,
    remove: (doc: T) => Promise<Removed>,
    client: MatronJournalClient | undefined,
    account: Session,
    {
        asked = false,
        closed,
    }: {
        /** Asks at once. */
        asked?: boolean;
        /** The reader is done with the question, whatever they answered. */
        closed?: () => void;
    } = {},
): {
    /** The reader is being asked, or it is on its way. */
    open: boolean;
    button: ReactNode;
    sheet: ReactNode;
    notice: ReactNode;
} {
    /** `unsaved`, `open`: the last words, or a choice between two versions, would go with it unseen. */
    const [state, setState] = useState<"unsaved" | "open" | "checking" | "google" | "confirm" | "pending" | "failed">();
    /** The reader wants it gone with words that are not saved. */
    const [anyway, setAnyway] = useState(false);
    const [stale, setStale] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    const pending = useRef<T | undefined>(undefined);
    const path = docPath(doc?.id ?? "");
    const { forget, name } = usePage(path);
    /** The version with the reader's last words, which has to be here before they are asked. */
    const [wanted, want] = useState<number>();
    const [checking, setChecking] = useState(false);
    /** It goes to Recently deleted. An older journal keeps nothing of it. */
    const kept = client?.getSnapshot().features?.docs_deleted_v1 === true;
    const [going, setGoing] = useState<Going>();
    /** The reader took it away from those who had it in Google Docs, just now. */
    const [stopped, setStopped] = useState(false);
    /** Set while the journal is asked what goes with the document. */
    const looking = useRef<object>(undefined);
    const { id, version } = doc ?? {};
    useEffect(() => () => void (looking.current = undefined), []);
    useLayoutEffect(() => {
        setStale(false);
        setStopped(false);
        want(undefined);
        setState(undefined);
    }, [id]);
    const ask = useEffectEvent(async () => {
        if (!kept) return setState("confirm");
        const mine = (looking.current = {});
        // Most answers are here before a window that says so could be read.
        const slow = setTimeout(() => looking.current === mine && setState("checking"), 400);
        setChecking(true);
        const found = await shareApi(account)<Going>(path + "/deletion").catch(() => undefined);
        clearTimeout(slow);
        if (looking.current !== mine) return;
        looking.current = undefined;
        setChecking(false);
        setGoing(found);
        setState(found?.google === "shared" ? "google" : "confirm");
    });
    const start = useEffectEvent(async () => {
        const { settle } = pageAt(path);
        setAnyway(false);
        if (!settle) {
            // No page to type in, or not yet: words from an earlier one may wait on this device.
            if (unsentDrafts(account, path).length) return setState("unsaved");
            return ask();
        }
        setChecking(true);
        const saved = await settle();
        setChecking(false);
        if (saved !== undefined) return want(saved);
        setState(pageAt(path).save === "asked" ? "open" : "unsaved");
    });
    useLayoutEffect(() => {
        pending.current = undefined;
        if (looking.current) setChecking(false);
        looking.current = undefined;
        if (asked) return void start();
        // Words that got saved after all are no reason to take the question away.
        setState((now) => (now === "unsaved" || now === "open" ? now : undefined));
    }, [asked, id, version]);
    useEffect(() => {
        if (wanted === undefined || version === undefined || version < wanted) return;
        want(undefined);
        void ask();
    }, [wanted, version]);
    const done = () => {
        setState(undefined);
        closed?.();
    };
    const run = useEffectEvent(async () => {
        if (!doc) return;
        pending.current = doc;
        setState("pending");
        try {
            const result = await remove(doc);
            // Nothing of it is worth keeping on this device either.
            if (!result) forget?.();
            if (pending.current !== doc) return;
            if (result === "stop") return setState(kept ? "google" : "failed");
            if (result !== "stale") return done();
            setStale(true);
            // Asked from a list, there is no page to say it on.
            setState(asked ? "confirm" : undefined);
            button.current?.focus({ preventScroll: true });
        } catch {
            if (pending.current === doc) setState("failed");
        }
    });
    const saving = checking || wanted !== undefined;
    const busy = state === "pending" || (checking && state !== "checking");
    const cancel = () => {
        want(undefined);
        if (looking.current) setChecking(false);
        looking.current = undefined;
        done();
    };
    // The reader's own title, which may be one of the words that are not saved.
    const title = name?.() || doc?.title;
    const warned = state === "unsaved" || state === "open";
    const who = going?.people.map(({ name }) => name).join(" and ");
    // Where the journal didn't say, it is said of every document.
    const lost = going
        ? [going.comments > 0 && "Comments", going.open_suggestions > 0 && "Suggestions"].filter(Boolean).join(" and ")
        : "Sharing and comments";
    const question = !kept
        ? `Deleting “${title}” cannot be undone.`
        : [
              who ? `${who} can’t open “${title}” any more.` : `“${title}” goes to Recently deleted.`,
              stopped && "The Google copy stays in your Google Drive.",
              "You can restore the document for 30 days.",
              lost && `${lost.replace("and S", "and s")} don’t come back.`,
          ]
              .filter(Boolean)
              .join(" ");
    return {
        open: !!state,
        button: (
            <button
                ref={button}
                className="mn_DocsAction"
                type="button"
                aria-label="Delete document"
                disabled={saving}
                onClick={() => void start()}
            >
                Delete
            </button>
        ),
        sheet:
            state === "google" && client && doc ? (
                <GoogleFirst
                    client={client}
                    account={account}
                    doc={{ id: doc.id, title: title! }}
                    close={cancel}
                    stopped={() => {
                        setStopped(true);
                        void ask();
                    }}
                />
            ) : (
                state &&
                doc && (
                    <Sheet
                        confirmation
                        className="mn_DocsConfirm"
                        title={warned ? "Not all saved" : "Delete document?"}
                        busy={busy}
                        onClose={cancel}
                        footer={
                            <>
                                <PillButton variant="outline" disabled={busy} onClick={cancel}>
                                    Cancel
                                </PillButton>
                                {warned ? (
                                    <>
                                        <PillButton
                                            className="mn_PillButton_danger"
                                            disabled={busy}
                                            onClick={() => {
                                                setAnyway(true);
                                                void ask();
                                            }}
                                        >
                                            Delete anyway
                                        </PillButton>
                                        {state === "unsaved" && (
                                            <PillButton disabled={busy} onClick={() => void start()}>
                                                Retry
                                            </PillButton>
                                        )}
                                    </>
                                ) : (
                                    <PillButton
                                        className="mn_PillButton_danger"
                                        disabled={busy || state === "checking"}
                                        onClick={() => void run()}
                                    >
                                        {state === "failed"
                                            ? "Retry"
                                            : state === "pending"
                                              ? "Deleting…"
                                              : kept
                                                ? "Delete"
                                                : "Delete permanently"}
                                    </PillButton>
                                )}
                            </>
                        }
                    >
                        <p className="mn_SheetText">
                            {state === "unsaved"
                                ? `Your last words in “${title}” aren’t saved yet.`
                                : state === "open"
                                  ? `You haven’t chosen between two versions in “${title}” yet.`
                                  : state === "checking"
                                    ? `Checking who has “${title}”…`
                                    : question}
                            {!warned && anyway && " Your last words in it aren’t saved."}
                        </p>
                        {stale && asked && state === "confirm" && <p role="alert">The document changed just now.</p>}
                        {state === "failed" && <p role="alert">Couldn’t delete this document.</p>}
                    </Sheet>
                )
            ),
        notice: stale && (
            <p className="mn_DocsLoading" role="alert">
                The document changed. Review it before deleting.
            </p>
        ),
    };
}

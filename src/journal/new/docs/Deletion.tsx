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
import { watchSharing } from "./share-view";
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
        refresh,
    }: {
        /** Asks at once. */
        asked?: boolean;
        /** The reader is done with the question, whatever they answered. */
        closed?: () => void;
        /** Reads `doc` again. Set where nothing else does when its page has saved. */
        refresh?: () => void;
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
    /** The words the reader heard are not saved, as they were then. No others may go with it. */
    const [told, tell] = useState<string[]>([]);
    const [stale, setStale] = useState(false);
    /** The reader is asked once more, as it isn't what they read before. */
    const [again, setAgain] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    const pending = useRef<T | undefined>(undefined);
    const path = docPath(doc?.id ?? "");
    const { forget, name } = usePage(path);
    /** The version with the reader's last words, which has to be here before they are asked. */
    const [wanted, want] = useState<number>();
    const [step, setStep] = useState<"saving" | "looking">();
    const features = client?.getSnapshot();
    /** It goes to Recently deleted. An older journal keeps nothing of it. */
    const kept = features?.features?.docs_deleted_v1 === true;
    const [going, setGoing] = useState<Going>();
    /** The reader took it away from those who had it in Google Docs, just now. Whether there is a copy for sure. */
    const [stopped, setStopped] = useState<boolean>();
    /** Set from the tap until there is something to say. */
    const looking = useRef<{ saving?: boolean }>(undefined);
    const { id, version } = doc ?? {};
    // The reader's own title, which may be one of the words that are not saved.
    const title = name?.() || doc?.title;
    const question = (going?: Going) => {
        const who = going?.people.map(({ name }) => name).join(" and ");
        const copy = stopped
            ? "The Google copy stays in your Google Drive."
            : (stopped === false || (kept && !going && features?.googleDocsEnabled)) &&
              "If there is a Google copy, it stays in your Google Drive.";
        // Where the journal didn't say, it is said of every document.
        const lost = going
            ? [going.comments > 0 && "Comments", going.open_suggestions > 0 && "Suggestions"]
                  .filter(Boolean)
                  .join(" and ")
                  .replace("and S", "and s")
            : "Sharing, comments and suggestions";
        return (
            kept
                ? [
                      !going
                          ? `Couldn’t check who has “${title}”.`
                          : who
                            ? `${who} can’t open “${title}” any more.`
                            : `“${title}” goes to Recently deleted.`,
                      copy,
                      "You can restore the document for 30 days.",
                      lost && `${lost} don’t come back.`,
                  ]
                : [`Deleting “${title}” cannot be undone.`, copy]
        )
            .filter(Boolean)
            .join(" ");
    };
    const unsaid = () => pageAt(path).unsaid?.() ?? unsentDrafts(account, path).map(({ words }) => words);
    /** Whether anything is unsaved, here or in another tab, that the reader hasn't been told of. */
    const more = () => unsaid().some((words) => !told.includes(words));
    useEffect(() => () => void (looking.current = undefined), []);
    useLayoutEffect(() => {
        looking.current = undefined;
        setStep(undefined);
        setStale(false);
        setStopped(undefined);
        want(undefined);
        setState(undefined);
    }, [id]);
    const send = useEffectEvent(async (doc: T) => {
        pending.current = doc;
        setState("pending");
        try {
            const result = await remove(doc);
            // Nothing of it is worth keeping on this device either, but for words the reader never heard of.
            if (!result && !more()) forget?.();
            if (pending.current !== doc) return;
            if (result === "stop") return setState(features?.googleDocsEnabled ? "google" : "failed");
            if (result !== "stale") return done();
            // Asked from a list, there is no page to say it on.
            if (asked) setAgain(true);
            else setStale(true);
            setState(asked ? "confirm" : undefined);
            button.current?.focus({ preventScroll: true });
        } catch {
            if (pending.current === doc) setState("failed");
        }
    });
    /**
     * Asks the journal what goes with it, and then the reader. What they have `agreed` to goes at once, if that is
     * still what they read. `live`: only to keep an open question true.
     */
    const look = useEffectEvent(async (mine: object, agreed?: T, live?: boolean): Promise<void> => {
        if (!live) setStep("looking");
        const found = kept ? await shareApi(account)<Going>(path + "/deletion").catch(() => undefined) : undefined;
        if (looking.current !== mine) return;
        looking.current = undefined;
        if (live && !found) return;
        setStep(undefined);
        if (!live && more()) return start(agreed);
        const same = question(found) === question(going);
        setGoing(found);
        if (found?.google === "shared") return setState("google");
        if (agreed && same) return send(agreed);
        if ((agreed || live) && !same) setAgain(true);
        setState("confirm");
    });
    const begin = () => {
        const mine: { saving?: boolean } = (looking.current = {});
        setAgain(false);
        // Most answers are here before a window that says so could be read.
        setTimeout(() => looking.current === mine && setState("checking"), 400);
        return mine;
    };
    const start = useEffectEvent(async (agreed?: T): Promise<void> => {
        const mine = begin();
        if (!agreed || more()) {
            mine.saving = true;
            setStep("saving");
            const { settle } = pageAt(path);
            // With no page to type in, or not yet, words from an earlier one may wait on this device.
            const saved = settle ? await settle() : 0;
            if (looking.current !== mine) return;
            if (agreed) setAgain(true);
            const left = unsaid();
            tell(left);
            if (saved === undefined || left.length) {
                looking.current = undefined;
                setStep(undefined);
                return setState(pageAt(path).save === "asked" ? "open" : "unsaved");
            }
            if (saved > version!) refresh?.();
            return want(saved);
        }
        return look(mine, agreed);
    });
    const moved = useEffectEvent(() => {
        pending.current = undefined;
        // That is the version it waits for, or one on the way to it.
        if (looking.current?.saving) return;
        if (asked || looking.current) {
            void start();
            return setAgain(state === "confirm");
        }
        // Words that got saved after all are no reason to take the question away.
        setState((now) => (now === "unsaved" || now === "open" ? now : undefined));
    });
    useLayoutEffect(moved, [asked, id, version]);
    useEffect(() => {
        if (wanted === undefined || version === undefined || version < wanted || !looking.current) return;
        want(undefined);
        looking.current.saving = false;
        void look(looking.current);
    }, [wanted, version]);
    const recheck = useEffectEvent(() => {
        if (!looking.current) void look((looking.current = {}), undefined, true);
    });
    useEffect(() => {
        if (state !== "confirm" || !kept || !client) return;
        return watchSharing(client, account, recheck, () => undefined);
    }, [state, kept, client, account]);
    const done = () => {
        setState(undefined);
        closed?.();
    };
    const busy = state === "pending" || (!!step && state !== "checking");
    const cancel = () => {
        want(undefined);
        setStep(undefined);
        looking.current = undefined;
        done();
    };
    const warned = state === "unsaved" || state === "open";
    return {
        open: !!state,
        button: (
            <button
                ref={button}
                className="mn_DocsAction"
                type="button"
                aria-label="Delete document"
                disabled={!!step}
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
                    stopped={(copy) => {
                        setStopped(copy);
                        void look((looking.current = {}));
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
                                            onClick={() => void look(begin())}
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
                                        onClick={() => void start(doc)}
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
                                    ? step === "saving"
                                        ? `Saving your last words in “${title}”…`
                                        : `Checking who has “${title}”…`
                                    : question(going)}
                            {!warned && told.length > 0 && " Your last words in it aren’t saved."}
                        </p>
                        {again && <p role="alert">This changed just now.</p>}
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

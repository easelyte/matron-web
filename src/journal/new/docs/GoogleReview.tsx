/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "../../icons";
import { PillButton, Sheet } from "../primitives/primitives";
import { whoHas, type GoogleFile, type GooglePoint } from "./google-api";
import { useFeedback, useGoogleWrite } from "./google-feedback";
import { useOnScreen } from "./google-seen";
import { tapBusy, tapHeld, type GoogleStore } from "./google-store";
import { OutLink, ProblemNote, Status, UnknownNote, type Fixes } from "./google-ui";
import { checkProblem, problemFor, progress, tapProblem } from "./google-words";
import { PointCard } from "./GooglePoint";
import { DraftReply, ReplyBox } from "./GoogleReply";
import { sendLabel } from "./GoogleSend";

const open = ({ state }: GooglePoint) => state === "new" || state === "seen";

/** Over the chat on a wide screen, so the document stays in view; else a page of its own. */
function Frame({
    title,
    footer,
    close,
    children,
}: {
    title: string;
    footer: ReactNode;
    close: () => void;
    children: ReactNode;
}) {
    const anchor = useRef<HTMLSpanElement>(null);
    const [chat, setChat] = useState<HTMLElement | null>();
    useLayoutEffect(() => {
        const wide = matchMedia("(min-width: 1360px)");
        const place = () =>
            setChat(
                (wide.matches &&
                    anchor.current?.closest(".mj_App")?.querySelector<HTMLElement>(":scope > .mj_ChatView_wrapper")) ||
                    null,
            );
        place();
        wide.addEventListener("change", place);
        return () => wide.removeEventListener("change", place);
    }, []);
    const panel = useRef<HTMLElement>(null);
    useEffect(() => {
        if (chat) panel.current?.focus();
    }, [chat]);
    return (
        <>
            <span ref={anchor} hidden />
            {chat &&
                createPortal(
                    <div data-look="new" className="mn_Google_chatReview">
                        <aside
                            ref={panel}
                            tabIndex={-1}
                            className="mn_DocShare_thread"
                            aria-label={title}
                            onKeyDown={(event) => {
                                if (event.key !== "Escape" || event.defaultPrevented) return;
                                event.stopPropagation();
                                close();
                            }}
                        >
                            <header>
                                <h2>{title}</h2>
                                <button
                                    type="button"
                                    className="mj_IconButton mn_DocsPanel_close"
                                    aria-label="Close feedback"
                                    onClick={close}
                                >
                                    <CloseIcon aria-hidden />
                                </button>
                            </header>
                            {children}
                            <footer className="mn_Sheet_footer mn_Google_footer">{footer}</footer>
                        </aside>
                    </div>,
                    chat,
                )}
            {chat === null && (
                <Sheet
                    title={title}
                    className="mn_DocShare_page mn_DocShare_sharePicker mn_Google_phoneReview"
                    onClose={close}
                    footer={<div className="mn_Google_footer">{footer}</div>}
                >
                    <div className="mn_DocShare_thread">{children}</div>
                </Sheet>
            )}
        </>
    );
}

/** The point in what the screen marks as shown: its revision, a colon, its id. */
const pointOf = (key: string) => key.slice(key.indexOf(":") + 1);

/** What the client said about the version they have, and what the owner makes of it. */
export default function GoogleReview({
    store,
    file,
    version,
    close,
    edit,
    send,
    fix,
}: {
    store: GoogleStore;
    file: GoogleFile;
    version: number;
    close: () => void;
    edit?: () => void;
    send: () => void;
    fix: Fixes;
}) {
    const { client } = store;
    const tap = store.snapshot().doc;
    const feedback = useFeedback(store, file.file_id);
    const { writes, run } = useGoogleWrite(store);
    const { value, failed } = feedback.state;
    const [typed, setTyped] = useState<Record<string, string>>({});
    const [changes, showChanges] = useState(false);
    const [asked, setAsked] = useState(false);
    const { review_revision: revision, shown_revision: shown, review, drafts = [] } = value ?? {};
    /** What the last taps made of a point, until a read shows it: reading Google can take a minute. */
    const [decided, setDecided] = useState<{ point: GooglePoint; after: typeof value }[]>([]);
    const points = (value?.points ?? []).map(
        (point) => decided.find((entry) => entry.point.id === point.id && entry.after === value)?.point ?? point,
    );
    /** "Use it" makes a new version; the next tap builds on that one. */
    const [saved, setSaved] = useState(0);
    const head = Math.max(version, saved);
    const company = file.account.company;
    const { one, name } = whoHas(file);
    const title = one ? `${name}’s feedback` : "Feedback";
    const whose = one ? `${name}’s` : "the";

    const ready = review?.state === "ready" && review.prepared_version === version;
    const working = !ready && (review?.state === "requested" || asked);
    useEffect(() => setAsked(false), [review?.id, review?.state]);
    /** They typed while the last version went out. Send waits until the owner has looked, points or not. */
    const moved = !!value?.changed_while_sending;
    const look = moved && shown !== revision;
    const going = ready ? drafts.filter((draft) => draft.state === "draft" && draft.prepared_version === version) : [];
    const replies = going.filter(({ id, text }) => (typed[id] ?? text).trim()).length;
    const busy = tapBusy(tap);
    const parked = tapHeld(tap);
    /** Agreed: still there to read, and nothing left to decide. */
    const fixed = file.state !== "active";
    const base = { file_id: file.file_id, review_revision: revision };
    const waiting = points.filter((point) => open(point) && (point.kind !== "comment" || point.thread_id));
    const reload = () => {
        feedback.restart();
        store.refresh();
    };

    const acknowledged = useRef(new Set<string>());
    async function seen(keys: string[], all = false): Promise<true | undefined> {
        const fresh = keys.filter((key) => !acknowledged.current.has(key));
        if (revision === undefined || (!all && !fresh.length)) return;
        const point_ids = all ? [] : fresh.map(pointOf);
        const sent = await run<{ shown_revision: number | null }>(all ? "all" : "seen", "/feedback/seen", {
            ...base,
            point_ids,
            mark_all: all,
        });
        if (!sent) return;
        // What was answered may be an earlier request, sent again. It says nothing about words that came after it.
        const told = sent.body as typeof base & { point_ids: string[] };
        if (told.file_id !== file.file_id || told.review_revision !== revision) return seen(keys, all);
        for (const key of keys) if (all || told.point_ids.includes(pointOf(key))) acknowledged.current.add(key);
        reload();
        if (sent.answer.shown_revision === revision) void client.loadInbox();
        return true;
    }
    const watch = useOnScreen(
        value !== undefined && !fixed && shown !== revision && !writes.seen?.busy,
        (keys) => void seen(keys),
    );
    const changed = writes.seen?.code === "changed_since";
    const refetch = useRef(feedback.restart);
    refetch.current = feedback.restart;
    const ran = useRef(false);
    useEffect(() => {
        // A posted reply, or a batch that moved on while it was on screen.
        if (changed || (ran.current && !busy)) refetch.current();
        ran.current = busy;
    }, [changed, busy]);

    async function decide(point: GooglePoint, what: "use" | "leave") {
        const sent = await run<{ point: GooglePoint; doc?: { version: number } }>(
            "point" + point.id,
            `/feedback/${encodeURIComponent(point.id)}/${what}`,
            {
                ...base,
                ...(what === "use" && { base_version: head }),
            },
        );
        if (!sent) return;
        const { answer } = sent;
        setDecided((all) => [...all, { point: answer.point, after: value }]);
        if (answer.doc) setSaved(answer.doc.version);
        reload();
    }
    async function ask() {
        const answer = await run("ask", "/feedback/review", {
            ...base,
            base_version: head,
            point_ids: waiting.map(({ id }) => id),
        });
        if (!answer) return;
        setAsked(true);
        reload();
    }

    const codes = [writes.all, writes.ask, ...waiting.map(({ id }) => writes["point" + id])]
        .map((write) => write?.code)
        .filter((code) => code && (code !== "needs_agent" || code === writes.ask?.code));
    const problem =
        tapProblem(tap, company, file.file_id) ??
        (codes[0] ? { ...problemFor(codes[0], company), fix: undefined } : checkProblem(value?.check_error, company));
    const footer = fixed ? null : ready && !look ? (
        <>
            {edit && (
                <PillButton variant="outline" onClick={edit}>
                    Edit v{version} first
                </PillButton>
            )}
            <PillButton
                disabled={busy || parked || !!value?.check_error || Object.keys(typed).length > 0}
                onClick={send}
            >
                {sendLabel(version, replies)}
            </PillButton>
        </>
    ) : (
        <>
            <button
                type="button"
                className="mn_TextButton mn_Google_seen"
                disabled={!value || !!writes.all?.busy || !!value.check_error}
                onClick={async () => {
                    if (shown === revision || (await seen([], true))) close();
                }}
            >
                Mark all as seen
            </button>
            <PillButton
                disabled={!waiting.length || working || !!writes.ask?.busy || !!value?.check_error}
                onClick={() => void ask()}
            >
                {working || writes.ask?.busy ? "Agent is working these in…" : "Ask agent to work these in"}
            </PillButton>
        </>
    );
    const card = (point: GooglePoint) => {
        const draft = going.find((entry) => entry.point_id === point.id);
        const decision = writes["point" + point.id];
        const wanted = ready && review.point_ids.includes(point.id);
        const outcome = !wanted
            ? undefined
            : review.used_ids.includes(point.id)
              ? `In v${version}`
              : draft
                ? ""
                : "No change needed";
        const left = drafts.find((entry) => entry.point_id === point.id && entry.state === "draft" && entry !== draft);
        return (
            <PointCard
                key={point.id}
                point={point}
                outcome={outcome}
                fixed={fixed}
                busy={busy || !!decision?.busy}
                refused={decision?.code}
                lost={
                    decision?.retry
                        ? store.writes
                              .get("point" + point.id)
                              ?.path.split("/")
                              .pop()
                        : undefined
                }
                use={() => void decide(point, "use")}
                leave={() => void decide(point, "leave")}
                reply={
                    point.thread_id
                        ? () => (
                              <ReplyBox
                                  store={store}
                                  file={file}
                                  point={point.id}
                                  initial={left?.text}
                                  revision={revision!}
                                  disabled={busy || parked}
                              />
                          )
                        : undefined
                }
            >
                {draft && (
                    <DraftReply
                        store={store}
                        draft={draft}
                        disabled={busy || parked}
                        unsaved={(id, text) =>
                            setTyped(({ [id]: _, ...rest }) => (text === undefined ? rest : { ...rest, [id]: text }))
                        }
                        saved={feedback.restart}
                    />
                )}
            </PointCard>
        );
    };
    return (
        <Frame title={title} footer={footer} close={close}>
            <div className="mn_DocShare_threadList mn_Google_points" ref={watch} data-batch={revision}>
                {ready && (
                    <div className="mn_Google_ready">
                        <strong>
                            v{version} is ready, with {review.used_ids.length} of {whose} {review.point_ids.length}{" "}
                            {review.point_ids.length === 1 ? "point" : "points"}
                        </strong>
                        {!!review.changes?.length && (
                            <>
                                <button
                                    type="button"
                                    className="mn_DocsRoute"
                                    aria-expanded={changes}
                                    onClick={() => showChanges(!changes)}
                                >
                                    {changes ? "Hide changes" : "See changes"}
                                </button>
                                {changes && <p>{review.changes.join(" ")}</p>}
                            </>
                        )}
                    </div>
                )}
                {moved && (
                    <div className="mn_Google_note" role="status">
                        <p>
                            {one ? name : "Someone"} typed in the Google Doc while v{file.copied_version} was being
                            sent. {look && "Look at it and mark it as seen. "}Then send once more.
                        </p>
                        <OutLink link={file.link}>Open in Google Docs</OutLink>
                    </div>
                )}
                {busy && <Status>{progress(tap, whoHas(file).to)}</Status>}
                {tap && parked && <UnknownNote tap={tap} slot="doc" store={store} />}
                {problem && (
                    <ProblemNote
                        problem={problem}
                        fix={{
                            ...fix,
                            review: undefined,
                            retry: () => (tap?.refused?.retry ? void store.retry("doc") : reload()),
                        }}
                        dismiss={tapProblem(tap, company, file.file_id) ? () => store.dismiss("doc") : undefined}
                    />
                )}
                {value
                    ? points.map(card)
                    : !problem &&
                      (failed || feedback.state.ended ? (
                          <ProblemNote
                              problem={{ text: "Couldn’t load the feedback. Try again.", fix: "retry" }}
                              fix={{ retry: feedback.refresh }}
                          />
                      ) : (
                          <p role="status">Loading feedback…</p>
                      ))}
                {value && !points.length && !problem && !moved && <p role="status">No feedback yet.</p>}
            </div>
        </Frame>
    );
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { COORDINATOR_REQUEST_PAGE, type CoordinatorRequestSummary } from "../../api";
import type { MatronJournalClient } from "../../client";
import { dateTimeFormat } from "../../date-format";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, ConversationsIcon, RefreshIcon } from "../../icons";
import { MarkdownBody, RichTextContext } from "../../markdown";
import "./your-requests.pcss";

interface Props {
    client: MatronJournalClient;
    id: string;
    phone: boolean;
    anchor: HTMLButtonElement;
    onClose: () => void;
    onUnavailable: () => void;
    onShowInChat: (seq: number) => void;
}

type Row = CoordinatorRequestSummary;
type ReadState = "loading" | "ready" | "error";
const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

function RequestTime({ ts, format }: { ts: number; format: "relative" | "request" | "answer" }) {
    const clock: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
    const full = dateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", ...clock }).format(ts);
    const minutes = Math.round((ts - Date.now()) / 60_000);
    const hours = Math.round(minutes / 60);
    const label =
        format === "request"
            ? full
            : format === "answer"
              ? dateTimeFormat(undefined, { ...clock, hourCycle: "h23" }).format(ts)
              : Math.abs(minutes) < 60
                ? relativeTime.format(minutes, "minute")
                : Math.abs(hours) < 24
                  ? relativeTime.format(hours, "hour")
                  : relativeTime.format(Math.round(hours / 24), "day");
    return (
        <time dateTime={new Date(ts).toISOString()} title={full}>
            {label}
        </time>
    );
}

function Loading() {
    return (
        <div className="mn_Requests_loading" role="status" aria-label="Loading">
            <span className="mj_Spinner" />
        </div>
    );
}

function ReadError({ what, retry }: { what: string; retry: () => void }) {
    return (
        <div className="mn_Requests_error" role="alert">
            <p>Couldn't load the {what}.</p>
            <button type="button" className="mn_PillButton mn_PillButton_outline mj_RetryButton" onClick={retry}>
                Retry
            </button>
        </div>
    );
}

export function YourRequests({ client, id, phone, anchor, onClose, onUnavailable, onShowInChat }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const title = useRef<HTMLHeadingElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const callbacks = useRef({ onClose, onUnavailable });
    callbacks.current = { onClose, onUnavailable };

    const [large, setLarge] = useState(false);
    const [request, setRequest] = useState<Row>();
    const [rows, setRows] = useState<Row[]>([]);
    const [listState, setListState] = useState<ReadState>("loading");
    const [page, setPage] = useState<{ before?: number }>({});
    const [more, setMore] = useState(false);
    const [answers, setAnswers] = useState<Row[]>([]);
    const [answerState, setAnswerState] = useState<ReadState>("loading");
    const [refresh, setRefresh] = useState(0);
    const listTop = useRef(0);
    const returnSeq = useRef<number | undefined>(undefined);

    useLayoutEffect(() => {
        const panel = dialog.current!;
        const place = () => {
            const rect = anchor.getBoundingClientRect();
            panel.style.setProperty("--requests-top", `${rect.bottom}px`);
            panel.style.setProperty("--requests-right", `${window.innerWidth - rect.right}px`);
        };
        if (phone) panel.showModal();
        else {
            place();
            window.addEventListener("resize", place);
        }
        title.current?.focus({ preventScroll: true });
        return () => {
            if (phone) panel.close();
            else window.removeEventListener("resize", place);
        };
    }, [phone, anchor]);

    useEffect(() => {
        const escape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            callbacks.current.onClose();
        };
        window.addEventListener("keydown", escape, true);
        return () => window.removeEventListener("keydown", escape, true);
    }, []);

    useLayoutEffect(() => {
        if (body.current) body.current.scrollTop = request ? 0 : listTop.current;
        const row =
            returnSeq.current === undefined
                ? null
                : body.current?.querySelector<HTMLButtonElement>(`[data-request-seq="${returnSeq.current}"]`);
        (row ?? title.current)?.focus({ preventScroll: true });
        returnSeq.current = undefined;
    }, [request]);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        void client.coordinatorRequests(id, page.before, COORDINATOR_REQUEST_PAGE, signal).then(
            (next) => {
                if (signal.aborted) return;
                if (!next) {
                    callbacks.current.onUnavailable();
                    return;
                }
                setRows((current) => (page.before === undefined ? next : [...current, ...next]));
                setMore(next.length === COORDINATOR_REQUEST_PAGE);
                setListState("ready");
            },
            () => {
                if (!signal.aborted) setListState("error");
            },
        );
        return () => controller.abort();
    }, [client, id, page]);

    useEffect(() => {
        if (!request) return;
        const controller = new AbortController();
        const { signal } = controller;
        void client.coordinatorAnswers(id, request.seq, signal).then(
            (next) => {
                if (signal.aborted) return;
                setAnswers(next);
                setAnswerState("ready");
            },
            () => {
                if (!signal.aborted) setAnswerState("error");
            },
        );
        return () => controller.abort();
    }, [client, id, request, refresh]);

    const reloadAnswers = () => {
        setAnswerState("loading");
        setRefresh((value) => value + 1);
    };
    const readPage = (before?: number) => {
        setListState("loading");
        setPage({ before });
    };

    return createPortal(
        <div
            className="mn_Requests_overlay"
            data-look="new"
            data-phone={phone || undefined}
            onClick={(event) => {
                if (event.target === event.currentTarget || event.target === dialog.current) onClose();
            }}
        >
            <dialog
                ref={dialog}
                className="mn_Requests"
                open={phone ? undefined : true}
                aria-label="Your requests"
                data-large={large || undefined}
                onCancel={(event) => {
                    event.preventDefault();
                    onClose();
                }}
            >
                {phone && (
                    <button
                        className="mn_Requests_handle"
                        type="button"
                        aria-expanded={large}
                        aria-label={large ? "Collapse" : "Expand"}
                        onClick={() => setLarge(!large)}
                    />
                )}
                <header>
                    {request && (
                        <button
                            className="mj_IconButton"
                            type="button"
                            aria-label="Back"
                            onClick={() => {
                                returnSeq.current = request.seq;
                                setRequest(undefined);
                            }}
                        >
                            <ChevronLeftIcon />
                        </button>
                    )}
                    <h2 tabIndex={-1} ref={title}>
                        Your requests
                    </h2>
                    {request && (
                        <button className="mj_IconButton" type="button" aria-label="Refresh" onClick={reloadAnswers}>
                            <RefreshIcon />
                        </button>
                    )}
                    <button className="mj_IconButton" type="button" aria-label="Close" onClick={onClose}>
                        <CloseIcon />
                    </button>
                </header>
                <div className="mn_Requests_body" ref={body}>
                    {request ? (
                        <div className="mn_Requests_detail">
                            <div className="mn_Requests_question">
                                <div>You asked</div>
                                <p>{request.text}</p>
                                <RequestTime ts={request.ts} format="request" />
                            </div>
                            <div className="mn_Requests_answers">
                                {answerState === "loading" ? (
                                    <Loading />
                                ) : answerState === "error" ? (
                                    <ReadError what="answers" retry={reloadAnswers} />
                                ) : answers.length ? (
                                    answers.map((row) => (
                                        <article key={row.seq} className="mn_Requests_answer">
                                            <RichTextContext.Provider value>
                                                <MarkdownBody text={row.text} label="Coordinator answer" />
                                            </RichTextContext.Provider>
                                            <RequestTime ts={row.ts} format="answer" />
                                        </article>
                                    ))
                                ) : (
                                    <p className="mn_Requests_muted">No answer yet.</p>
                                )}
                            </div>
                            <button
                                type="button"
                                className="mn_PillButton mn_PillButton_outline"
                                onClick={() => onShowInChat(request.seq)}
                            >
                                <ConversationsIcon /> Show in chat
                            </button>
                        </div>
                    ) : (
                        <>
                            {!!rows.length && (
                                <ul>
                                    {rows.map((row) => (
                                        <li key={row.seq}>
                                            <button
                                                type="button"
                                                className="mn_Requests_row"
                                                data-request-seq={row.seq}
                                                aria-description="Shows the answers"
                                                onClick={() => {
                                                    listTop.current = body.current?.scrollTop ?? 0;
                                                    setAnswerState("loading");
                                                    setRequest(row);
                                                }}
                                            >
                                                <span>
                                                    <span>{row.text.split("\n", 1)[0].slice(0, 120)}</span>
                                                    <RequestTime ts={row.ts} format="relative" />
                                                </span>
                                                <ChevronRightIcon />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {listState === "loading" ? (
                                <Loading />
                            ) : listState === "error" ? (
                                <ReadError what="requests" retry={() => readPage(page.before)} />
                            ) : more ? (
                                <div className="mn_Requests_error">
                                    <button
                                        type="button"
                                        className="mn_PillButton mn_PillButton_outline"
                                        onClick={() => readPage(rows[rows.length - 1].seq)}
                                    >
                                        Load earlier requests
                                    </button>
                                </div>
                            ) : (
                                !rows.length && (
                                    <div className="mn_Requests_empty">
                                        <ConversationsIcon width="2em" height="2em" />
                                        <strong>No requests yet</strong>
                                        <p>Messages you send the Coordinator appear here.</p>
                                    </div>
                                )
                            )}
                        </>
                    )}
                </div>
            </dialog>
        </div>,
        document.body,
    );
}

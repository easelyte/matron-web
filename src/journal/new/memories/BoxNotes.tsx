/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { ChevronDownIcon, ChevronRightIcon } from "../../icons";
import { MarkdownBody } from "../../markdown";
import { formatRelativeTime } from "../../tracker/format";
import type { DeviceDTO } from "../../types";
import { ScreenEmpty } from "../primitives/ScreenEmpty";
import { boxBody, boxIndex, type BoxFile, type BoxIndex, type BoxNotesSource } from "./box-memories-model";
import "./box-notes.pcss";

const PAGE_SIZE = 8;
const fileType = (file: BoxFile): string => file.type || (file.instructions ? "Instructions" : "Memory");

type Box = { id: number; name: string; index?: BoxIndex };
type FileSelection = { box: Box; file: BoxFile };
type Roster = Box[] | "error";
type Group = { repo?: string; files: BoxFile[] };

export interface BoxNotesProps {
    source: BoxNotesSource;
    active: boolean;
    query: string;
    now: number;
    detail: HTMLElement | null;
    onDetail: (open: boolean) => void;
    onCount: (count: number | undefined) => void;
    renderBack: (close: () => void) => React.ReactNode;
}

/** A hidden document drops unfinished work immediately, even before React re-renders. */
function useVisibleWork(active: boolean, read: (signal: AbortSignal) => Promise<void>): void {
    useLayoutEffect(() => {
        if (!active) return undefined;
        let controller: AbortController | undefined;
        let complete = false;
        const update = (): void => {
            if (document.visibilityState === "hidden") {
                controller?.abort();
                controller = undefined;
            } else if (!controller && !complete) {
                const visit = (controller = new AbortController());
                void read(visit.signal).then(() => {
                    complete = !visit.signal.aborted || complete;
                });
            }
        };
        document.addEventListener("visibilitychange", update);
        update();
        return () => {
            controller?.abort();
            document.removeEventListener("visibilitychange", update);
        };
    }, [active, read]);
}

const toBox = (device: DeviceDTO): Box => ({
    id: device.device_id,
    name: device.name || `Box ${device.device_id}`,
    index: device.connected ? undefined : { error: "agent_unreachable" },
});

function groups(files: BoxFile[], query: string): Group[] {
    const byRepo = new Map<string | undefined, BoxFile[]>();
    for (const file of files) {
        if (query && ![file.file, file.title].some((text) => text.toLowerCase().includes(query))) continue;
        const group = byRepo.get(file.repo);
        if (group) group.push(file);
        else byRepo.set(file.repo, [file]);
    }
    return [...byRepo]
        .map(([repo, files]) => ({
            repo,
            files: files.sort(
                (a, b) => Number(b.instructions) - Number(a.instructions) || (b.mtime ?? 0) - (a.mtime ?? 0),
            ),
        }))
        .sort((a, b) =>
            a.repo === undefined
                ? 1
                : b.repo === undefined
                  ? -1
                  : b.files.length - a.files.length || a.repo.localeCompare(b.repo),
        );
}

function BoxGroup({
    group,
    first,
    searching,
    box,
    now,
    selection,
    onOpen,
}: {
    group: Group;
    first: boolean;
    searching: boolean;
    box: Box;
    now: number;
    selection?: FileSelection;
    onOpen: (file: BoxFile) => void;
}): React.ReactElement {
    const [expanded, setExpanded] = useState<boolean>();
    const [showAll, setShowAll] = useState(false);
    const open = searching || (expanded ?? first);
    return (
        <section>
            <h3 className="mn_MemSection_head mn_BoxNotes_group">
                <button type="button" aria-expanded={open} onClick={() => setExpanded(!open)} disabled={searching}>
                    <span className="mn_MemSection_label">{group.repo ?? "Global CLAUDE.md"}</span>
                    <span className="mn_MemSection_count">{group.files.length}</span>
                    {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                </button>
            </h3>
            {open && (
                <ul className="mn_MemRows" role="list">
                    {(showAll ? group.files : group.files.slice(0, PAGE_SIZE)).map((file) => {
                        const selected = selection?.file.path === file.path;
                        return (
                            <li key={file.path}>
                                <button
                                    type="button"
                                    className={`mn_MemRow${selected ? " mn_MemRow_selected" : ""}`}
                                    aria-current={selected || undefined}
                                    onClick={() => onOpen(file)}
                                >
                                    <span className="mn_MemRow_title">{file.title}</span>
                                    <span className="mn_MemRow_time">
                                        {file.mtime && formatRelativeTime(file.mtime, now)}
                                    </span>
                                    <span className="mn_MemRow_meta">
                                        <span className="mn_MemRow_name">{file.file}</span>
                                        <span className="mn_MemPill">{fileType(file)}</span>
                                    </span>
                                    {file.summary && <span className="mn_BoxNotes_summary">{file.summary}</span>}
                                </button>
                            </li>
                        );
                    })}
                    {!showAll && group.files.length > PAGE_SIZE && (
                        <li className="mn_MemNotice">
                            <button type="button" className="mn_MemLink" onClick={() => setShowAll(true)}>
                                Show {group.files.length - PAGE_SIZE} more on {box.name}
                            </button>
                        </li>
                    )}
                </ul>
            )}
        </section>
    );
}

export default function BoxNotes({
    source,
    active,
    query,
    now,
    detail,
    onDetail,
    onCount,
    renderBack,
}: BoxNotesProps): React.ReactElement {
    const [roster, setRoster] = useState<Roster>();
    const [refresh, setRefresh] = useState(0);
    const [selectedBox, setSelectedBox] = useState<number>();
    const [selection, setSelection] = useState<FileSelection>();
    const [bodies] = useState(() => new Map<string, string>());
    const read = useCallback(
        async (signal: AbortSignal): Promise<void> => {
            setRoster(undefined);
            try {
                const devices = await source.listDevices();
                if (signal.aborted) return;
                const boxes = devices
                    .filter((device) => device.kind === "agent")
                    .map(toBox)
                    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
                setRoster(boxes);
                await Promise.all(
                    boxes
                        .filter((box) => !box.index)
                        .map(async (box) => {
                            const index = await boxIndex(source, box.id, signal);
                            if (!signal.aborted) {
                                setRoster((current) =>
                                    Array.isArray(current)
                                        ? current.map((item) => (item.id === box.id ? { ...box, index } : item))
                                        : current,
                                );
                            }
                        }),
                );
            } catch {
                if (!signal.aborted) setRoster("error");
            }
        },
        [source, refresh],
    );
    useVisibleWork(active, read);
    const close = (): void => {
        setSelection(undefined);
        onDetail(false);
    };
    const reload = (): void => {
        close();
        bodies.clear();
        setRefresh((value) => value + 1);
    };
    const boxes = Array.isArray(roster) ? roster : [];
    const online = boxes.filter((box) => !box.index || "files" in box.index);
    const box = online.find((item) => item.id === selectedBox) ?? online.find((item) => item.index) ?? online[0];
    const index = box?.index && "files" in box.index ? box.index : undefined;
    useLayoutEffect(() => onCount(index?.files.length), [index, onCount]);
    const search = query.trim().toLowerCase();
    const shown = useMemo(() => groups(index?.files ?? [], search), [index, search]);
    const pending = online.filter((box) => !box.index);
    const statuses = [
        ["Asleep", (code: string) => code === "agent_unreachable"],
        ["Needs a bridge update", (code: string) => code === "unknown_method"],
        [
            "Didn't answer",
            (code: string) => !["agent_unreachable", "unknown_method", "box_memory_no_wake_unavailable"].includes(code),
        ],
    ] as const;
    const unsupported = boxes.some(
        (box) => box.index && "error" in box.index && box.index.error === "box_memory_no_wake_unavailable",
    );
    const message =
        roster === "error"
            ? "Couldn't reach the journal to list your boxes."
            : !roster || (box && !index)
              ? "Asking your boxes…"
              : unsupported
                ? "Box notes need a journal update."
                : !boxes.length
                  ? "You have no boxes yet."
                  : !box
                    ? "No box notes are available."
                    : search
                      ? "No box notes match."
                      : "This box has no Claude Code memories.";

    return (
        <>
            {online.length > 0 && (
                <div className="mn_MemTypes" role="group" aria-label="Box">
                    <span className="mn_MemTypes_label" aria-hidden="true">
                        Box
                    </span>
                    {online.map((item) => (
                        <button
                            key={item.id}
                            type="button"
                            className={`mn_MemType${item.id === box?.id ? " mn_MemType_on" : ""}`}
                            aria-pressed={item.id === box?.id}
                            onClick={() => {
                                close();
                                setSelectedBox(item.id);
                            }}
                        >
                            {item.name}
                            {item.index && "files" in item.index && ` · ${item.index.files.length}`}
                        </button>
                    ))}
                </div>
            )}
            <div className="mn_MemScroll mn_BoxNotes">
                <header className="mn_BoxNotes_head">
                    <h2>On your boxes</h2>
                    {roster && (
                        <button type="button" className="mn_MemLink" onClick={reload}>
                            Refresh
                        </button>
                    )}
                </header>
                <p className="mn_BoxNotes_intro">Each box’s Claude Code memories and CLAUDE.md files. Read-only.</p>
                {shown.length > 0 && box ? (
                    shown.map((group, i) => (
                        <BoxGroup
                            key={JSON.stringify([box.id, group.repo])}
                            group={group}
                            first={i === 0}
                            searching={Boolean(search)}
                            box={box}
                            now={now}
                            selection={selection}
                            onOpen={(file) => {
                                setSelectedBox(box.id);
                                setSelection({ box, file });
                                onDetail(true);
                            }}
                        />
                    ))
                ) : (
                    <ScreenEmpty icon="memories">{message}</ScreenEmpty>
                )}
                {pending.length > 0 && (
                    <p className="mn_MemNotice" role="status">
                        Waiting for {pending.map((box) => box.name).join(", ")}…
                    </p>
                )}
                {index?.partial && (
                    <p className="mn_MemNotice" role="status">
                        Some files couldn’t be listed.
                    </p>
                )}
                {statuses.map(([label, matches]) => {
                    const names = boxes
                        .filter((box) => box.index && "error" in box.index && matches(box.index.error))
                        .map((box) => box.name);
                    return (
                        names.length > 0 && (
                            <p className="mn_MemNotice" key={label} role="status">
                                {label}: {names.join(", ")}
                            </p>
                        )
                    );
                })}
            </div>
            {detail &&
                selection &&
                createPortal(
                    <BoxNoteDetail
                        key={JSON.stringify([selection.box.id, selection.file.path])}
                        source={source}
                        active={active}
                        selection={selection}
                        bodies={bodies}
                        back={renderBack(close)}
                    />,
                    detail,
                )}
        </>
    );
}

const BODY_ERRORS: Record<string, string> = {
    agent_unreachable: "This box is asleep or offline.",
    unknown_method: "This box needs a bridge update.",
    not_found: "That file is no longer on the box.",
    forbidden: "This box won’t share that file.",
    too_large: "That file is too large to show here.",
    page_limit: "That file is too long to show here.",
    malformed: "The box sent a file this app couldn’t read.",
    box_memory_no_wake_unavailable: "Box notes need a journal update.",
};

function BoxNoteDetail({
    source,
    active,
    selection: { box, file },
    bodies,
    back,
}: {
    source: BoxNotesSource;
    active: boolean;
    selection: FileSelection;
    bodies: Map<string, string>;
    back: React.ReactNode;
}): React.ReactElement {
    const key = JSON.stringify([box.id, file.path]);
    const [body, setBody] = useState(() => bodies.get(key));
    const [error, setError] = useState<string>();
    const [tryAgain, setTryAgain] = useState(0);
    const read = useCallback(
        async (signal: AbortSignal): Promise<void> => {
            if (bodies.has(key)) return;
            setError(undefined);
            try {
                const text = await boxBody(source, box.id, file.path, signal);
                if (signal.aborted) return;
                bodies.set(key, text);
                setBody(text);
            } catch (error) {
                if (!signal.aborted) setError((error as Error).message);
            }
        },
        [source, box.id, file.path, key, bodies, tryAgain],
    );
    useVisibleWork(active, read);
    return (
        <article className="mn_MemView">
            {back}
            <div className="mn_MemView_scroll">
                <div className="mn_MemView_head">
                    <span className="mn_MemPill">{fileType(file)}</span>
                    <span className="mn_MemPill">Box note · {box.name}</span>
                    <span>Read-only</span>
                </div>
                <h2 className="mn_MemView_title">{file.title}</h2>
                <p className="mn_MemView_name">{file.file}</p>
                <div className="mn_MemView_body">
                    {body ? (
                        <MarkdownBody text={body} label="box-note" variant="document" />
                    ) : (
                        <p className="mn_MemView_empty" role="status">
                            {error
                                ? Object.hasOwn(BODY_ERRORS, error)
                                    ? BODY_ERRORS[error]
                                    : "Couldn’t read this file from the box."
                                : body === ""
                                  ? "This file is empty."
                                  : `Reading from ${box.name}…`}
                        </p>
                    )}
                    {error && (
                        <button type="button" className="mn_MemLink" onClick={() => setTryAgain((value) => value + 1)}>
                            Try again
                        </button>
                    )}
                </div>
                <dl className="mn_MemFacts">
                    {file.repo && (
                        <>
                            <dt>Repo</dt>
                            <dd>{file.repo}</dd>
                        </>
                    )}
                    <dt>Path</dt>
                    <dd className="mn_MemView_name">{file.path}</dd>
                    {file.mtime && (
                        <>
                            <dt>Updated</dt>
                            <dd>{new Date(file.mtime).toLocaleString()}</dd>
                        </>
                    )}
                </dl>
            </div>
        </article>
    );
}

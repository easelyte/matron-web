/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "../../icons";
import type { Session } from "../../types";
import { PillButton, PopoverMenu, Sheet } from "../primitives/primitives";
import { docPath, type OwnerSharing, type ShareApi, type ShareRole } from "./share-api";
import { recordShareEnd } from "./share-view";
import { useShareWrites } from "./share-write";

export function ShareAccess({
    account,
    id,
    live,
    api,
    refresh,
    ended,
    editing,
}: {
    account: Session;
    id: string;
    live: NonNullable<OwnerSharing["share"]>;
    api: ShareApi;
    refresh: () => void;
    ended?: () => void;
    editing?: boolean;
}) {
    const { share_id: shareId, recipient_label: name } = live;
    const [saved, setSaved] = useState<{ role: ShareRole; revision: number }>();
    const role = saved && saved.revision > live.revision ? saved.role : (live.role ?? "comment");
    const path = docPath(id);
    const grant = path + "/share/" + encodeURIComponent(shareId);
    const [stopping, setStopping] = useState(false);
    const anchor = useRef<HTMLButtonElement>(null);
    const [at, menu] = useState<{ x: number; y: number }>();
    const change = useShareWrites({ peer: name, refresh, editing: true })();
    const stop = useShareWrites({ peer: name, refresh })();
    const stopSharing = () => setStopping(true);
    function cancelStop() {
        stop.reset();
        setStopping(false);
    }
    function changeRole(choice: ShareRole) {
        change.reset();
        if (role === choice) return;
        void change.run(async (signal) => {
            const result = await api<{ role: ShareRole; revision: number }>(grant, {
                method: "PATCH",
                body: { role: choice },
                signal,
            });
            if (!signal.aborted) {
                setSaved(result);
                refresh();
            }
        });
    }
    const label = `Shared with ${name} · can ${role}`;
    return (
        <>
            {editing ? (
                <>
                    <button
                        ref={anchor}
                        type="button"
                        className="mn_DocsAction mn_DocShare_access"
                        aria-expanded={!!at}
                        aria-haspopup="menu"
                        onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect();
                            menu(at ? undefined : { x: box.left, y: box.bottom });
                        }}
                    >
                        <span>
                            Shared with <strong>{name}</strong> · can {role}
                        </span>
                        <ChevronDownIcon aria-hidden />
                    </button>
                    {at && (
                        <PopoverMenu
                            at={at}
                            anchor={anchor}
                            label={label}
                            items={[
                                {
                                    label: "Can comment",
                                    checked: role === "comment",
                                    icon: role === "comment" ? <CheckIcon aria-hidden /> : undefined,
                                    disabled: !!change.busy,
                                    onSelect: () => changeRole("comment"),
                                },
                                {
                                    label: "Can edit",
                                    checked: role === "edit",
                                    icon: role === "edit" ? <CheckIcon aria-hidden /> : undefined,
                                    disabled: !!change.busy,
                                    onSelect: () => changeRole("edit"),
                                },
                                {
                                    label: "Stop sharing",
                                    destructive: true,
                                    separated: true,
                                    disabled: !!change.busy,
                                    onSelect: stopSharing,
                                },
                            ]}
                            onClose={(reason) => {
                                menu(undefined);
                                if (reason !== "outside") anchor.current?.focus();
                            }}
                        />
                    )}
                    {change.error && <span role="alert">{change.error}</span>}
                </>
            ) : (
                <>
                    <span>
                        <strong>Shared with {name}</strong> · can comment
                    </span>
                    <button type="button" className="mn_DocsAction mn_DocShare_stop" onClick={stopSharing}>
                        Stop sharing
                    </button>
                </>
            )}
            {stopping && (
                <Sheet
                    confirmation
                    className={editing ? "mn_DocShare_picker mn_DocShare_sharePicker" : undefined}
                    title="Stop sharing?"
                    busy={!!stop.busy}
                    onClose={cancelStop}
                    footer={
                        <>
                            <PillButton variant="outline" disabled={!!stop.busy} onClick={cancelStop}>
                                Cancel
                            </PillButton>
                            <PillButton
                                className="mn_PillButton_danger"
                                disabled={!!stop.busy}
                                onClick={() => {
                                    void stop.run(async (signal) => {
                                        const current = (await api<OwnerSharing>(path + "/sharing", { signal })).share;
                                        if (signal.aborted) return;
                                        if (current?.share_id !== shareId) {
                                            cancelStop();
                                            refresh();
                                            return;
                                        }
                                        await api(grant, { method: "DELETE", signal });
                                        if (!signal.aborted) {
                                            recordShareEnd(account, shareId, id);
                                            cancelStop();
                                            ended?.();
                                        }
                                    });
                                }}
                            >
                                {stop.error ? "Retry" : "Stop sharing"}
                            </PillButton>
                        </>
                    }
                >
                    <p className="mn_SheetText">
                        {editing
                            ? `${name} and ${name}'s agent will lose access to this document and its comments. Copies they already made stay with them.`
                            : `${name} will lose access to this document and its comments. You can still see the comments.`}
                    </p>
                    {stop.error && <p role="alert">{stop.error}</p>}
                </Sheet>
            )}
        </>
    );
}

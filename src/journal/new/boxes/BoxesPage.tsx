/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import "./boxes-page.pcss";
import React, { useCallback, useEffect, useState } from "react";
import type { MatronJournalClient } from "../../client";
import { CloseIcon } from "../../icons";
import { useLook } from "../../look";
import { ShellHistoryArrows } from "../shell/HistoryArrows";
import type { ClientState, DeviceDTO } from "../../types";
import { BoxesMount } from "./BoxesMount";

const DEVICES_REFRESH_MS = 60_000;

function useClock(intervalMs: number, active: boolean): number {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (!active) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
        return () => window.clearInterval(timer);
    }, [intervalMs, active]);
    return now;
}

export function BoxesPage({ client, state }: { client: MatronJournalClient; state: ClientState }): React.ReactElement {
    const [overviewOpen, setUsageOpen] = useState(false);
    const now = useClock(15_000, !overviewOpen);
    const [devices, setDevices] = useState<DeviceDTO[] | null>(null);
    const [devicesError, setDevicesError] = useState<string | null>(null);
    const loadDevices = useCallback(async (): Promise<void> => {
        try {
            const agents = await client.listAgents();
            setDevices(agents);
            setDevicesError(null);
        } catch (e) {
            setDevicesError(e instanceof Error ? e.message : "Could not load boxes.");
        }
    }, [client]);

    useEffect(() => {
        void loadDevices();
    }, [loadDevices]);

    useEffect(() => {
        if (overviewOpen) return;
        const timer = window.setInterval(() => void loadDevices(), DEVICES_REFRESH_MS);
        return () => window.clearInterval(timer);
    }, [loadDevices, overviewOpen]);

    const probeAgent = useCallback((id: number) => client.probeAgent(id), [client]);
    const usageTokens = useCallback(() => client.usageTokens(90), [client]);
    const usageHistory = useCallback(() => client.usageHistory(), [client]);
    const session = useCallback(() => client.sessionGeneration, [client]);

    // The new frame names this page Boxes, as its rail and tab bar do. There the screen's own head is
    // the one title and carries the history arrows (as For you, Memories and Search do), so the page
    // has no top bar of its own; the rail or tab bar is the way out.
    const newLook = useLook("shell") === "new";
    return (
        <div className="mj_BoxesPage" data-spec="boxes.page" data-look="new">
            {newLook ? null : (
                <div className="mj_TrackerPane_top mj_BoxesPage_top">
                    <button
                        type="button"
                        className="mj_IconButton mj_TrackerPane_close"
                        aria-label="Close ops"
                        onClick={() => client.closeOpsView()}
                    >
                        <CloseIcon />
                    </button>
                    <h1 className="mj_TrackerPane_title">Ops</h1>
                    <ShellHistoryArrows at="ops" />
                </div>
            )}
            <div className="mj_BoxesPage_body">
                <div className="mj_BoxesPage_column">
                    <BoxesMount
                        client={newLook && state.session ? client : undefined}
                        devices={devices}
                        error={devicesError}
                        state={state}
                        now={now}
                        probe={probeAgent}
                        reload={loadDevices}
                        usageHistory={usageHistory}
                        usageTokens={usageTokens}
                        onUsageVisible={setUsageOpen}
                        session={session}
                        headerEnd={newLook ? <ShellHistoryArrows at="ops" /> : undefined}
                    />
                </div>
            </div>
        </div>
    );
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type React from "react";

import { CHAT_PANE_NARROW_PX } from "../../chats-look";
import { usageOrderRank } from "../../status";
import type { ClientState, Conversation, SessionStatus } from "../../types";

export type HeaderFit = { step: number; vitalsHidden: boolean };

/** New look: account meters first, box vitals last (the old look keeps its own order). */
export function newHeaderMeters(meters: NonNullable<SessionStatus["limits"]>): NonNullable<SessionStatus["limits"]> {
    const rank = (meter: NonNullable<SessionStatus["limits"]>[number]): number => {
        const base = usageOrderRank(meter);
        return base < 2 ? base + 7 : base === 4 ? 5 : base === 5 ? 4 : base;
    };
    return meters
        .map((meter, index) => ({ meter, index }))
        .sort((a, b) => rank(a.meter) - rank(b.meter) || a.index - b.index)
        .map((entry) => entry.meter);
}

/** The prototype's narrow bands are measured from the natural second line, not
 * the (already clipped) line left by the previous band. Recompute on resize,
 * metadata/status changes and font load, without showing intermediate bands.
 * The pane-width bands are the fallback where there is no laid-out header. */
export function observeHeaderFit(
    header: HTMLElement,
    codex: boolean,
    contextPercent: number | undefined,
    hasMeters: boolean,
    hasRooms: boolean,
    setFit: React.Dispatch<React.SetStateAction<HeaderFit | undefined>>,
): () => void {
    let active = true;
    const measure = (): void => {
        if (!active || !header.clientWidth || window.innerWidth <= CHAT_PANE_NARROW_PX) return;
        const css = getComputedStyle(header);
        const px = (prop: string): number => parseFloat(css.getPropertyValue(prop)) || 0;
        const content = header.clientWidth - px("padding-left") - px("padding-right");
        // Source: the Claude grid (Context | Week/Fable) fits above 810px,
        // the two-cell Codex account above 670px; their vitals columns at
        // 940px and above 810px respectively.
        const vitalsHidden = codex ? content <= 810 : content < 940;
        let step = 0;
        if (content <= (codex ? 670 : 810)) {
            const meta = header.querySelector<HTMLElement>(".mj_HeaderMeta");
            const avatar = header.querySelector<HTMLElement>(".mn_ChatAvatar");
            const button = header.querySelector<HTMLElement>(".mj_HeaderControls .mj_IconButton");
            if (!meta || !avatar || !button) return;
            // Measure the untruncated line in its actual fonts. Absolute layout
            // prevents the intrinsic width from affecting the header's tracks.
            const saved = meta.style.cssText;
            meta.style.position = "absolute";
            meta.style.width = "max-content";
            meta.style.maxWidth = "none";
            meta.style.contain = "none";
            const natural = meta.getBoundingClientRect().width;
            meta.style.cssText = saved;
            const gap = px("column-gap");
            const controls = header.querySelector<HTMLElement>(".mj_HeaderControls");
            const buttonGap = controls ? parseFloat(getComputedStyle(controls).columnGap) || 0 : 0;
            const buttonWidth = button.getBoundingClientRect().width;
            // 16px of clearance from the second line before the next control.
            // Back stays where the app places it; do not count it as a control
            // in the prototype's fitting algorithm.
            const available = content - avatar.getBoundingClientRect().width - gap - natural - 16;
            let count = 4 + Number(hasRooms) + Number(contextPercent !== undefined) + Number(hasMeters);
            const controlsWidth = (): number => count * buttonWidth + (count - 1) * buttonGap;
            // The remaining Context cell has ordinary 8px label/track/value
            // gaps. Measure its figure because a 100% reading is wider.
            const canvas = document.createElement("canvas").getContext("2d");
            const font = getComputedStyle(meta);
            let contextWidth = 0;
            if (canvas && contextPercent !== undefined) {
                canvas.font = `400 ${font.fontSize} ${font.fontFamily}`;
                const label = canvas.measureText("Context").width;
                canvas.font = `500 ${font.fontSize} ${font.fontFamily}`;
                // The visible figure uses tabular numbers; Canvas has no
                // font-variant-numeric setting. The font's zero has that
                // advance (unlike the narrower proportional 1).
                const digits = String(Math.round(contextPercent)).replace(/\d/g, "0");
                const percent = canvas.measureText(`${digits}%`).width;
                contextWidth = label + 44 + percent + 16;
            }
            step = 1;
            if (!contextWidth || available < controlsWidth() + gap + contextWidth) {
                step = 2;
                if (available < controlsWidth()) {
                    step = 3;
                    count -= Number(hasRooms);
                    if (available < controlsWidth()) {
                        step = 4;
                        count -= Number(contextPercent !== undefined);
                        if (available < controlsWidth()) step = 5;
                    }
                }
            }
        }
        setFit((prev) => (prev?.step === step && prev.vitalsHidden === vitalsHidden ? prev : { step, vitalsHidden }));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(header);
    void document.fonts?.ready.then(measure);
    return () => {
        active = false;
        observer?.disconnect();
    };
}

// First shed the box vitals, then the other account cells, then Context.
// The details disclosure always receives all meters.
export function visibleHeaderMeters(
    meters: NonNullable<SessionStatus["limits"]>,
    narrow: boolean,
    step: number,
    vitalsHidden?: boolean,
): NonNullable<SessionStatus["limits"]> {
    return narrow || step >= 2
        ? []
        : step === 1
          ? meters.filter((meter) => meter.id === "context")
          : vitalsHidden
            ? meters.filter((meter) => meter.id !== "host_cpu" && meter.id !== "host_ram")
            : meters;
}

/** The new header's owning-box name, including durable and roster fallbacks. */
export function headerBoxName(state: ClientState, conversation?: Conversation): string | undefined {
    return (
        state.agents.find((agent) => agent.device_id === conversation?.agent_device_id)?.name?.trim() ||
        state.agentDevices?.find((agent) => agent.device_id === conversation?.agent_device_id)?.name?.trim() ||
        conversation?.agent_device_name?.trim()
    );
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import type { MatronJournalClient } from "../../client";
import { AnthropicMark, BranchIcon, CloseIcon, OpenAIMark } from "../../icons";
import { ShellHistoryArrows } from "../shell/HistoryArrows";
import { chatTopicTitle } from "./titles";
import { type HelperEventSource, subagentStatus } from "../../subagent-card";
import { formatDuration } from "../../turn-grouping";
import type { Conversation, JournalEvent } from "../../types";
import { V6Icon } from "../../v6-icons";
import { agentName } from "./screen-model";

const statusLabel = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped", idle: "Idle" };

export function helperDuration(child: Conversation): string | undefined {
    return child.last_ts != null && child.last_ts >= child.created_at
        ? formatDuration(child.last_ts - child.created_at)
        : undefined;
}

export function helperModel(client: MatronJournalClient, child: Conversation): string | undefined {
    const model = client.cachedSessionStatus?.(child.id)?.model;
    return model ? agentName(model, model) : undefined;
}

/** Prefer the helper's actual model, falling back to its own backend (never the parent's). */
export function helperProvider(model?: string | null, agentKind?: string | null): "anthropic" | "openai" | undefined {
    for (const value of [model, agentKind]) {
        if (!value) continue;
        if (/\b(claude|anthropic|opus|sonnet|haiku|fable)\b/i.test(value)) return "anthropic";
        if (/\b(codex|gpt|openai|astra|sol|o\d)\b/i.test(value)) return "openai";
    }
    return undefined;
}

// Older children have no backend field. Only trust the suffix under this exact parent.
function childProvider({ id, parent_convo_id: parent }: Conversation) {
    if (!parent || !id.startsWith(parent + ":")) return undefined;
    const suffix = id.slice(parent.length);
    if (/^:(codex:|sub:codex-)[^:]+$/.test(suffix)) return "openai";
    if (/^:sub:a[0-9a-f]{16}$/.test(suffix)) return "anthropic";
    return undefined;
}

function RunningArc(): React.ReactElement {
    const ref = React.useRef<SVGSVGElement>(null);
    React.useEffect(() => {
        const ring = ref.current;
        if (!ring || typeof IntersectionObserver === "undefined") return;
        const observer = new IntersectionObserver(([entry]) => {
            ring.style.animationPlayState = entry.isIntersecting ? "running" : "paused";
        });
        observer.observe(ring);
        return () => observer.disconnect();
    }, []);
    return (
        <svg ref={ref} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <circle cx="8" cy="8" r="6.2" opacity=".3" />
            <path d="M8 1.8A6.2 6.2 0 0 1 14.2 8" />
        </svg>
    );
}

export function HelperGlyph({
    child,
    client,
    model,
}: {
    child?: Conversation;
    client?: Pick<HelperEventSource, "cachedSessionStatus">;
    model?: string;
}): React.ReactElement {
    const status = child ? subagentStatus(child) : "running";
    const provider =
        child &&
        (helperProvider(model ?? client?.cachedSessionStatus?.(child.id)?.model, child.agent_kind) ??
            childProvider(child));
    const glyph = (
        <span className={`mn_HelperGlyph mn_HelperGlyph_${status}`} aria-hidden="true">
            {status === "running" && <RunningArc />}
            {status === "done" ? <V6Icon name="check" /> : status === "failed" ? <V6Icon name="x" /> : null}
        </span>
    );
    if (!provider) return glyph;
    const Mark = provider === "anthropic" ? AnthropicMark : OpenAIMark;
    return (
        <span className="mn_HelperProvider" data-provider={provider} aria-hidden="true">
            <Mark />
            {glyph}
        </span>
    );
}

export function HelperLabel(): React.ReactElement {
    return (
        <>
            <BranchIcon />
            Sub-agents
        </>
    );
}

export function HelperChip({
    child,
    client,
    metadata = false,
}: {
    child: Conversation;
    client: MatronJournalClient;
    metadata?: boolean;
}): React.ReactElement {
    return (
        <>
            <HelperGlyph child={child} client={client} />
            <span className="mj_SubagentPill_name">{chatTopicTitle(child)}</span>
            {metadata && <HelperMeta child={child} client={client} />}
        </>
    );
}

export function HelperMeta({
    child,
    client,
    state = false,
}: {
    child: Conversation;
    client?: MatronJournalClient;
    state?: boolean;
}): React.ReactElement {
    const model = client && helperModel(client, child);
    const duration = helperDuration(child);
    return (
        <>
            {model && <small className="mn_HelperMeta">{model}</small>}
            {state && (
                <small className={`mn_HelperMeta mn_HelperState_${subagentStatus(child)}`}>
                    {statusLabel[subagentStatus(child)]}
                </small>
            )}
            {duration && <small className="mn_HelperMeta mn_HelperDuration">{duration}</small>}
        </>
    );
}

export function HelperPaneScrim({ client }: { client: MatronJournalClient }): React.ReactElement {
    return (
        <div
            data-look="new"
            className="mn_HelperPaneScrim"
            aria-hidden="true"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => client.closeSubChat()}
        />
    );
}

export function HelperPaneHeader({
    child,
    title,
    siblings,
    childId,
    client,
    closeRef,
    events,
}: {
    child?: Conversation;
    title: string;
    siblings: Conversation[];
    childId: string;
    client: MatronJournalClient;
    closeRef: React.Ref<HTMLButtonElement>;
    events?: JournalEvent[];
}): React.ReactElement {
    const status = client.cachedSessionStatus?.(childId);
    const context = status?.context;
    const switcherRef = React.useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        const switcher = switcherRef.current;
        const pane = switcher?.parentElement;
        const header = switcher?.previousElementSibling;
        if (!switcher || !pane || !header) return;
        const measure = () => {
            const left = switcher.scrollLeft;
            const phone = window.innerWidth < 600;
            switcher.toggleAttribute("data-single-row", phone);
            // Reserve enough height to read and scroll the transcript below the wrapped chips.
            if (phone || pane.clientHeight - header.clientHeight - switcher.offsetHeight < 80) {
                switcher.setAttribute("data-single-row", "");
                if (left) switcher.scrollLeft = left;
            }
        };
        measure();
        if (typeof ResizeObserver === "undefined") {
            window.addEventListener("resize", measure);
            return () => window.removeEventListener("resize", measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(pane);
        observer.observe(header);
        observer.observe(switcher);
        return () => observer.disconnect();
    }, [siblings]);
    const eventModel = React.useMemo(() => {
        for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
            const event = events![i];
            if (event.sender.startsWith("agent:") && typeof event.payload.model === "string")
                return event.payload.model;
        }
        return undefined;
    }, [events]);
    const model = status?.model || eventModel;
    const meta = [
        model ? agentName(model, model) : undefined,
        child && statusLabel[subagentStatus(child)],
        child && helperDuration({ ...child, last_ts: child.last_ts ?? events?.at(-1)?.ts }),
    ]
        .filter(Boolean)
        .join(" · ");
    return (
        <>
            <header className="mj_SubChatPane_header">
                <div className="mj_SubChatPane_heading">
                    <h2 className="mj_SubChatPane_title">
                        {child ? <HelperGlyph child={child} model={model} /> : <V6Icon name="branch" />}
                        <span className="mj_SubChatPane_titleText">{title}</span>
                    </h2>
                    <span className="mj_SubChatPane_state">
                        {meta} <span className="mn_HelperReadOnly">Read-only</span>
                    </span>
                    {context && (
                        <span className="mn_HelperContext">
                            <meter
                                min={0}
                                max={100}
                                low={50}
                                high={80}
                                optimum={0}
                                value={context.pct}
                                aria-label="Context used"
                            />{" "}
                            {Math.round(context.tokens / 1000)}k/{Math.round(context.window / 1000)}k ·{" "}
                            {Math.round(context.pct)}%
                        </span>
                    )}
                </div>
                <button
                    ref={closeRef}
                    type="button"
                    className="mj_IconButton mj_SubChatPane_close"
                    aria-label="Close subagent"
                    onClick={() => client.closeSubChat()}
                >
                    <CloseIcon />
                </button>
                <ShellHistoryArrows at="subchat" />
            </header>
            <div ref={switcherRef} className="mn_HelperSwitch" role="group" aria-label="Switch subagent">
                {[...siblings]
                    .sort((a, b) => Number(b.session_state === "running") - Number(a.session_state === "running"))
                    .map((sibling) => (
                        <button
                            key={sibling.id}
                            type="button"
                            className="mj_SubagentPill"
                            aria-current={sibling.id === childId ? "true" : undefined}
                            aria-label={`${chatTopicTitle(sibling)}, ${statusLabel[subagentStatus(sibling)]}`}
                            onClick={() => client.openSubChat(sibling.id)}
                        >
                            <HelperChip child={sibling} client={client} />
                        </button>
                    ))}
            </div>
        </>
    );
}

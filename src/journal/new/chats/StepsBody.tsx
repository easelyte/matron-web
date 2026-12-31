/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useId, useMemo, useRef, useState } from "react";
import {
    formatDuration,
    groupTurn,
    passingRerun,
    liveLine,
    stepCount,
    stepSentence,
    stepsOf,
    turnIssues,
    type Step,
} from "../../turn-grouping";
import { describeStep, PHRASE_ICON } from "../../step-categories";
import { V6Icon } from "../../v6-icons";
import { SLOW_AFTER_S, STEP_CAP, type TurnCardProps } from "../../turn-card";
import { docSentence, isDocStep, stepsSummary, workEnded } from "./screen-model";
import { useActivityNow } from "./ChatScreen";

interface StepGroup {
    steps: readonly Step[];
    label: string;
}

const sentence = (step: Step): string => (isDocStep(step) ? docSentence(step) : stepSentence(step));

/** Keep completed runs grouped, but never fold an in-flight or failed step into a tick. */
function stepGroups(steps: readonly Step[]): StepGroup[] {
    return groupTurn(steps.filter((step) => step.status !== "running")).flatMap((entry) => {
        if (entry.type !== "group") return [];
        if (entry.steps.some((step) => step.status !== "ok" || isDocStep(step)))
            return entry.steps.map((step) => ({ steps: [step], label: sentence(step) }));
        return [{ steps: entry.steps, label: entry.sentence.replace(/^Looked through /, "Read ") }];
    });
}

export function StepsCard({
    turnKey,
    items,
    mode,
    running,
    runningSince,
    renderDetail,
    onStop,
}: TurnCardProps): React.ReactElement {
    const [open, setOpen] = useState(false);
    const active = mode === "running";
    const now = useActivityNow(active && runningSince !== undefined);
    const id = useId();
    const steps = useMemo(() => stepsOf(items), [items]);
    const groups = useMemo(() => stepGroups(steps), [steps]);
    const liveGroup =
        active && running
            ? {
                  steps: [running],
                  label: liveLine(running)
                      .replace(/…$/, "")
                      .replace(/^Working$/, "Running a command"),
              }
            : null;
    const rows = liveGroup ? [...groups, liveGroup] : groups;
    const count = stepCount(rows.length);
    const summary = stepsSummary(liveGroup ? [...steps, ...liveGroup.steps] : steps);
    const elapsedS = runningSince === undefined ? 0 : Math.max(0, Math.floor((now - runningSince) / 1000));
    const slow = active && elapsedS >= SLOW_AFTER_S;
    const state = slow ? "slow" : mode;
    // What the folded card says in place of the number of steps.
    const ended = active || mode === "waiting" ? undefined : mode === "stopped" ? "Stopped" : workEnded(steps);
    const status = active
        ? "Working"
        : mode === "waiting"
          ? "Waiting for you"
          : ended
            ? ended
            : turnIssues(items)
              ? "Done with a problem along the way"
              : "Done";
    return (
        <section
            className={`mj_TurnCard mn_StepsCard mj_TurnCard_${state}${open ? " is-open" : ""}`}
            aria-label="Agent steps"
            data-turn={turnKey}
        >
            <div className="mj_TurnCard_row">
                <button
                    type="button"
                    className="mj_TurnCard_toggle"
                    aria-label={open ? "Hide steps" : "Show steps"}
                    aria-expanded={open}
                    aria-controls={id}
                    aria-describedby={id + "-status"}
                    onClick={() => setOpen(!open)}
                >
                    {active && (!open || !running) ? (
                        <span className="mj_TurnCard_glyph" aria-hidden="true">
                            <span className="mj_TurnCard_spinner" />
                        </span>
                    ) : (
                        <V6Icon name="chev" className="mn_StepsChevron" />
                    )}
                    <span className="mj_TurnCard_meta">
                        <span className="mj_TurnCard_statusRegion" role="status" aria-live="polite" aria-atomic="true">
                            <span className="mj_SrOnly" id={id + "-status"}>
                                {status}. {count}. {summary}
                            </span>
                            <span className="mj_TurnCard_metaVisible" aria-hidden="true">
                                <span className={`mj_TurnCard_countLabel${ended ? " mn_StepsEnded" : ""}`}>
                                    {ended ?? count}
                                </span>
                                {summary && (
                                    <span className="mn_StepsSummary">
                                        {" · "}
                                        {summary}
                                    </span>
                                )}
                            </span>
                        </span>
                    </span>
                </button>
                {slow && onStop && (
                    <button type="button" className="mj_TurnCard_stop" onClick={onStop}>
                        Stop
                    </button>
                )}
            </div>
            {open && <StepsBody id={id} rows={rows} steps={steps} elapsedS={elapsedS} renderDetail={renderDetail} />}
        </section>
    );
}

function StepsBody({
    id,
    rows,
    steps,
    elapsedS,
    renderDetail,
}: {
    id: string;
    rows: readonly StepGroup[];
    steps: readonly Step[];
    elapsedS: number;
    renderDetail: (step: Step) => React.ReactNode;
}): React.ReactElement {
    const row = (group: StepGroup) => (
        <StepEntry
            key={group.steps[0].id}
            group={group}
            steps={steps}
            elapsedS={elapsedS}
            renderDetail={renderDetail}
        />
    );
    return (
        <div className="mn_StepsBody" id={id}>
            {rows.map(row)}
        </div>
    );
}

function StepEntry({
    group,
    steps,
    elapsedS,
    renderDetail,
}: {
    group: StepGroup;
    steps: readonly Step[];
    elapsedS: number;
    renderDetail: (step: Step) => React.ReactNode;
}): React.ReactElement {
    const [expanded, setExpanded] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const detailId = useId();
    const step = group.steps[0];
    const running = step.status === "running";
    const failed = step.status === "failed" || step.status === "stopped";
    const duration = group.steps.every((s) => s.ms !== undefined)
        ? group.steps.reduce((sum, s) => sum + (s.ms ?? 0), 0)
        : undefined;
    const close = () => {
        setExpanded(false);
        trigger.current?.focus();
    };
    const rerun = expanded && passingRerun(step, steps);
    return (
        <>
            <button
                ref={trigger}
                type="button"
                className="mn_StepRow"
                data-status={step.status}
                disabled={running}
                aria-expanded={running ? undefined : expanded}
                aria-controls={running ? undefined : detailId}
                onClick={() => setExpanded(!expanded)}
            >
                <span className="mn_StepIcon" aria-hidden="true">
                    <V6Icon name={isDocStep(step) ? "pencil" : PHRASE_ICON[describeStep(step).key]} />
                </span>
                <span className="mn_StepLabel" title={group.label}>
                    {group.label}
                </span>
                <span className="mn_StepMeta">
                    {running
                        ? formatDuration(elapsedS * 1000)
                        : duration === undefined
                          ? stepCount(group.steps.length)
                          : formatDuration(duration)}
                </span>
                <span
                    className="mn_StepStatus"
                    role="img"
                    aria-label={running ? "Running" : failed ? step.status : "Done"}
                >
                    {running ? <span className="mj_TurnCard_spinner" /> : <V6Icon name={failed ? "x" : "check"} />}
                </span>
            </button>
            {expanded && !running && (
                <div
                    id={detailId}
                    onKeyDown={(event) => {
                        if (event.key !== "Escape" || event.defaultPrevented) return;
                        event.preventDefault();
                        event.stopPropagation();
                        close();
                    }}
                >
                    {group.steps.length > 1 ? (
                        <>
                            {group.steps.slice(0, showAll ? group.steps.length : STEP_CAP).map((s) => (
                                <StepEntry
                                    key={s.id}
                                    group={{ steps: [s], label: stepSentence(s) }}
                                    steps={steps}
                                    elapsedS={elapsedS}
                                    renderDetail={renderDetail}
                                />
                            ))}
                            {!showAll && group.steps.length > STEP_CAP && (
                                <button type="button" className="mj_TurnCard_more" onClick={() => setShowAll(true)}>
                                    Show all {group.steps.length}
                                </button>
                            )}
                        </>
                    ) : (
                        <div className="mj_TurnCard_deep">
                            <div className="mj_TurnCard_deepHead">
                                <button type="button" className="mj_TurnCard_back" onClick={close}>
                                    <V6Icon name="chevL" />
                                    Back to steps
                                </button>
                            </div>
                            {isDocStep(step) ? (
                                <div className="mj_TurnCard_detailText mj_StepDetail">
                                    <p>{docSentence(step)}</p>
                                </div>
                            ) : (
                                renderDetail(step)
                            )}
                            {rerun && renderDetail(rerun)}
                        </div>
                    )}
                </div>
            )}
        </>
    );
}

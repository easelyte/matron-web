/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useId, useState } from "react";
import type { FactsPatch, MissionHealth, TrackerFacts } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";
import { HEALTH_LABELS, missionHealth } from "./brief-model";

export type SaveFacts = (fields: FactsPatch) => Promise<string | null>;

const ownerNote = <p className="mn_SheetNote">Set by you. Your agent won't change it.</p>;

export function FactsSheet({
    facts,
    onSave,
    onDone,
}: {
    facts: TrackerFacts;
    onSave: SaveFacts;
    onDone: () => void;
}): React.ReactElement {
    const id = useId();
    const [base] = useState(() => ({ health: missionHealth(facts), due: facts.due ?? null }));
    const [health, setHealth] = useState(base.health);
    const [due, setDue] = useState(base.due);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const changed = health !== base.health || due !== base.due;

    const save = async (): Promise<void> => {
        setBusy(true);
        setError(null);
        const failure = await onSave({
            ...(health !== base.health ? { health } : {}),
            ...(due !== base.due ? { due } : {}),
        });
        if (failure !== null) {
            setError(failure || "Couldn't save. Try again.");
            setBusy(false);
        } else onDone();
    };

    return (
        <Sheet
            title="Health and due date"
            confirmation
            busy={busy}
            onClose={onDone}
            footer={
                <>
                    <PillButton variant="outline" disabled={busy} onClick={onDone}>
                        Cancel
                    </PillButton>
                    <PillButton variant="filled" disabled={busy || !changed} onClick={() => void save()}>
                        Save
                    </PillButton>
                </>
            }
        >
            <fieldset className="mn_FactsChoices" disabled={busy}>
                <legend className="mn_Field_label">Health</legend>
                {(Object.keys(HEALTH_LABELS) as MissionHealth[]).map((value) => (
                    <label key={value}>
                        <input type="radio" name={id} checked={health === value} onChange={() => setHealth(value)} />
                        {HEALTH_LABELS[value]}
                    </label>
                ))}
                {health && health === facts.health && facts.health_by === "user" ? ownerNote : null}
                <button
                    type="button"
                    className="mn_BriefMore"
                    aria-label="Let your agent decide health"
                    disabled={!health}
                    onClick={() => setHealth(null)}
                >
                    Let your agent decide
                </button>
            </fieldset>
            <div className="mn_Field">
                <label className="mn_Field_label" htmlFor={id}>
                    Due date
                </label>
                <input
                    id={id}
                    className="mn_Field_input"
                    type="date"
                    min="0001-01-01"
                    max="9999-12-31"
                    value={due ?? ""}
                    disabled={busy}
                    onChange={(event) => setDue(event.currentTarget.value || null)}
                />
                {due && due === facts.due && facts.due_by === "user" ? ownerNote : null}
                <button
                    type="button"
                    className="mn_BriefMore"
                    aria-label="Let your agent decide due date"
                    disabled={busy || !due}
                    onClick={() => setDue(null)}
                >
                    Let your agent decide
                </button>
            </div>
            {error && (
                <p className="mn_SheetError" role="alert">
                    {error}
                </p>
            )}
        </Sheet>
    );
}

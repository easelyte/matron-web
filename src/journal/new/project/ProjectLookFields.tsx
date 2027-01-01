/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The emoji and colour part of the Rename project sheet: what stands for a project that has no
 * picture. Loaded with the sheet, on a journal that keeps them.
 */

import React, { useId } from "react";

import { CloseIcon } from "../../icons";
import type { ProjectColour, ProjectLook } from "../../types";
import { EmojiPicker } from "../coordinator/EmojiPicker";
import "./project-look.pcss";

const COLOURS: readonly ProjectColour[] = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];

export function ProjectLookFields({
    look,
    disabled,
    onChange,
}: {
    look: Required<ProjectLook>;
    disabled: boolean;
    onChange: (look: Required<ProjectLook>) => void;
}): React.ReactElement {
    const name = useId();
    const { emoji, colour } = look;
    return (
        <fieldset className="mn_Field mn_ProjectLook" disabled={disabled}>
            <legend className="mn_Field_label">Emoji and colour</legend>
            <EmojiPicker
                emoji={emoji}
                none={{ face: <CloseIcon />, label: "No emoji" }}
                tile={emoji || "+"}
                onPick={(next) => onChange({ emoji: next, colour })}
            >
                <div className="mn_Swatches" role="radiogroup" aria-label="Colour">
                    {[...COLOURS, null].map((value) => {
                        const label = value ? value[0].toUpperCase() + value.slice(1) : "No colour";
                        return (
                            <label
                                key={label}
                                className="mn_Swatch"
                                title={label}
                                data-project-colour={value ?? undefined}
                            >
                                <input
                                    type="radio"
                                    name={name}
                                    aria-label={label}
                                    checked={value === colour}
                                    onChange={() => onChange({ emoji, colour: value })}
                                />
                                {value === colour ? emoji : !value && <CloseIcon aria-hidden />}
                            </label>
                        );
                    })}
                </div>
            </EmojiPicker>
        </fieldset>
    );
}

/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The dropdown every Settings row uses. What shows is a row button like its neighbours. The real
 * select lies unseen on top, so a tap opens the device's own picker, the keyboard and the name are
 * the select's, and its 16px text stops iOS zooming in (shell.pcss).
 */

import React from "react";

import { ChevronDownIcon } from "./icons";

export interface SettingsSelectOption {
    value: string;
    label: string;
    disabled?: boolean;
}

type Props = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "children" | "className" | "onChange" | "value"> & {
    value: string;
    options: ReadonlyArray<SettingsSelectOption>;
    onChange: (value: string) => void;
    /** What the button reads, where the chosen option's label is longer than it needs. */
    shown?: string;
};

export function SettingsSelect({ value, options, onChange, shown, ...select }: Props): React.ReactElement {
    const label = options.find((option) => option.value === value)?.label ?? value;
    return (
        <span className="mj_SettingsSheet_rowButton mj_SettingsSheet_dropdown">
            <span className="mj_SettingsSheet_dropdownValue" aria-hidden="true">
                {shown ?? label}
            </span>
            <ChevronDownIcon />
            <select {...select} value={value} title={label} onChange={(event) => onChange(event.target.value)}>
                {options.map((option) => (
                    <option key={option.value} value={option.value} disabled={option.disabled}>
                        {option.label}
                    </option>
                ))}
            </select>
        </span>
    );
}

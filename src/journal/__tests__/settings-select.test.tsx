/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The one dropdown of Settings: a button as its neighbours are, with the real select lying unseen
 * over it for the device's picker, the keyboard and the name.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { SettingsSelect } from "../SettingsSelect";

const OPTIONS = [
    { value: "", label: "Box default" },
    { value: "a", label: "A model with a very long name indeed" },
    { value: "gone", label: "Gone", disabled: true },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
});

function render(props: Partial<React.ComponentProps<typeof SettingsSelect>> = {}): HTMLSelectElement {
    act(() => root.render(<SettingsSelect value="" options={OPTIONS} onChange={() => {}} {...props} />));
    return host.querySelector("select")!;
}

const shownText = (): string | null | undefined => host.querySelector(".mj_SettingsSheet_dropdownValue")?.textContent;

it("shows the chosen option in a row button, hidden from the reader that hears the select", () => {
    const select = render();
    expect(shownText()).toBe("Box default");
    expect(host.firstElementChild?.className).toBe("mj_SettingsSheet_rowButton mj_SettingsSheet_dropdown");
    expect(host.querySelector(".mj_SettingsSheet_dropdownValue")?.getAttribute("aria-hidden")).toBe("true");
    expect(select.value).toBe("");
});

it("keeps the select's name, data attributes, options and place in the tab order", () => {
    const select = render({ "aria-label": "Default model", "aria-describedby": "help" });
    act(() =>
        root.render(
            <SettingsSelect
                value=""
                options={OPTIONS}
                onChange={() => {}}
                aria-label="Default model"
                data-setting="default_model"
            />,
        ),
    );
    expect(select.getAttribute("aria-label")).toBe("Default model");
    expect(select.dataset.setting).toBe("default_model");
    expect(select.tabIndex).toBe(0);
    expect([...select.options].map((option) => [option.value, option.disabled])).toEqual([
        ["", false],
        ["a", false],
        ["gone", true],
    ]);
});

it("reports the picked value", () => {
    const onChange = jest.fn();
    const select = render({ onChange });
    act(() => {
        select.value = "a";
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith("a");
});

it("gives a long value in full to the pointer, and a shorter face when asked", () => {
    expect(render({ value: "a" }).title).toBe("A model with a very long name indeed");
    const select = render({ value: "a", shown: "Long" });
    expect(shownText()).toBe("Long");
    expect(select.title).toBe("A model with a very long name indeed");
});

it("disables the select", () => {
    expect(render({ disabled: true }).disabled).toBe(true);
});

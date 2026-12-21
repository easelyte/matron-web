/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { copyText } from "../../../src/journal/clipboard";
import { copyMessage } from "../../../src/journal/copy-message";

test("copyText awaits clipboard and returns true", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await expect(copyText("hello")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
});

test("copyText falls back to execCommand on rejection and returns true", async () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockRejectedValue(new Error("denied")) } });
    const exec = jest.fn().mockReturnValue(true);
    (document as any).execCommand = exec;
    await expect(copyText("hello")).resolves.toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(document.querySelectorAll("textarea").length).toBe(0);
});

test("copyText returns false when both paths fail, without throwing, and cleans up the textarea", async () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockRejectedValue(new Error("x")) } });
    (document as any).execCommand = jest.fn(() => {
        throw new Error("nope");
    });
    await expect(copyText("hello")).resolves.toBe(false);
    expect(document.querySelectorAll("textarea").length).toBe(0);
});

test.each([true, false])("copyMessage starts the rich write synchronously (allowed: %s)", async (allowed) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "ClipboardItem");
    const clipboardItem = jest.fn(function (this: object, formats: Record<string, Blob>) {
        Object.assign(this, formats);
    });
    Object.defineProperty(globalThis, "ClipboardItem", { configurable: true, value: clipboardItem });
    const write = allowed ? jest.fn().mockResolvedValue(undefined) : jest.fn().mockRejectedValue(new Error("denied"));
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { write, writeText } });
    try {
        const copied = copyMessage("**sample**");
        expect(write).toHaveBeenCalledTimes(1);
        const [item] = write.mock.calls[0][0];
        expect(Object.keys(item)).toEqual(["text/html", "text/plain"]);
        const read = (blob: Blob) =>
            new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.readAsText(blob);
            });
        await expect(read(item["text/html"])).resolves.toBe("<p><strong>sample</strong></p>");
        await expect(read(item["text/plain"])).resolves.toBe("sample");
        await expect(copied).resolves.toBe(true);
        if (allowed) expect(writeText).not.toHaveBeenCalled();
        else expect(writeText).toHaveBeenCalledWith("sample");
    } finally {
        if (original) Object.defineProperty(globalThis, "ClipboardItem", original);
        else Reflect.deleteProperty(globalThis, "ClipboardItem");
    }
});

test.each([true, false])("the legacy copy event sets both types and cleans up (success: %s)", async (success) => {
    Object.assign(navigator, { clipboard: undefined });
    const setData = jest.fn();
    const dispatchCopy = () => {
        const event = new Event("copy", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: { setData } });
        document.querySelector("textarea")?.dispatchEvent(event) ?? document.dispatchEvent(event);
        return event.defaultPrevented;
    };
    (document as any).execCommand = jest.fn(() => {
        const copied = dispatchCopy();
        if (!success) throw new Error("denied");
        return copied;
    });
    const copied = copyMessage("**sample**");
    expect(setData.mock.calls).toEqual([
        ["text/html", "<p><strong>sample</strong></p>"],
        ["text/plain", "sample"],
    ]);
    await expect(copied).resolves.toBe(success);
    expect(dispatchCopy()).toBe(false);
    expect(setData).toHaveBeenCalledTimes(2);
});

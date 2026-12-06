/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { formatBytes } from "../components";
import { formatMediaSize } from "../media-viewer";
import { formatSize } from "../handover-card";
import { humanizeSize } from "../tracker/format";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

describe("decimal size labels roll over at unit boundaries", () => {
    const style: Array<[string, (n: number) => string | undefined]> = [
        ["formatBytes", formatBytes],
        ["formatMediaSize", formatMediaSize],
        ["formatSize", formatSize],
    ];

    it.each(style)("%s", (_name, fn) => {
        expect(fn(999)).toBe("999 B");
        expect(fn(1000)).toBe("1 KB");
        expect(fn(999_499)).toBe("999 KB");
        expect(fn(999_500)).toBe("1.0 MB");
        expect(fn(999_600)).toBe("1.0 MB");
        expect(fn(999_999)).toBe("1.0 MB");
        expect(fn(1_000_000)).toBe("1.0 MB");
        expect(fn(1_500_000)).toBe("1.5 MB");
    });

    it("humanizeSize", () => {
        expect(humanizeSize(999)).toBe("999 B");
        expect(humanizeSize(1000)).toBe("1 KB");
        expect(humanizeSize(999_499)).toBe("999.5 KB");
        expect(humanizeSize(999_600)).toBe("999.6 KB");
        expect(humanizeSize(999_949)).toBe("999.9 KB");
        expect(humanizeSize(999_950)).toBe("1 MB");
        expect(humanizeSize(999_999)).toBe("1 MB");
        expect(humanizeSize(999_950_000)).toBe("1 GB");
        expect(humanizeSize(999_999_999_999)).toBe("1 TB");
    });
});

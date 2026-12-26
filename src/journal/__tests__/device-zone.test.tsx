/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act, memo, useContext } from "react";
import { createRoot } from "react-dom/client";

import { relativeDayLabel } from "../components";
import { DeviceZone, useDeviceZone } from "../use-minute-clock";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

it("updates a mounted sidebar label on a name or offset change, even on the same day", () => {
    jest.useFakeTimers();
    const root = createRoot(document.createElement("div"));
    const IntlFormat = Intl.DateTimeFormat;
    let zone = "UTC";
    jest.spyOn(Intl, "DateTimeFormat").mockImplementation(
        (locale, options) => new IntlFormat(locale, { timeZone: zone, ...options }),
    );
    const offset = jest.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(0);
    const now = new Date(2026, 6, 1, 12).getTime();
    const labels: string[] = [];
    const Row = memo(function Row() {
        useContext(DeviceZone);
        labels.push(relativeDayLabel(now, now));
        return null;
    });
    function App() {
        return (
            <DeviceZone value={useDeviceZone()}>
                <Row />
            </DeviceZone>
        );
    }
    try {
        act(() => root.render(<App />));
        act(() => {
            window.dispatchEvent(new Event("focus"));
        });
        expect(labels).toHaveLength(1);
        zone = "Europe/London";
        act(() => {
            window.dispatchEvent(new Event("focus"));
        });
        expect(labels[1]).toBeDefined();
        expect(labels[1]).not.toBe(labels[0]);
        offset.mockReturnValue(-60);
        act(() => {
            document.dispatchEvent(new Event("visibilitychange"));
        });
        expect(labels).toHaveLength(3);
        zone = "Asia/Tokyo";
        act(() => {
            jest.advanceTimersByTime(60_000);
        });
        expect(labels).toHaveLength(4);
        expect(labels[3]).not.toBe(labels[2]);
    } finally {
        act(() => root.unmount());
        jest.restoreAllMocks();
        jest.useRealTimers();
    }
});

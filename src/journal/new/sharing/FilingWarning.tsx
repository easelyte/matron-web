/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
export function FilingWarning({ notice, note }: { notice?: string; note?: boolean }) {
    return notice ? <p className={note ? "mn_SheetNote" : "mn_SheetText"}>{notice}</p> : null;
}

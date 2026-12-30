/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useState, type ReactNode } from "react";
import { ChevronDownIcon, CloseIcon } from "../../icons";
import { FORMATS, validEmail, type GoogleAccount, type GooglePerson, type GoogleRole } from "./google-api";
import { initial } from "./google-names";
import { MenuButton, RoleMenu } from "./google-ui";

const MAX_PEOPLE = 20;
const pick = "Choose a Google account";

export function AccessChoice({
    anyone,
    onChange,
    disabled,
}: {
    anyone: boolean;
    onChange: (anyone: boolean) => void;
    disabled?: boolean;
}) {
    const choice = (value: boolean, label: string) => (
        <label>
            <input
                type="radio"
                name="google-access"
                checked={anyone === value}
                disabled={disabled}
                onChange={() => onChange(value)}
            />
            {label}
        </label>
    );
    return (
        <div className="mn_Google_field" role="group" aria-label="Who can open it">
            <span className="mn_Google_label">Who can open it</span>
            <div className="mn_Google_access">
                {choice(false, "Only people I invite")}
                {choice(true, "Anyone with the link")}
            </div>
        </div>
    );
}

export type Access = { people: GooglePerson[]; anyone: GoogleRole | null };

/** What the owner has chosen so far. Kept by the window, so another tab and back loses nothing. */
export interface FormState {
    account?: string;
    format?: string;
    emails: string[];
    typed: string;
    role: GoogleRole;
    anyone: boolean;
    link: GoogleRole;
}
export const newForm = (email?: string): FormState => ({
    emails: email ? [email] : [],
    typed: "",
    role: "commenter",
    anyone: false,
    link: "reader",
});

/** Every address in the form, the one still being typed included; undefined while one isn't an address. */
export function formAccess({ emails, typed, role, anyone, link }: FormState): Access | undefined {
    if (anyone) return { people: [], anyone: link };
    const last = typed.trim().toLowerCase();
    if (last && !validEmail(last)) return;
    const all = [...new Set(last ? [...emails, last] : emails)];
    return all.length && all.length <= MAX_PEOPLE
        ? { people: all.map((email) => ({ email, role })), anyone: null }
        : undefined;
}

function Emails({
    form,
    change,
    disabled,
}: {
    form: FormState;
    change: (next: Partial<FormState>) => void;
    disabled: boolean;
}) {
    const [bad, setBad] = useState(false);
    function take(text: string) {
        const parts = text
            .toLowerCase()
            .split(/[\s,;]+/)
            .filter(Boolean);
        const emails = parts.filter(validEmail);
        const rest = parts.filter((part) => !validEmail(part)).join(" ");
        setBad(!!rest);
        change({ emails: [...new Set([...form.emails, ...emails])], typed: rest });
    }
    return (
        <div
            className="mn_Google_emails"
            onMouseDown={(event) => {
                if (event.target !== event.currentTarget) return;
                event.preventDefault();
                event.currentTarget.querySelector("input")?.focus();
            }}
        >
            {form.emails.map((email) => (
                <button
                    key={email}
                    type="button"
                    className="mn_PillButton mn_PillButton_outline"
                    aria-label={`Remove ${email}`}
                    disabled={disabled}
                    onClick={(event) => {
                        const field = event.currentTarget.parentElement?.querySelector("input");
                        change({ emails: form.emails.filter((other) => other !== email) });
                        field?.focus();
                    }}
                >
                    {email}
                    <CloseIcon aria-hidden />
                </button>
            ))}
            <input
                aria-label={form.emails.length ? "Another email address" : "Email address"}
                aria-invalid={bad || undefined}
                // An email field drops the space that ends an address before we see it.
                type="text"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="off"
                placeholder={form.emails.length ? "" : "Email address"}
                value={form.typed}
                disabled={disabled}
                onChange={(event) => {
                    setBad(false);
                    if (/[\s,;]/.test(event.target.value)) take(event.target.value);
                    else change({ typed: event.target.value });
                }}
                onPaste={(event) => {
                    const text = event.clipboardData.getData("text");
                    if (!/[\s,;]/.test(text.trim())) return;
                    event.preventDefault();
                    take(form.typed + text);
                }}
                onBlur={() => form.typed && take(form.typed)}
                onKeyDown={(event) => {
                    if (event.key === "Enter" && form.typed) {
                        event.preventDefault();
                        take(form.typed);
                    } else if (event.key === "Backspace" && !form.typed && form.emails.length)
                        change({ emails: form.emails.slice(0, -1) });
                }}
            />
        </div>
    );
}

/** The first share: which account, who, and what they can do. */
export function GoogleForm({
    form,
    change,
    accounts,
    account,
    formats,
    format,
    connectAnother,
    disabled,
    children,
}: {
    form: FormState;
    change: (next: Partial<FormState>) => void;
    accounts: GoogleAccount[];
    /** Absent until one is chosen. */
    account?: GoogleAccount;
    formats: string[];
    format: string;
    /** Absent when the question names the account. */
    connectAnother?: () => void;
    disabled: boolean;
    children?: ReactNode;
}) {
    return (
        <div className="mn_Google_fields">
            {formats.length > 1 && (
                <div className="mn_Google_format">
                    <span className="mn_Google_label">What to make</span>
                    <div className="mn_Seg" role="group" aria-label="What to make">
                        {formats.map((entry) => (
                            <button
                                type="button"
                                key={entry}
                                className={`mn_Seg_item${entry === format ? " mn_Seg_item_on" : ""}`}
                                aria-pressed={entry === format}
                                disabled={disabled}
                                onClick={() => change({ format: entry })}
                            >
                                {FORMATS[entry]}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            <div className="mn_Google_field">
                <span className="mn_Google_label">From</span>
                <MenuButton
                    label={account ? `From ${account.company}, ${account.email}` : pick}
                    className="mn_DocShare_contact mn_Google_account"
                    disabled={disabled}
                    items={[
                        ...accounts.map((entry) => ({
                            label: `${entry.company} · ${entry.email}`,
                            checked: entry.id === account?.id,
                            onSelect: () => change({ account: entry.id }),
                        })),
                        ...(connectAnother
                            ? [{ label: "Connect another account", separated: true, onSelect: connectAnother }]
                            : []),
                    ]}
                >
                    {account && (
                        <span className="mn_ShareAvatar" aria-hidden>
                            {initial(account.company)}
                        </span>
                    )}
                    <span>
                        <strong>{account?.company ?? pick}</strong>
                        {account && <small>{account.email}</small>}
                    </span>
                    <ChevronDownIcon aria-hidden />
                </MenuButton>
            </div>
            <div className="mn_Google_field">
                <AccessChoice anyone={form.anyone} disabled={disabled} onChange={(anyone) => change({ anyone })} />
                <div className="mn_Google_recipient">
                    {!form.anyone && <Emails form={form} change={change} disabled={disabled} />}
                    <RoleMenu
                        value={form.anyone ? form.link : form.role}
                        disabled={disabled}
                        onChange={(role) => change(form.anyone ? { link: role } : { role })}
                    />
                </div>
            </div>
            <p className="mn_DocShare_shareExplanation">
                This makes a copy in Google Drive. Later changes here don’t show there until you update it.
            </p>
            {children}
        </div>
    );
}

/** Which company to sign in to, when the journal knows several. */
export function CompanyChoice({
    apps,
    chosen,
    choose,
    disabled,
}: {
    apps: { id: string; company: string }[];
    chosen?: string;
    choose: (id: string) => void;
    disabled: boolean;
}) {
    return (
        <div className="mn_DocShare_contacts" role="group" aria-label="Company">
            {apps.map(({ id, company }) => (
                <label className="mn_DocShare_contact mn_Google_company" key={id}>
                    <input
                        type="radio"
                        name="google-company"
                        checked={id === chosen}
                        disabled={disabled}
                        onChange={() => choose(id)}
                    />
                    <span className="mn_ShareAvatar" aria-hidden>
                        {initial(company)}
                    </span>
                    <span>
                        <strong>
                            <bdi>{company}</bdi>
                        </strong>
                    </span>
                </label>
            ))}
        </div>
    );
}

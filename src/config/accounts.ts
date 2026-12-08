/**
 * The list of accounts to back up, kept in accounts.json. Passwords are
 * never stored: they are asked for on every run.
 */

import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';

export interface Account {
    /** The email address, which also names the account's backup. */
    email: string;
    /** IMAP host, e.g. mail.example.com on SiteGround. */
    host: string;
    port: number;
    /** Use TLS from the start (port 993). */
    secure: boolean;
    /** IMAP login, usually the email address. */
    username: string;
    /** Encrypt this account's backup with a passphrase. */
    encrypt: boolean;
}

export const IMAP_TLS_PORT = 993;

/**
 * The folder name of an account's backup: its email address, lower-cased,
 * with anything unsafe in a path replaced.
 */
export function getAccountId(email: string): string {
    return email.trim().toLowerCase().replace(/[^a-z0-9@._+-]/g, '_');
}

/** SiteGround serves IMAP from mail.<domain>. */
export function getDefaultHost(email: string): string {
    const domain = email.split('@')[1]?.trim().toLowerCase();

    return domain ? `mail.${domain}` : '';
}

export function isEmail(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** Checks one entry of accounts.json, and fills in defaults. */
export function parseAccount(value: unknown, index: number): Account {
    if (typeof value !== 'object' || value === null) {
        throw new Error(`Account ${index + 1} in accounts.json is not an object.`);
    }

    const raw = value as Record<string, unknown>;
    const email = typeof raw.email === 'string' ? raw.email.trim() : '';

    if (!isEmail(email)) {
        throw new Error(`Account ${index + 1} in accounts.json has no valid email.`);
    }

    const port = raw.port === undefined ? IMAP_TLS_PORT : Number(raw.port);

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${email}: port must be a number between 1 and 65535.`);
    }

    return {
        email,
        host: typeof raw.host === 'string' && raw.host.trim() !== '' ? raw.host.trim() : getDefaultHost(email),
        port,
        secure: raw.secure === undefined ? port === IMAP_TLS_PORT : raw.secure === true,
        username: typeof raw.username === 'string' && raw.username.trim() !== '' ? raw.username.trim() : email,
        encrypt: raw.encrypt === true,
    };
}

export async function loadAccounts(file: string): Promise<Account[]> {
    if (!existsSync(file)) {
        return [];
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
        throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
    }

    if (!Array.isArray(parsed)) {
        throw new Error(`${file} must hold a list of accounts.`);
    }

    const accounts = parsed.map((entry, index) => parseAccount(entry, index));
    const ids = new Set<string>();

    for (const account of accounts) {
        const id = getAccountId(account.email);

        if (ids.has(id)) {
            throw new Error(`${account.email} is listed twice in ${file}.`);
        }

        ids.add(id);
    }

    return accounts;
}

export async function saveAccounts(file: string, accounts: Account[]): Promise<void> {
    const temp = `${file}.tmp`;

    await writeFile(temp, `${JSON.stringify(accounts, null, 4)}\n`, 'utf8');
    await rename(temp, file);
}

/** Adds an account, or replaces the one with the same email. */
export function upsertAccount(accounts: Account[], account: Account): Account[] {
    const id = getAccountId(account.email);
    const others = accounts.filter((existing) => getAccountId(existing.email) !== id);

    return [...others, account].sort((a, b) => a.email.localeCompare(b.email));
}

export function removeAccount(accounts: Account[], email: string): Account[] {
    const id = getAccountId(email);

    return accounts.filter((existing) => getAccountId(existing.email) !== id);
}

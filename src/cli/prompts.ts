/**
 * Shared prompts. Every prompt goes through `answer`, which turns Ctrl+C
 * into a CancelledError so the CLI can stop cleanly.
 */

import { confirm, isCancel, log, password, select, text } from '@clack/prompts';

import { IMAP_TLS_PORT, getDefaultHost, isEmail } from '../config/accounts.ts';
import type { Account } from '../config/accounts.ts';
import { ImapServer } from '../mail/imap-server.ts';
import { BackupStore } from '../store/backup-store.ts';
import { WrongPassphraseError } from '../store/crypto.ts';

export class CancelledError extends Error {
    constructor() {
        super('Cancelled.');
    }
}

export function answer<T>(value: T): Exclude<T, symbol> {
    if (isCancel(value)) {
        throw new CancelledError();
    }

    return value as Exclude<T, symbol>;
}

const MAX_ATTEMPTS = 3;
export const MIN_PASSPHRASE_LENGTH = 12;

/** Asks for an account's server details. Encryption is only asked for saved accounts. */
export async function askAccountDetails(existing?: Account, options: { askEncrypt?: boolean } = {}): Promise<Account> {
    const { askEncrypt = true } = options;
    const email = answer(await text({
        message: 'Email address',
        initialValue: existing?.email,
        validate: (value) => (isEmail(value ?? '') ? undefined : 'Enter a valid email address.'),
    })).trim();
    const host = answer(await text({
        message: 'IMAP server',
        initialValue: existing?.host ?? getDefaultHost(email),
        validate: (value) => (value?.trim() ? undefined : 'Enter the server name, e.g. mail.example.com.'),
    })).trim();
    const port = Number(answer(await text({
        message: 'IMAP port (993 uses TLS)',
        initialValue: String(existing?.port ?? IMAP_TLS_PORT),
        validate: (value) => (/^\d+$/.test(value ?? '') && Number(value) <= 65535 ? undefined : 'Enter a port number.'),
    })));
    const username = answer(await text({
        message: 'Username',
        initialValue: existing?.username ?? email,
        validate: (value) => (value?.trim() ? undefined : 'Enter the username.'),
    })).trim();
    const encrypt = askEncrypt
        ? answer(await confirm({
            message: 'Encrypt this account\'s backup with a passphrase?',
            initialValue: existing?.encrypt ?? false,
        }))
        : false;

    return { email, host, port, secure: port === IMAP_TLS_PORT, username, encrypt };
}

export interface SignedIn {
    server: ImapServer;
    password: string;
}

/**
 * Asks for an account's password until it signs in, and returns the open
 * connection. Returns undefined if the user gives up.
 */
export async function connectWithPassword(account: Account): Promise<SignedIn | undefined> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const secret = answer(await password({
            message: `Password for ${account.email}`,
            validate: (value) => (value ? undefined : 'Enter the password.'),
        }));

        try {
            return { server: await ImapServer.connect({ ...account, password: secret }), password: secret };
        } catch (error) {
            log.error((error as Error).message);
        }
    }

    log.warn(`Skipping ${account.email} after ${MAX_ATTEMPTS} failed sign-ins.`);

    return undefined;
}

/** Asks for a new passphrase, twice. */
export async function askNewPassphrase(email: string): Promise<string> {
    log.info(`${email}'s backup will be encrypted. Keep the passphrase safe: without it the backup can't be read or restored.`);

    while (true) {
        const first = answer(await password({
            message: 'New passphrase',
            validate: (value) => ((value ?? '').length >= MIN_PASSPHRASE_LENGTH ? undefined : `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`),
        }));
        const second = answer(await password({ message: 'Repeat the passphrase' }));

        if (first === second) {
            return first;
        }

        log.error('The passphrases don\'t match. Try again.');
    }
}

/** Opens an existing backup, asking for its passphrase if it's encrypted. */
export async function openBackup(dir: string, email: string, encrypted: boolean): Promise<BackupStore | undefined> {
    if (!encrypted) {
        return BackupStore.open(dir);
    }

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const passphrase = answer(await password({ message: `Passphrase for ${email}'s backup` }));

        try {
            return await BackupStore.open(dir, passphrase);
        } catch (error) {
            if (!(error instanceof WrongPassphraseError)) {
                throw error;
            }

            log.error(error.message);
        }
    }

    log.warn(`Skipping ${email}'s backup after ${MAX_ATTEMPTS} wrong passphrases.`);

    return undefined;
}

export async function askChoice<T extends string>(message: string, options: { value: T; label: string; hint?: string }[]): Promise<T> {
    // clack's Option type is conditional on T, which a generic T can't satisfy.
    return answer(await select({ message, options: options as never })) as T;
}

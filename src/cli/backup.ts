/**
 * The backup command: asks for every password up front, then backs the
 * accounts up one after another, so it can run unattended once started.
 */

import { log, multiselect, note, spinner } from '@clack/prompts';

import { getAccountId, loadAccounts } from '../config/accounts.ts';
import type { Account } from '../config/accounts.ts';
import { ImapServer } from '../mail/imap-server.ts';
import { BackupStore, getBackupDir, readBackupInfo } from '../store/backup-store.ts';
import { countMessages } from '../store/manifest.ts';
import { backupAccount } from '../sync/backup.ts';
import type { BackupResult } from '../sync/backup.ts';
import { answer, askNewPassphrase, connectWithPassword, openBackup } from './prompts.ts';

export interface BackupCommandOptions {
    accountsFile: string;
    backupsDir: string;
    accounts: string[];
    all: boolean;
}

interface ReadyAccount {
    account: Account;
    password: string;
    store: BackupStore;
}

export async function runBackup(options: BackupCommandOptions): Promise<boolean> {
    const accounts = await loadAccounts(options.accountsFile);

    if (accounts.length === 0) {
        log.warn('There are no accounts yet. Add one with the accounts command first.');

        return false;
    }

    const chosen = await chooseAccounts(accounts, options);
    const ready: ReadyAccount[] = [];
    let ok = true;

    // Collect every password and passphrase first.
    for (const account of chosen) {
        const prepared = await prepareAccount(account, options.backupsDir);

        if (prepared) {
            ready.push(prepared);
        } else {
            ok = false;
        }
    }

    for (const { account, password, store } of ready) {
        const progress = spinner();

        progress.start(`Backing up ${account.email}`);

        let result: BackupResult;
        let server: ImapServer | undefined;

        try {
            server = await ImapServer.connect({ ...account, password });
            result = await backupAccount(server, store, {
                onProgress: (event) => {
                    progress.message(event.type === 'folder'
                        ? `${account.email}: ${event.path} (${event.index + 1}/${event.total})${event.toDownload > 0 ? `, ${event.toDownload} new` : ''}`
                        : `${account.email}: ${event.path}, ${event.done}/${event.total}`);
                },
            });
        } catch (error) {
            progress.error(`${account.email}: ${(error as Error).message}`);
            ok = false;

            continue;
        } finally {
            await server?.close();
        }

        const total = countMessages(await store.readManifest());

        if (result.failed.length > 0) {
            ok = false;
            progress.error(`${account.email}: finished with errors`);
            log.error(result.failed.map((failure) => `${failure.path}: ${failure.error}`).join('\n'));
        } else {
            progress.stop(`${account.email}: done`);
        }

        note(
            [
                `Folders:     ${result.folders}`,
                `New:         ${result.downloaded}`,
                `Flags fixed: ${result.updated}`,
                `In backup:   ${total}${store.encrypted ? ' (encrypted)' : ''}`,
                `Saved to:    ${store.dir}`,
            ].join('\n'),
            account.email,
        );
    }

    return ok;
}

async function chooseAccounts(accounts: Account[], options: BackupCommandOptions): Promise<Account[]> {
    if (options.all) {
        return accounts;
    }

    if (options.accounts.length > 0) {
        const wanted = new Set(options.accounts.map(getAccountId));
        const found = accounts.filter((account) => wanted.has(getAccountId(account.email)));
        const missing = options.accounts.filter((email) => !found.some((account) => getAccountId(account.email) === getAccountId(email)));

        if (missing.length > 0) {
            throw new Error(`Not in accounts.json: ${missing.join(', ')}`);
        }

        return found;
    }

    const emails = answer(await multiselect({
        message: 'Back up which accounts?',
        options: accounts.map((account) => ({ value: account.email, label: account.email })),
        initialValues: accounts.map((account) => account.email),
        required: true,
    }));

    return accounts.filter((account) => emails.includes(account.email));
}

/**
 * Checks the password and opens the backup, or returns undefined to skip
 * the account. The connection is closed again: each account reconnects
 * when its turn comes, so none sits idle long enough to be dropped.
 */
async function prepareAccount(account: Account, backupsDir: string): Promise<ReadyAccount | undefined> {
    const signedIn = await connectWithPassword(account);

    if (!signedIn) {
        return undefined;
    }

    await signedIn.server.close();

    const dir = getBackupDir(backupsDir, account.email);
    const existing = await readBackupInfo(dir);
    let store: BackupStore | undefined;

    if (existing) {
        if (account.encrypt !== Boolean(existing.key)) {
            log.warn(`${account.email}'s existing backup is ${existing.key ? 'encrypted' : 'not encrypted'}, so it stays that way. Move ${dir} elsewhere to start a new backup.`);
        }

        store = await openBackup(dir, account.email, Boolean(existing.key));
    } else {
        store = await BackupStore.openForAccount(backupsDir, account, account.encrypt ? await askNewPassphrase(account.email) : undefined);
    }

    return store ? { account, password: signedIn.password, store } : undefined;
}

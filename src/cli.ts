#!/usr/bin/env node
/**
 * Backs up IMAP mailboxes to local .eml files and restores them later.
 * See README.md, or run with --help.
 */

import { intro, log, outro } from '@clack/prompts';
import { CommanderError } from 'commander';

import { runAccounts } from './cli/accounts.ts';
import { runBackup } from './cli/backup.ts';
import { runDecrypt } from './cli/decrypt.ts';
import { ACCOUNTS_FILE, BACKUPS_DIR, EXPORTS_DIR, parseArgs } from './cli/program.ts';
import type { CommandName } from './cli/program.ts';
import { CancelledError, askChoice } from './cli/prompts.ts';
import { runRestoreCommand } from './cli/restore.ts';

let args;

try {
    args = parseArgs(process.argv.slice(2));
} catch (error) {
    process.exit(error instanceof CommanderError ? error.exitCode : 1);
}

intro('Email backup & restore');

try {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error('Run this in a terminal: passwords are asked for on every run.');
    }

    const command: Exclude<CommandName, 'menu'> = args.command === 'menu'
        ? await askChoice('What would you like to do?', [
            { value: 'backup', label: 'Back up accounts' },
            { value: 'restore', label: 'Restore a backup' },
            { value: 'accounts', label: 'Manage accounts' },
            { value: 'decrypt', label: 'Decrypt a backup to .eml files' },
        ])
        : args.command;
    let ok: boolean;

    if (command === 'accounts') {
        ok = await runAccounts(ACCOUNTS_FILE);
    } else if (command === 'restore') {
        ok = await runRestoreCommand({ accountsFile: ACCOUNTS_FILE, backupsDir: BACKUPS_DIR });
    } else if (command === 'decrypt') {
        ok = await runDecrypt(BACKUPS_DIR, EXPORTS_DIR);
    } else {
        ok = await runBackup({ accountsFile: ACCOUNTS_FILE, backupsDir: BACKUPS_DIR, accounts: args.accounts, all: args.all });
    }

    outro(ok ? 'Done.' : 'Finished with errors.');
    process.exitCode = ok ? 0 : 1;
} catch (error) {
    if (error instanceof CancelledError) {
        outro('Cancelled.');
    } else {
        log.error((error as Error).message);
        outro('Stopped.');
    }

    process.exitCode = 1;
}

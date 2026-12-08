/**
 * Command-line arguments and the paths the CLI works with.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Command } from 'commander';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ACCOUNTS_FILE = join(ROOT, 'accounts.json');
export const BACKUPS_DIR = join(ROOT, 'backups');
export const EXPORTS_DIR = join(ROOT, 'exports');

export type CommandName = 'menu' | 'accounts' | 'backup' | 'restore' | 'decrypt';

export interface ParsedArgs {
    command: CommandName;
    /** Accounts to back up, by email. Empty means ask. */
    accounts: string[];
    all: boolean;
}

export function parseArgs(argv: string[]): ParsedArgs {
    const parsed: ParsedArgs = { command: 'menu', accounts: [], all: false };
    const program = new Command()
        .name('email-backup')
        .description('Back up IMAP mailboxes (e.g. SiteGround) to local .eml files, and restore them later.\nPasswords are asked for on every run and never saved.')
        .exitOverride()
        .action(() => {});

    program.command('accounts').description('Add, edit or remove the accounts to back up').action(() => {
        parsed.command = 'accounts';
    });

    program.command('backup')
        .description('Back up accounts (only new messages are downloaded)')
        .option('-a, --account <email...>', 'accounts to back up')
        .option('--all', 'back up every account without asking which')
        .action((options: { account?: string[]; all?: boolean }) => {
            parsed.command = 'backup';
            parsed.accounts = options.account ?? [];
            parsed.all = options.all === true;
        });

    program.command('restore').description('Upload a backup to its account, or to another one').action(() => {
        parsed.command = 'restore';
    });

    program.command('decrypt').description('Export an encrypted backup as readable .eml files').action(() => {
        parsed.command = 'decrypt';
    });

    program.parse(argv, { from: 'user' });

    return parsed;
}

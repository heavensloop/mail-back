/**
 * Manages accounts.json from prompts.
 */

import { confirm, log, note } from '@clack/prompts';

import { getAccountId, loadAccounts, removeAccount, saveAccounts, upsertAccount } from '../config/accounts.ts';
import type { Account } from '../config/accounts.ts';
import { answer, askAccountDetails, askChoice, connectWithPassword } from './prompts.ts';

type Action = 'add' | 'edit' | 'remove' | 'test' | 'done';

export function describeAccount(account: Account): string {
    return `${account.username} @ ${account.host}:${account.port}${account.encrypt ? ', encrypted' : ''}`;
}

export async function runAccounts(file: string): Promise<boolean> {
    let accounts = await loadAccounts(file);

    while (true) {
        note(
            accounts.length > 0
                ? accounts.map((account) => `${account.email}  (${describeAccount(account)})`).join('\n')
                : 'No accounts yet.',
            'Accounts',
        );

        const action = await askChoice<Action>('What would you like to do?', [
            { value: 'add', label: 'Add an account' },
            ...(accounts.length > 0
                ? [
                    { value: 'edit' as const, label: 'Edit an account' },
                    { value: 'test' as const, label: 'Test signing in' },
                    { value: 'remove' as const, label: 'Remove an account', hint: 'its backup is kept' },
                ]
                : []),
            { value: 'done', label: 'Done' },
        ]);

        if (action === 'done') {
            return true;
        }

        if (action === 'add') {
            const account = await askAccountDetails();
            const replacing = accounts.some((existing) => getAccountId(existing.email) === getAccountId(account.email));

            if (replacing && !answer(await confirm({ message: `${account.email} is already listed. Replace it?` }))) {
                continue;
            }

            accounts = upsertAccount(accounts, account);
            await saveAccounts(file, accounts);
            log.success(`Saved ${account.email}.`);

            if (answer(await confirm({ message: 'Test signing in now?', initialValue: true }))) {
                await testSignIn(account);
            }

            continue;
        }

        const chosen = await pickAccount(accounts, action === 'remove' ? 'Remove which account?' : action === 'test' ? 'Test which account?' : 'Edit which account?');

        if (action === 'test') {
            await testSignIn(chosen);
        } else if (action === 'remove') {
            if (answer(await confirm({ message: `Remove ${chosen.email}? Its backup stays in backups/.`, initialValue: false }))) {
                accounts = removeAccount(accounts, chosen.email);
                await saveAccounts(file, accounts);
                log.success(`Removed ${chosen.email}.`);
            }
        } else {
            const edited = await askAccountDetails(chosen);

            accounts = upsertAccount(removeAccount(accounts, chosen.email), edited);
            await saveAccounts(file, accounts);
            log.success(`Saved ${edited.email}.`);

            if (edited.encrypt !== chosen.encrypt) {
                log.warn('Encryption only applies to a new backup. An existing backup keeps the setting it was made with.');
            }
        }
    }
}

async function pickAccount(accounts: Account[], message: string): Promise<Account> {
    const email = await askChoice(message, accounts.map((account) => ({ value: account.email, label: account.email })));

    return accounts.find((account) => account.email === email)!;
}

async function testSignIn(account: Account): Promise<void> {
    const signedIn = await connectWithPassword(account);

    if (!signedIn) {
        return;
    }

    const { server } = signedIn;

    try {
        const folders = await server.listFolders();

        log.success(`Signed in to ${account.email}: ${folders.length} folder(s).`);
    } finally {
        await server.close();
    }
}

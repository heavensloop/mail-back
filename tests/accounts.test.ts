import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { getAccountId, getDefaultHost, loadAccounts, parseAccount, removeAccount, saveAccounts, upsertAccount } from '../src/config/accounts.ts';
import type { Account } from '../src/config/accounts.ts';

const account = (email: string, extra: Partial<Account> = {}): Account => ({
    email,
    host: getDefaultHost(email),
    port: 993,
    secure: true,
    username: email,
    encrypt: false,
    ...extra,
});

describe('accounts', () => {
    it('fills in SiteGround defaults', () => {
        assert.deepEqual(parseAccount({ email: 'info@example.com' }, 0), account('info@example.com'));
    });

    it('turns TLS off for a non-993 port unless told otherwise', () => {
        assert.equal(parseAccount({ email: 'a@example.com', port: 143 }, 0).secure, false);
        assert.equal(parseAccount({ email: 'a@example.com', port: 143, secure: true }, 0).secure, true);
    });

    it('rejects an entry without a valid email or port', () => {
        assert.throws(() => parseAccount({ email: 'nope' }, 0), /no valid email/);
        assert.throws(() => parseAccount({ email: 'a@example.com', port: 70000 }, 0), /port/);
    });

    it('makes a path-safe, case-insensitive id', () => {
        assert.equal(getAccountId(' Info@Example.com '), 'info@example.com');
        assert.equal(getAccountId('a/b@example.com'), 'a_b@example.com');
    });

    it('saves and loads accounts', async () => {
        const file = join(await mkdtemp(join(tmpdir(), 'accounts-')), 'accounts.json');
        const accounts = [account('a@example.com'), account('b@example.com', { encrypt: true })];

        await saveAccounts(file, accounts);

        assert.deepEqual(await loadAccounts(file), accounts);
        assert.ok(!(await readFile(file, 'utf8')).includes('password'));
    });

    it('treats a missing file as no accounts', async () => {
        assert.deepEqual(await loadAccounts(join(tmpdir(), 'does-not-exist.json')), []);
    });

    it('rejects the same account listed twice', async () => {
        const file = join(await mkdtemp(join(tmpdir(), 'accounts-')), 'accounts.json');

        await writeFile(file, JSON.stringify([{ email: 'a@example.com' }, { email: 'A@example.com' }]));

        await assert.rejects(loadAccounts(file), /listed twice/);
    });

    it('replaces an account with the same email, and removes one', () => {
        const accounts = upsertAccount([account('a@example.com')], account('A@example.com', { port: 143 }));

        assert.equal(accounts.length, 1);
        assert.equal(accounts[0]?.port, 143);
        assert.deepEqual(removeAccount(accounts, 'a@example.com'), []);
    });
});

import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import type { Account } from '../src/config/accounts.ts';
import type { Folder } from '../src/mail/server.ts';
import { BackupStore } from '../src/store/backup-store.ts';
import type { StoredFolder } from '../src/store/manifest.ts';
import { backupAccount } from '../src/sync/backup.ts';
import { mapFolderPath, planRestore, runRestore } from '../src/sync/restore.ts';
import { FakeServer, TEST_KDF_COST } from './fake-server.ts';

const SITEGROUND = { prefix: 'INBOX.', delimiter: '.' };
const PLAIN = { prefix: '', delimiter: '/' };

const stored = (path: string, specialUse?: string): StoredFolder => ({
    path,
    delimiter: '.',
    ...(specialUse ? { specialUse } : {}),
    dir: path,
    messages: [],
});

const account: Account = {
    email: 'info@example.com',
    host: 'mail.example.com',
    port: 993,
    secure: true,
    username: 'info@example.com',
    encrypt: true,
};

async function backedUp(): Promise<{ source: FakeServer; store: BackupStore }> {
    const source = new FakeServer(SITEGROUND)
        .addFolder('INBOX')
        .addFolder('INBOX.Sent', { specialUse: '\\Sent' })
        .addFolder('INBOX.Projects.2024');

    source.addMessage('INBOX', '<a@x>', ['\\Seen']);
    source.addMessage('INBOX', '<b@x>');
    source.addMessage('INBOX', undefined);
    source.addMessage('INBOX.Sent', '<c@x>', ['\\Seen']);
    source.addMessage('INBOX.Projects.2024', '<d@x>', ['\\Flagged']);

    const store = await BackupStore.openForAccount(await mkdtemp(join(tmpdir(), 'backups-')), account, 'a long passphrase', TEST_KDF_COST);

    await backupAccount(source, store);

    return { source, store };
}

describe('mapFolderPath', () => {
    const gmail: Folder[] = [
        { path: 'INBOX', delimiter: '/', selectable: true },
        { path: '[Gmail]/Sent Mail', delimiter: '/', specialUse: '\\Sent', selectable: true },
    ];

    it('keeps paths on the same kind of server', () => {
        assert.equal(mapFolderPath(stored('INBOX.Projects.2024'), SITEGROUND, [], SITEGROUND), 'INBOX.Projects.2024');
    });

    it('sends special folders to the target\'s own', () => {
        assert.equal(mapFolderPath(stored('INBOX.Sent', '\\Sent'), SITEGROUND, gmail, PLAIN), '[Gmail]/Sent Mail');
    });

    it('moves other folders into the target\'s namespace and delimiter', () => {
        assert.equal(mapFolderPath(stored('INBOX.Projects.2024'), SITEGROUND, gmail, PLAIN), 'Projects/2024');
        assert.equal(mapFolderPath({ ...stored('Projects/2024'), delimiter: '/' }, PLAIN, [], SITEGROUND), 'INBOX.Projects.2024');
    });

    it('keeps the inbox as INBOX', () => {
        assert.equal(mapFolderPath(stored('INBOX'), SITEGROUND, gmail, PLAIN), 'INBOX');
    });

    it('falls back to the name when the target has no matching special folder', () => {
        assert.equal(mapFolderPath(stored('INBOX.Trash', '\\Trash'), SITEGROUND, gmail, PLAIN), 'Trash');
    });
});

describe('runRestore', () => {
    it('restores messages with their flags and dates, creating missing folders', async () => {
        const { source, store } = await backedUp();
        const target = new FakeServer(SITEGROUND).addFolder('INBOX').addFolder('INBOX.Sent', { specialUse: '\\Sent' });
        const manifest = await store.readManifest();
        const steps = planRestore(manifest, manifest.folders.map((folder) => folder.path), await target.listFolders(), target.getNamespace());

        assert.deepEqual(steps.map((step) => [step.target, step.exists]), [
            ['INBOX', true],
            ['INBOX.Sent', true],
            ['INBOX.Projects.2024', false],
        ]);

        const result = await runRestore(store, target, steps);

        assert.equal(result.uploaded, 5);
        assert.deepEqual(result.failed, []);

        for (const path of ['INBOX', 'INBOX.Sent', 'INBOX.Projects.2024']) {
            assert.deepEqual(
                target.getMessages(path).map((message) => [message.source.toString(), message.info.flags, message.info.internalDate]),
                source.getMessages(path).map((message) => [message.source.toString(), message.info.flags, message.info.internalDate]),
            );
        }
    });

    it('skips messages already there, so it can be run again', async () => {
        const { store } = await backedUp();
        const target = new FakeServer(SITEGROUND).addFolder('INBOX');

        target.addMessage('INBOX', '<a@x>');

        const manifest = await store.readManifest();
        const plan = async () => planRestore(manifest, ['INBOX'], await target.listFolders(), target.getNamespace());
        const first = await runRestore(store, target, await plan());
        const second = await runRestore(store, target, await plan());

        assert.deepEqual([first.uploaded, first.skipped], [2, 1]);
        // The message without a Message-ID can't be matched, so it goes up again.
        assert.deepEqual([second.uploaded, second.skipped], [1, 2]);
    });

    it('uploads everything when duplicates are not skipped', async () => {
        const { store } = await backedUp();
        const target = new FakeServer(SITEGROUND).addFolder('INBOX');

        target.addMessage('INBOX', '<a@x>');

        const manifest = await store.readManifest();
        const result = await runRestore(store, target, planRestore(manifest, ['INBOX'], await target.listFolders(), SITEGROUND), { skipDuplicates: false });

        assert.equal(result.uploaded, 3);
    });

    it('restores into a server with a different layout', async () => {
        const { store } = await backedUp();
        const target = new FakeServer(PLAIN)
            .addFolder('INBOX')
            .addFolder('[Gmail]/Sent Mail', { specialUse: '\\Sent' });
        const manifest = await store.readManifest();
        const steps = planRestore(manifest, manifest.folders.map((folder) => folder.path), await target.listFolders(), PLAIN);

        await runRestore(store, target, steps);

        assert.equal(target.getMessages('[Gmail]/Sent Mail').length, 1);
        assert.equal(target.getMessages('Projects/2024').length, 1);
    });

    it('only restores the chosen folders', async () => {
        const { store } = await backedUp();
        const target = new FakeServer(SITEGROUND).addFolder('INBOX');
        const steps = planRestore(await store.readManifest(), ['INBOX.Sent'], await target.listFolders(), SITEGROUND);

        assert.deepEqual(steps.map((step) => step.source.path), ['INBOX.Sent']);
    });
});

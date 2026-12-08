import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { MessageInfo } from '../src/mail/server.ts';
import { assignFolderDir, createManifest, getOrAddFolder, planFolderSync, sanitizeDirName } from '../src/store/manifest.ts';
import type { StoredFolder } from '../src/store/manifest.ts';

const info = (uid: number, messageId?: string, flags: string[] = []): MessageInfo => ({
    uid,
    ...(messageId ? { messageId } : {}),
    flags,
    internalDate: '2026-01-01T00:00:00.000Z',
    size: 10,
});

const folderWith = (uidValidity: string, messages: MessageInfo[]): StoredFolder => ({
    path: 'INBOX',
    delimiter: '.',
    dir: 'INBOX',
    uidValidity,
    messages: messages.map((message) => ({ ...message, uidValidity, file: `${uidValidity}-${message.uid}.eml` })),
});

describe('folder directories', () => {
    it('makes folder paths safe directory names', () => {
        assert.equal(sanitizeDirName('INBOX.Sent'), 'INBOX.Sent');
        assert.equal(sanitizeDirName('Work/2024: Q1'), 'Work_2024_ Q1');
        assert.equal(sanitizeDirName('..hidden'), '_hidden');
    });

    it('never gives two folders the same directory', () => {
        const manifest = createManifest('a@example.com', { prefix: '', delimiter: '/' });

        getOrAddFolder(manifest, { path: 'Work/A', delimiter: '/', selectable: true });

        assert.equal(assignFolderDir(manifest, 'Work:A'), 'Work_A-2');
        assert.equal(assignFolderDir(manifest, 'work_a'), 'work_a-2');
    });

    it('reuses a folder already in the manifest', () => {
        const manifest = createManifest('a@example.com', { prefix: '', delimiter: '/' });
        const first = getOrAddFolder(manifest, { path: 'Sent', delimiter: '/', selectable: true });
        const second = getOrAddFolder(manifest, { path: 'Sent', delimiter: '/', specialUse: '\\Sent', selectable: true });

        assert.equal(first, second);
        assert.equal(manifest.folders.length, 1);
        assert.equal(second.specialUse, '\\Sent');
    });
});

describe('planFolderSync', () => {
    it('downloads everything into an empty folder', () => {
        const folder = folderWith('1', []);
        const plan = planFolderSync(folder, '1', [info(1, '<a>'), info(2, '<b>')]);

        assert.deepEqual(plan.download.map((message) => message.uid), [1, 2]);
    });

    it('only downloads new messages, and refreshes changed flags', () => {
        const folder = folderWith('1', [info(1, '<a>'), info(2, '<b>')]);
        const plan = planFolderSync(folder, '1', [info(1, '<a>', ['\\Seen']), info(2, '<b>'), info(3, '<c>')]);

        assert.deepEqual(plan.download.map((message) => message.uid), [3]);
        assert.equal(plan.updated, 1);
        assert.deepEqual(folder.messages[0]?.flags, ['\\Seen']);
    });

    it('keeps messages that were deleted from the server', () => {
        const folder = folderWith('1', [info(1, '<a>'), info(2, '<b>')]);

        planFolderSync(folder, '1', [info(2, '<b>')]);

        assert.equal(folder.messages.length, 2);
    });

    it('re-matches messages by Message-ID when the UIDs were reset', () => {
        const folder = folderWith('1', [info(5, '<a>'), info(6, '<b>'), info(7)]);
        const plan = planFolderSync(folder, '2', [info(1, '<a>'), info(2, '<b>'), info(3, '<new>'), info(4)]);

        assert.deepEqual(plan.download.map((message) => message.uid), [3, 4]);
        assert.equal(folder.uidValidity, '2');
        assert.deepEqual(folder.messages.slice(0, 2).map((message) => [message.uid, message.uidValidity, message.file]), [
            [1, '2', '1-5.eml'],
            [2, '2', '1-6.eml'],
        ]);
    });
});

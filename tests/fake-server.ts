/**
 * An in-memory MailServer for tests.
 */

import type { Folder, FolderListing, MailServer, MessageInfo, Namespace } from '../src/mail/server.ts';

interface FakeMessage {
    info: MessageInfo;
    source: Buffer;
}

interface FakeFolder {
    folder: Folder;
    uidValidity: string;
    nextUid: number;
    messages: FakeMessage[];
}

export class FakeServer implements MailServer {
    readonly folders = new Map<string, FakeFolder>();
    readonly namespace: Namespace;
    /** Folders whose listing throws, to test failures. */
    readonly broken = new Set<string>();
    appended = 0;

    constructor(namespace: Namespace = { prefix: 'INBOX.', delimiter: '.' }) {
        this.namespace = namespace;
    }

    addFolder(path: string, extra: Partial<Folder> = {}): this {
        this.folders.set(path, {
            folder: { path, delimiter: this.namespace.delimiter, selectable: true, ...extra },
            uidValidity: '1',
            nextUid: 1,
            messages: [],
        });

        return this;
    }

    addMessage(path: string, messageId: string | undefined, flags: string[] = [], body = `Message ${messageId}`): number {
        const folder = this.getFolder(path);
        const uid = folder.nextUid++;
        const source = Buffer.from(`${messageId ? `Message-ID: ${messageId}\r\n` : ''}Subject: test\r\n\r\n${body}\r\n`);

        folder.messages.push({
            info: {
                uid,
                ...(messageId ? { messageId } : {}),
                flags,
                internalDate: new Date(Date.UTC(2026, 0, uid)).toISOString(),
                size: source.length,
            },
            source,
        });

        return uid;
    }

    /** Simulates the server renumbering a folder. */
    resetUids(path: string, uidValidity: string): void {
        const folder = this.getFolder(path);

        folder.uidValidity = uidValidity;
        folder.nextUid = 1;

        for (const message of folder.messages) {
            message.info = { ...message.info, uid: folder.nextUid++ };
        }
    }

    getMessages(path: string): FakeMessage[] {
        return this.getFolder(path).messages;
    }

    getNamespace(): Namespace {
        return this.namespace;
    }

    async listFolders(): Promise<Folder[]> {
        return [...this.folders.values()].map((entry) => entry.folder);
    }

    async listMessages(path: string): Promise<FolderListing> {
        if (this.broken.has(path)) {
            throw new Error(`${path} is broken`);
        }

        const folder = this.getFolder(path);

        return { uidValidity: folder.uidValidity, messages: folder.messages.map((message) => ({ ...message.info, flags: [...message.info.flags] })) };
    }

    async downloadMessages(path: string, uids: number[], onMessage: (uid: number, source: Buffer) => Promise<void>): Promise<void> {
        for (const message of this.getFolder(path).messages) {
            if (uids.includes(message.info.uid)) {
                await onMessage(message.info.uid, message.source);
            }
        }
    }

    async createFolder(path: string): Promise<void> {
        if (this.folders.has(path)) {
            throw new Error(`${path} already exists`);
        }

        this.addFolder(path);
    }

    async appendMessage(path: string, source: Buffer, flags: string[], internalDate: string): Promise<void> {
        const folder = this.getFolder(path);
        const messageId = /^Message-ID: (.+)$/m.exec(source.toString())?.[1]?.trim();

        folder.messages.push({
            info: { uid: folder.nextUid++, ...(messageId ? { messageId } : {}), flags, internalDate, size: source.length },
            source,
        });
        this.appended++;
    }

    async close(): Promise<void> {}

    private getFolder(path: string): FakeFolder {
        const folder = this.folders.get(path);

        if (!folder) {
            throw new Error(`No folder ${path}`);
        }

        return folder;
    }
}

/** A cheap scrypt cost, so tests stay fast. */
export const TEST_KDF_COST = { N: 2 ** 10, r: 8, p: 1 };

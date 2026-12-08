/**
 * MailServer over IMAP, using imapflow.
 */

import { ImapFlow } from 'imapflow';

import type { Folder, FolderListing, MailServer, MessageInfo, Namespace } from './server.ts';

export interface ImapSettings {
    host: string;
    port: number;
    secure: boolean;
    username: string;
    password: string;
}

/** Flags the server sets itself, which can't be uploaded. */
const SERVER_ONLY_FLAGS = new Set(['\\Recent']);
/** UIDs per FETCH command, so the command line stays short. */
const FETCH_BATCH = 100;

export class ImapServer implements MailServer {
    private readonly client: ImapFlow;
    private delimiter = '/';

    private constructor(client: ImapFlow) {
        this.client = client;
    }

    static async connect(settings: ImapSettings): Promise<ImapServer> {
        const client = new ImapFlow({
            host: settings.host,
            port: settings.port,
            secure: settings.secure,
            auth: { user: settings.username, pass: settings.password },
            logger: false,
        });

        // Without a listener, a dropped connection would crash the process
        // instead of failing the command in progress.
        client.on('error', () => {});

        try {
            await client.connect();
        } catch (error) {
            const reason = (error as { responseText?: string }).responseText ?? (error as Error).message;

            throw new Error(`Couldn't sign in to ${settings.host} as ${settings.username}: ${reason}`);
        }

        return new ImapServer(client);
    }

    getNamespace(): Namespace {
        return {
            prefix: this.client.namespace?.prefix ?? '',
            delimiter: this.client.namespace?.delimiter ?? this.delimiter,
        };
    }

    async listFolders(): Promise<Folder[]> {
        const list = await this.client.list();
        const first = list[0];

        if (first?.delimiter) {
            this.delimiter = first.delimiter;
        }

        return list.map((entry) => ({
            path: entry.path,
            delimiter: entry.delimiter || this.delimiter,
            ...(entry.specialUse ? { specialUse: entry.specialUse } : {}),
            selectable: !entry.flags.has('\\Noselect') && !entry.flags.has('\\NonExistent'),
        }));
    }

    async listMessages(path: string): Promise<FolderListing> {
        const lock = await this.client.getMailboxLock(path, { readOnly: true });

        try {
            const mailbox = this.client.mailbox;

            if (!mailbox) {
                throw new Error(`Couldn't open ${path}.`);
            }

            const listing: FolderListing = { uidValidity: mailbox.uidValidity.toString(), messages: [] };

            if (mailbox.exists === 0) {
                return listing;
            }

            for await (const message of this.client.fetch(
                '1:*',
                { uid: true, flags: true, envelope: true, internalDate: true, size: true },
            )) {
                listing.messages.push(toMessageInfo(message));
            }

            return listing;
        } finally {
            lock.release();
        }
    }

    async downloadMessages(
        path: string,
        uids: number[],
        onMessage: (uid: number, source: Buffer) => Promise<void>,
    ): Promise<void> {
        const lock = await this.client.getMailboxLock(path, { readOnly: true });

        try {
            for (let start = 0; start < uids.length; start += FETCH_BATCH) {
                const batch = uids.slice(start, start + FETCH_BATCH);
                // Collect the batch first: imapflow can't run other commands
                // while a fetch is streaming, and onMessage may be slow.
                const fetched: { uid: number; source: Buffer }[] = [];

                for await (const message of this.client.fetch(batch.join(','), { uid: true, source: true }, { uid: true })) {
                    if (message.source) {
                        fetched.push({ uid: message.uid, source: message.source });
                    }
                }

                for (const { uid, source } of fetched) {
                    await onMessage(uid, source);
                }
            }
        } finally {
            lock.release();
        }
    }

    async createFolder(path: string): Promise<void> {
        await this.client.mailboxCreate(path);
    }

    async appendMessage(path: string, source: Buffer, flags: string[], internalDate: string): Promise<void> {
        const result = await this.client.append(
            path,
            source,
            flags.filter((flag) => !SERVER_ONLY_FLAGS.has(flag)),
            new Date(internalDate),
        );

        if (result === false) {
            throw new Error(`The server refused a message for ${path}.`);
        }
    }

    async close(): Promise<void> {
        try {
            await this.client.logout();
        } catch {
            this.client.close();
        }
    }
}

function toMessageInfo(message: {
    uid: number;
    flags?: Set<string> | undefined;
    envelope?: { messageId?: string | undefined } | undefined;
    internalDate?: Date | string | undefined;
    size?: number | undefined;
}): MessageInfo {
    const internalDate = message.internalDate ? new Date(message.internalDate) : new Date();

    return {
        uid: message.uid,
        ...(message.envelope?.messageId ? { messageId: message.envelope.messageId } : {}),
        flags: [...(message.flags ?? [])].filter((flag) => !SERVER_ONLY_FLAGS.has(flag)),
        internalDate: internalDate.toISOString(),
        size: message.size ?? 0,
    };
}

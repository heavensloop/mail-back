/**
 * What the backup and restore need from a mail server. The IMAP version is
 * in imap-server.ts; tests use an in-memory one.
 */

export interface Folder {
    path: string;
    delimiter: string;
    /** e.g. \Sent, \Trash, \Drafts, \Junk, \Archive. */
    specialUse?: string;
    /** False for folders that only hold other folders (\Noselect). */
    selectable: boolean;
}

export interface MessageInfo {
    uid: number;
    messageId?: string;
    flags: string[];
    /** When the server received the message, ISO 8601. */
    internalDate: string;
    size: number;
}

export interface FolderListing {
    uidValidity: string;
    messages: MessageInfo[];
}

export interface Namespace {
    prefix: string;
    delimiter: string;
}

export interface MailServer {
    getNamespace(): Namespace;
    listFolders(): Promise<Folder[]>;
    /** Every message in a folder, without its content. */
    listMessages(path: string): Promise<FolderListing>;
    /** Downloads the full source of each message, one at a time. */
    downloadMessages(
        path: string,
        uids: number[],
        onMessage: (uid: number, source: Buffer) => Promise<void>,
    ): Promise<void>;
    createFolder(path: string): Promise<void>;
    appendMessage(path: string, source: Buffer, flags: string[], internalDate: string): Promise<void>;
    close(): Promise<void>;
}

import { CommandAuditEntry, AuditFilter } from './interfaces'

export abstract class AuditLogger {
    abstract logCommand(entry: CommandAuditEntry): Promise<void>
    abstract fetchHistory(filter?: AuditFilter): Promise<CommandAuditEntry[]>
    abstract getEntryCount(filter?: AuditFilter): Promise<number>
    abstract close(): void
}
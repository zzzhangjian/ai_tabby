import * as path from 'path'
import * as fs from 'fs'
import { Injectable } from '@angular/core'
import { AuditLogger } from '../api/auditLogger'
import { CommandAuditEntry, AuditFilter } from '../api/interfaces'
import { HostAppService, Platform, Logger, LogService } from 'tabby-core'

export class LocalAuditLogger extends AuditLogger {
    private entries: CommandAuditEntry[] = []
    private filePath: string
    private logger: Logger
    private saveTimer: NodeJS.Timeout | null = null
    private initialized = false

    constructor (filePath: string, logService: LogService) {
        super()
        this.logger = logService.create('audit-local')
        this.filePath = filePath
        this.loadFromDisk()
    }

    private loadFromDisk (): void {
        try {
            const dir = path.dirname(this.filePath)
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true })
            }

            if (fs.existsSync(this.filePath)) {
                const raw = fs.readFileSync(this.filePath, 'utf-8')
                this.entries = JSON.parse(raw)
                if (!Array.isArray(this.entries)) {
                    this.entries = []
                }
            }
            this.initialized = true
            this.logger.info(`Audit log loaded from ${this.filePath} (${this.entries.length} entries)`)
        } catch (err) {
            this.logger.error('Failed to load audit log:', err)
            this.entries = []
            this.initialized = true
        }
    }

    private persistToDisk (): void {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer)
        }
        this.saveTimer = setTimeout(() => {
            if (!this.initialized) return
            try {
                const data = JSON.stringify(this.entries, null, 2)
                fs.writeFileSync(this.filePath, data, 'utf-8')
            } catch (err) {
                this.logger.error('Failed to persist audit log:', err)
            }
        }, 500)
    }

    async logCommand (entry: CommandAuditEntry): Promise<void> {
        this.entries.push(entry)
        this.persistToDisk()
        this.logger.debug(`Audit logged: ${entry.command.substring(0, 80)}`)
    }

    async fetchHistory (filter?: AuditFilter): Promise<CommandAuditEntry[]> {
        let result = [...this.entries]

        if (filter?.startDate) {
            result = result.filter(e => e.timestamp >= filter.startDate!)
        }
        if (filter?.endDate) {
            result = result.filter(e => e.timestamp <= filter.endDate!)
        }
        if (filter?.server) {
            result = result.filter(e => e.server === filter.server)
        }
        if (filter?.riskLevel) {
            result = result.filter(e => e.riskLevel === filter.riskLevel)
        }
        if (filter?.approved !== undefined) {
            result = result.filter(e => e.approved === filter.approved)
        }

        result.sort((a, b) => b.timestamp.localeCompare(a.timestamp))

        const offset = filter?.offset ?? 0
        const limit = filter?.limit ?? result.length
        return result.slice(offset, offset + limit)
    }

    async getEntryCount (filter?: AuditFilter): Promise<number> {
        let result = [...this.entries]

        if (filter?.startDate) {
            result = result.filter(e => e.timestamp >= filter.startDate!)
        }
        if (filter?.endDate) {
            result = result.filter(e => e.timestamp <= filter.endDate!)
        }
        if (filter?.server) {
            result = result.filter(e => e.server === filter.server)
        }
        if (filter?.riskLevel) {
            result = result.filter(e => e.riskLevel === filter.riskLevel)
        }

        return result.length
    }

    close (): void {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer)
            this.saveTimer = null
        }
        const data = JSON.stringify(this.entries, null, 2)
        fs.writeFileSync(this.filePath, data, 'utf-8')
        this.logger.info('Audit log file closed')
    }
}

export class RemoteAuditLogger extends AuditLogger {
    private logger: Logger

    constructor (
        private remoteURL: string,
        private apiKey: string,
        logService: LogService,
    ) {
        super()
        this.logger = logService.create('audit-remote')
    }

    async logCommand (entry: CommandAuditEntry): Promise<void> {
        const response = await fetch(`${this.remoteURL}/api/audit/log`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${this.apiKey}`,
            },
            body: JSON.stringify(entry),
        })

        if (!response.ok) {
            this.logger.error(`Remote audit log failed: ${response.status}`)
            throw new Error(`Remote audit log failed: ${response.status}`)
        }
    }

    async fetchHistory (filter?: AuditFilter): Promise<CommandAuditEntry[]> {
        const params = new URLSearchParams()
        if (filter?.startDate) params.set('startDate', filter.startDate)
        if (filter?.endDate) params.set('endDate', filter.endDate)
        if (filter?.server) params.set('server', filter.server)
        if (filter?.riskLevel) params.set('riskLevel', filter.riskLevel)
        if (filter?.limit) params.set('limit', String(filter.limit))
        if (filter?.offset) params.set('offset', String(filter.offset))

        const response = await fetch(`${this.remoteURL}/api/audit/history?${params}`, {
            headers: { 'Authorization': `Bearer ${this.apiKey}` },
        })

        if (!response.ok) {
            throw new Error(`Remote audit fetch failed: ${response.status}`)
        }
        return response.json()
    }

    async getEntryCount (filter?: AuditFilter): Promise<number> {
        const params = new URLSearchParams()
        if (filter?.startDate) params.set('startDate', filter.startDate)
        if (filter?.endDate) params.set('endDate', filter.endDate)

        const response = await fetch(`${this.remoteURL}/api/audit/count?${params}`, {
            headers: { 'Authorization': `Bearer ${this.apiKey}` },
        })

        if (!response.ok) {
            throw new Error(`Remote audit count failed: ${response.status}`)
        }
        const data = await response.json()
        return data.count
    }

    close (): void {
        this.logger.info('Remote audit logger closed')
    }
}

@Injectable({ providedIn: 'root' })
export class AuditService {
    private loggerImpl: AuditLogger | null = null
    private logger: Logger

    constructor (
        private hostApp: HostAppService,
        logService: LogService,
    ) {
        this.logger = logService.create('audit-service')
    }

    getLogger (config: { auditMode: 'local' | 'remote'; remoteAuditURL: string; apiKey?: string }, logService: LogService): AuditLogger {
        if (this.loggerImpl) {
            return this.loggerImpl
        }

        if (config.auditMode === 'remote' && config.remoteAuditURL) {
            this.loggerImpl = new RemoteAuditLogger(config.remoteAuditURL, config.apiKey ?? '', logService)
            this.logger.info('Using remote audit logger')
        } else {
            const filePath = this.getLocalFilePath()
            this.loggerImpl = new LocalAuditLogger(filePath, logService)
            this.logger.info(`Using local audit logger at ${filePath}`)
        }

        return this.loggerImpl
    }

    private getLocalFilePath (): string {
        const baseDir = process.env.TABBY_CONFIG_DIRECTORY
            ?? (this.hostApp.platform === Platform.Windows
                ? path.join(process.env.APPDATA ?? '', 'tabby')
                : path.join(process.env.HOME ?? '', '.config', 'tabby'))

        return path.join(baseDir, 'ai-chat-audit.json')
    }

    switchMode (mode: 'local' | 'remote', remoteURL: string, logService: LogService): void {
        if (this.loggerImpl) {
            this.loggerImpl.close()
            this.loggerImpl = null
        }
        this.getLogger({ auditMode: mode, remoteAuditURL: remoteURL }, logService)
    }
}
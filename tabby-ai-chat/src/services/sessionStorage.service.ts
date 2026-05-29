import { Injectable } from '@angular/core'
import { ChatSession, AIMessage, ServerContext } from '../api/interfaces'
import { uuid } from './uuid'

const MAX_SESSIONS = 50

@Injectable({ providedIn: 'root' })
export class SessionStorageService {
    private sessions: ChatSession[] = []
    private currentSessionId: string | null = null
    private loaded = false
    private dbPath: string = ''

    private getDbPath (): string {
        if (this.dbPath) return this.dbPath
        const baseDir = process.env.TABBY_CONFIG_DIRECTORY
            ?? (process.platform === 'win32'
                ? (process.env.APPDATA ? process.env.APPDATA + '\\tabby' : '')
                : (process.env.HOME ? process.env.HOME + '/.config/tabby' : ''))
        this.dbPath = baseDir ? baseDir + '\\ai-chat-sessions.json' : ''
        return this.dbPath
    }

    private readFromFile (): ChatSession[] {
        const dbPath = this.getDbPath()
        if (!dbPath) return []
        try {
            const fs = require('fs')
            if (fs.existsSync(dbPath)) {
                const raw = fs.readFileSync(dbPath, 'utf-8')
                return JSON.parse(raw)
            }
        } catch {
            // ignore
        }
        return []
    }

    private writeToFile (sessions: ChatSession[]): void {
        const dbPath = this.getDbPath()
        if (!dbPath) return
        try {
            const fs = require('fs')
            const dir = dbPath.substring(0, dbPath.lastIndexOf('\\'))
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true })
            }
            fs.writeFileSync(dbPath, JSON.stringify(sessions, null, 2), 'utf-8')
        } catch {
            // ignore
        }
    }

    loadSessions (): ChatSession[] {
        if (this.loaded) return this.sessions
        this.sessions = this.readFromFile()
        this.loaded = true
        return this.sessions
    }

    saveSessions (): void {
        this.writeToFile(this.sessions)
    }

    createSession (firstMessage?: string, serverContext?: ServerContext): ChatSession {
        const now = new Date().toISOString()
        const session: ChatSession = {
            id: uuid(),
            title: firstMessage
                ? firstMessage.slice(0, 30) + (firstMessage.length > 30 ? '...' : '')
                : '新会话',
            messages: [],
            serverContext: serverContext ?? {},
            createdAt: now,
            updatedAt: now,
        }
        this.sessions.unshift(session)
        if (this.sessions.length > MAX_SESSIONS) {
            this.sessions = this.sessions.slice(0, MAX_SESSIONS)
        }
        this.currentSessionId = session.id
        this.saveSessions()
        return session
    }

    getCurrentSessionId (): string | null {
        return this.currentSessionId
    }

    setCurrentSessionId (id: string): void {
        this.currentSessionId = id
    }

    updateSessionMessages (sessionId: string, messages: AIMessage[]): void {
        const session = this.sessions.find(s => s.id === sessionId)
        if (!session) return
        session.messages = messages
        session.updatedAt = new Date().toISOString()
        if (messages.length > 0) {
            const firstUserMsg = messages.find(m => m.role === 'user')
            if (firstUserMsg) {
                session.title = firstUserMsg.content.slice(0, 30) + (firstUserMsg.content.length > 30 ? '...' : '')
            }
        }
        this.saveSessions()
    }

    getSession (id: string): ChatSession | undefined {
        return this.sessions.find(s => s.id === id)
    }

    getAllSessions (): ChatSession[] {
        return this.loadSessions()
    }

    deleteSession (id: string): void {
        this.sessions = this.sessions.filter(s => s.id !== id)
        if (this.currentSessionId === id) {
            this.currentSessionId = null
        }
        this.saveSessions()
    }

    clearAllSessions (): void {
        this.sessions = []
        this.currentSessionId = null
        this.saveSessions()
    }
}

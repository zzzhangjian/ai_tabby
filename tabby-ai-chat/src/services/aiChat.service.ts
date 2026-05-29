import { Injectable } from '@angular/core'
import { BehaviorSubject, Observable, firstValueFrom } from 'rxjs'
import { AuditLogger } from '../api/auditLogger'
import { AIMessage, GeneratedCommand, ExecutionResult, ServerContext, ChatSession } from '../api/interfaces'
import { AIAgentService } from './aiAgent.service'
import { CommandApprovalService } from './commandApproval.service'
import { SSHExtractorService } from './sshExecutor.service'
import { AuditService } from './audit.service'
import { SessionStorageService } from './sessionStorage.service'
import { BaseSession } from 'tabby-terminal'
import { Logger, LogService } from 'tabby-core'
import { uuid } from './uuid'

@Injectable({ providedIn: 'root' })
export class AIChatService {
    private messagesSubject = new BehaviorSubject<AIMessage[]>([])
    private loadingSubject = new BehaviorSubject<boolean>(false)
    private visibleSubject = new BehaviorSubject<boolean>(false)
    private sessionsSubject = new BehaviorSubject<ChatSession[]>([])
    private currentSessionIdSubject = new BehaviorSubject<string | null>(null)
    private activeTabId: string | null = null
    private activeSession: BaseSession | null = null
    private activeServerContext: ServerContext = {}
    private auditLogger: AuditLogger | null = null
    private logger: Logger

    get messages$ (): Observable<AIMessage[]> { return this.messagesSubject.asObservable() }
    get loading$ (): Observable<boolean> { return this.loadingSubject.asObservable() }
    get visible$ (): Observable<boolean> { return this.visibleSubject.asObservable() }
    get sessions$ (): Observable<ChatSession[]> { return this.sessionsSubject.asObservable() }
    get currentSessionId$ (): Observable<string | null> { return this.currentSessionIdSubject.asObservable() }
    get isVisible (): boolean { return this.visibleSubject.value }
    get currentSessionId (): string | null { return this.currentSessionIdSubject.value }

    constructor (
        private aiAgent: AIAgentService,
        private approvalService: CommandApprovalService,
        private sshExecutor: SSHExtractorService,
        private auditService: AuditService,
        private sessionStorage: SessionStorageService,
        logService: LogService,
    ) {
        this.logger = logService.create('ai-chat')
        this.ensureAuditLogger(logService)
        this.loadSessions()
    }

    private ensureAuditLogger (logService: LogService): void {
        if (!this.auditLogger) {
            const config = this.aiAgent.getConfig()
            this.auditLogger = this.auditService.getLogger(
                {
                    auditMode: config?.auditMode ?? 'local',
                    remoteAuditURL: config?.remoteAuditURL ?? '',
                },
                logService,
            )
        }
    }

    private loadSessions (): void {
        const sessions = this.sessionStorage.loadSessions()
        this.sessionsSubject.next(sessions)
    }

    attachToTab (tabId: string, session: BaseSession, serverContext: ServerContext): void {
        this.logger.info(`Attaching to tab ${tabId}`)
        this.activeTabId = tabId
        this.activeSession = session
        this.activeServerContext = serverContext
    }

    detachFromTab (tabId: string): void {
        if (this.activeTabId === tabId) {
            this.logger.info(`Detaching from tab ${tabId}`)
            this.activeTabId = null
            this.activeSession = null
            this.activeServerContext = {}
            this.visibleSubject.next(false)
        }
    }

    getActiveTabId (): string | null {
        return this.activeTabId
    }

    toggleVisibility (): void {
        this.visibleSubject.next(!this.visibleSubject.value)
    }

    show (): void {
        this.visibleSubject.next(true)
    }

    hide (): void {
        this.visibleSubject.next(false)
    }

    newSession (): void {
        this.saveCurrentSession()
        const session = this.sessionStorage.createSession(undefined, this.activeServerContext)
        this.currentSessionIdSubject.next(session.id)
        this.messagesSubject.next([])
        this.approvalService.reset()
        this.sessionsSubject.next(this.sessionStorage.getAllSessions())
    }

    switchSession (sessionId: string): void {
        this.saveCurrentSession()
        const session = this.sessionStorage.getSession(sessionId)
        if (!session) return
        this.currentSessionIdSubject.next(sessionId)
        this.sessionStorage.setCurrentSessionId(sessionId)
        this.messagesSubject.next([...session.messages])
        this.approvalService.reset()
    }

    deleteSession (sessionId: string): void {
        this.sessionStorage.deleteSession(sessionId)
        if (this.currentSessionIdSubject.value === sessionId) {
            this.currentSessionIdSubject.next(null)
            this.messagesSubject.next([])
            this.approvalService.reset()
        }
        this.sessionsSubject.next(this.sessionStorage.getAllSessions())
    }

    private saveCurrentSession (): void {
        const sid = this.currentSessionIdSubject.value
        if (!sid) return
        const messages = this.messagesSubject.value
        if (messages.length === 0) return
        this.sessionStorage.updateSessionMessages(sid, messages)
        this.sessionsSubject.next(this.sessionStorage.getAllSessions())
    }

    async sendMessage (content: string): Promise<void> {
        if (!content.trim()) return

        if (!this.currentSessionIdSubject.value) {
            const session = this.sessionStorage.createSession(content, this.activeServerContext)
            this.currentSessionIdSubject.next(session.id)
            this.sessionsSubject.next(this.sessionStorage.getAllSessions())
        }

        const userMsg: AIMessage = {
            id: uuid(),
            role: 'user',
            content: content.trim(),
            timestamp: new Date().toISOString(),
        }

        this.addMessage(userMsg)
        this.loadingSubject.next(true)

        try {
            const generatedCommand = await firstValueFrom(
                this.aiAgent.generateCommand(content, {
                    host: this.activeServerContext.host,
                    user: this.activeServerContext.user,
                    cwd: this.activeServerContext.cwd,
                })
            )

            const aiMsg: AIMessage = {
                id: uuid(),
                role: 'assistant',
                content: generatedCommand.explanation,
                command: generatedCommand,
                approvalStatus: 'pending',
                timestamp: new Date().toISOString(),
            }

            this.addMessage(aiMsg)
            this.approvalService.proposeCommand(generatedCommand)

            if (this.approvalService.canAutoApprove(generatedCommand)) {
                this.logger.info('L1 command auto-approved')
                await this.executeApprovedCommand(generatedCommand, aiMsg.id)
            }
        } catch (err: any) {
            const errorMsg: AIMessage = {
                id: uuid(),
                role: 'assistant',
                content: `错误: ${err.message || err}`,
                timestamp: new Date().toISOString(),
            }
            this.addMessage(errorMsg)
            this.logger.error('AI chat error:', err)
        } finally {
            this.loadingSubject.next(false)
            this.saveCurrentSession()
        }
    }

    async approveAndExecute (messageId: string): Promise<void> {
        this.updateMessageStatus(messageId, 'approved')
        this.approvalService.approve()

        const msg = this.findMessage(messageId)
        if (!msg?.command) return

        await this.executeApprovedCommand(msg.command, messageId)
    }

    rejectCommand (messageId: string): void {
        this.updateMessageStatus(messageId, 'rejected')
        this.approvalService.reject()

        const msg = this.findMessage(messageId)
        if (msg?.command) {
            this.recordAudit(msg.command, {
                stdout: '',
                stderr: '',
                exitCode: null,
                duration: 0,
            }, false)
        }
        this.saveCurrentSession()
    }

    async explainLastOutput (): Promise<void> {
        const messages = this.messagesSubject.value
        const lastExecuted = [...messages].reverse().find(m => m.executionResult && m.command)
        if (!lastExecuted?.command) return

        this.loadingSubject.next(true)

        try {
            const explanation = await firstValueFrom(
                this.aiAgent.explainOutput(
                    lastExecuted.command.command,
                    lastExecuted.executionResult?.stdout ?? '',
                    lastExecuted.executionResult?.stderr ?? '',
                )
            )

            const explainMsg: AIMessage = {
                id: uuid(),
                role: 'assistant',
                content: explanation,
                timestamp: new Date().toISOString(),
            }
            this.addMessage(explainMsg)
        } catch (err: any) {
            this.logger.error('Explain output error:', err)
        } finally {
            this.loadingSubject.next(false)
            this.saveCurrentSession()
        }
    }

    async explainCommand (command: string): Promise<void> {
        this.loadingSubject.next(true)

        try {
            const explanation = await firstValueFrom(
                this.aiAgent.explainCommand(command)
            )

            const explainMsg: AIMessage = {
                id: uuid(),
                role: 'assistant',
                content: explanation,
                timestamp: new Date().toISOString(),
            }
            this.addMessage(explainMsg)
        } catch (err: any) {
            this.logger.error('Explain command error:', err)
        } finally {
            this.loadingSubject.next(false)
            this.saveCurrentSession()
        }
    }

    private async executeApprovedCommand (command: GeneratedCommand, messageId: string): Promise<void> {
        if (!this.activeSession) {
            this.updateMessageStatus(messageId, 'error')
            const errorResult: ExecutionResult = {
                stdout: '',
                stderr: '没有活跃的 SSH 会话，请先连接到远程服务器',
                exitCode: -1,
                duration: 0,
                errorMessage: '没有活跃的 SSH 会话',
            }
            this.setExecutionResult(messageId, errorResult)
            this.approvalService.setError('没有活跃的 SSH 会话，请先连接到远程服务器')
            this.saveCurrentSession()
            return
        }

        if (!this.activeSession.open) {
            this.updateMessageStatus(messageId, 'error')
            const errorResult: ExecutionResult = {
                stdout: '',
                stderr: 'SSH 会话已断开，请重新连接',
                exitCode: -1,
                duration: 0,
                errorMessage: 'SSH 会话已断开',
            }
            this.setExecutionResult(messageId, errorResult)
            this.approvalService.setError('SSH 会话已断开，请重新连接')
            this.saveCurrentSession()
            return
        }

        this.updateMessageStatus(messageId, 'executing')
        this.approvalService.setExecuting()

        try {
            const result = await firstValueFrom(
                this.sshExecutor.executeCommand(this.activeSession, command.command)
            )

            this.setExecutionResult(messageId, result)
            this.updateMessageStatus(messageId, result.exitCode === 0 ? 'completed' : 'error')
            this.approvalService.setCompleted()
            this.recordAudit(command, result, true)

            this.logger.info(`Command executed successfully: ${command.command}`)
        } catch (err: any) {
            const errorResult: ExecutionResult = {
                stdout: '',
                stderr: err.message || 'Unknown error',
                exitCode: -1,
                duration: 0,
                errorMessage: err.message,
            }
            this.setExecutionResult(messageId, errorResult)
            this.updateMessageStatus(messageId, 'error')
            this.approvalService.setError(err.message || '执行失败')
            this.recordAudit(command, errorResult, true)

            this.logger.error(`Command execution failed: ${err.message}`)
        } finally {
            this.saveCurrentSession()
        }
    }

    addMessage (message: AIMessage): void {
        const current = this.messagesSubject.value
        this.messagesSubject.next([...current, message])
    }

    private findMessage (id: string): AIMessage | undefined {
        return this.messagesSubject.value.find(m => m.id === id)
    }

    private updateMessageStatus (id: string, status: AIMessage['approvalStatus']): void {
        const messages = this.messagesSubject.value.map(m =>
            m.id === id ? { ...m, approvalStatus: status } : m
        )
        this.messagesSubject.next(messages)
    }

    private setExecutionResult (id: string, result: ExecutionResult): void {
        const messages = this.messagesSubject.value.map(m =>
            m.id === id ? { ...m, executionResult: result } : m
        )
        this.messagesSubject.next(messages)
    }

    private recordAudit (command: GeneratedCommand, result: ExecutionResult, approved: boolean): void {
        if (!this.auditLogger) return

        this.auditLogger.logCommand({
            id: uuid(),
            timestamp: new Date().toISOString(),
            user: this.activeServerContext.user ?? 'unknown',
            server: this.activeServerContext.host ?? 'unknown',
            command: command.command,
            riskLevel: command.riskLevel,
            approved,
            stdout: result.stdout,
            stderr: result.stderr,
            exitCode: result.exitCode,
            explanation: command.explanation,
            duration: result.duration,
        }).catch(err => this.logger.error('Audit log failed:', err))
    }

    clearMessages (): void {
        this.messagesSubject.next([])
        this.approvalService.reset()
    }

    clearCurrentSession (): void {
        const sid = this.currentSessionIdSubject.value
        if (sid) {
            this.sessionStorage.updateSessionMessages(sid, [])
        }
        this.messagesSubject.next([])
        this.approvalService.reset()
    }
}

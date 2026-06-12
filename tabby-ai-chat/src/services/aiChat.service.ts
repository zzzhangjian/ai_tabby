import { Injectable } from '@angular/core'
import { BehaviorSubject, Observable, firstValueFrom, Subscription } from 'rxjs'
import { AuditLogger } from '../api/auditLogger'
import { AIMessage, GeneratedCommand, ExecutionResult, ServerContext, ChatSession, CommandStep } from '../api/interfaces'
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
    private streamSubscription: Subscription | null = null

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

        const aiMsgId = uuid()
        const aiMsg: AIMessage = {
            id: aiMsgId,
            role: 'assistant',
            content: '',
            thinking: '',
            timestamp: new Date().toISOString(),
        }
        this.addMessage(aiMsg)

        let fullContent = ''

        this.streamSubscription = this.aiAgent.generateCommandStream(content, {
            host: this.activeServerContext.host,
            user: this.activeServerContext.user,
            cwd: this.activeServerContext.cwd,
        }).subscribe({
            next: (delta) => {
                fullContent += delta
                this.updateMessageThinking(aiMsgId, fullContent)
            },
            complete: async () => {
                this.streamSubscription = null
                this.loadingSubject.next(false)

                const parsed = this.parseCommandResponse(fullContent)
                if (parsed.steps.length > 0) {
                    const finalMsg: AIMessage = {
                        id: aiMsgId,
                        role: 'assistant',
                        content: parsed.explanation,
                        thinking: fullContent,
                        commands: parsed.steps,
                        approvalStatus: 'pending',
                        timestamp: new Date().toISOString(),
                    }
                    this.updateMessage(finalMsg)

                    // 如果所有步骤都是 L1 且无需审批，自动执行
                    const allAutoApprove = parsed.steps.every(s => this.approvalService.canAutoApprove({
                        command: s.command,
                        explanation: s.explanation,
                        usageExamples: '',
                        riskLevel: s.riskLevel,
                        needApproval: s.needApproval,
                    }))
                    if (allAutoApprove) {
                        this.logger.info('All L1 steps auto-approved')
                        await this.executeAllSteps(aiMsgId)
                    }
                } else {
                    const finalMsg: AIMessage = {
                        id: aiMsgId,
                        role: 'assistant',
                        content: fullContent,
                        thinking: null,
                        timestamp: new Date().toISOString(),
                    }
                    this.updateMessage(finalMsg)
                }
                this.saveCurrentSession()
            },
            error: (err: any) => {
                this.streamSubscription = null
                this.loadingSubject.next(false)
                const errorMsg: AIMessage = {
                    id: aiMsgId,
                    role: 'assistant',
                    content: `错误: ${err.message || err}`,
                    timestamp: new Date().toISOString(),
                }
                this.updateMessage(errorMsg)
                this.logger.error('AI chat error:', err)
                this.saveCurrentSession()
            },
        })
    }

    stopStreaming (): void {
        if (this.streamSubscription) {
            this.streamSubscription.unsubscribe()
            this.streamSubscription = null
            this.loadingSubject.next(false)
        }
    }

    private parseCommandResponse (rawContent: string): { explanation: string; steps: CommandStep[] } {
        let jsonStr = rawContent

        const jsonMatch = rawContent.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/)
        if (jsonMatch) {
            jsonStr = jsonMatch[1].trim()
        }

        try {
            const parsed = JSON.parse(jsonStr)

            // 新格式：包含 steps 数组
            if (parsed.steps && Array.isArray(parsed.steps) && parsed.steps.length > 0) {
                const steps: CommandStep[] = parsed.steps.map((step: any, index: number) => ({
                    stepIndex: index,
                    command: String(step.command ?? '').trim(),
                    explanation: String(step.explanation ?? ''),
                    riskLevel: this.normalizeRiskLevel(step.riskLevel),
                    needApproval: Boolean(step.needApproval ?? true),
                    status: 'pending' as const,
                    executionResult: null,
                }))
                return {
                    explanation: String(parsed.explanation ?? ''),
                    steps,
                }
            }

            // 兼容旧格式：单命令
            if (parsed.command) {
                return {
                    explanation: String(parsed.explanation ?? ''),
                    steps: [{
                        stepIndex: 0,
                        command: String(parsed.command).trim(),
                        explanation: String(parsed.explanation ?? ''),
                        riskLevel: this.normalizeRiskLevel(parsed.riskLevel),
                        needApproval: Boolean(parsed.needApproval ?? true),
                        status: 'pending' as const,
                        executionResult: null,
                    }],
                }
            }

            return { explanation: rawContent, steps: [] }
        } catch {
            return {
                explanation: rawContent,
                steps: [],
            }
        }
    }

    private normalizeRiskLevel (level: unknown): 'L1' | 'L2' | 'L3' {
        const l = String(level ?? 'L2').toUpperCase()
        if (l === 'L1' || l === 'LOW') return 'L1'
        if (l === 'L3' || l === 'HIGH') return 'L3'
        return 'L2'
    }

    async approveAndExecute (messageId: string): Promise<void> {
        const msg = this.findMessage(messageId)
        if (!msg?.commands?.length) return

        await this.executeAllSteps(messageId)
    }

    async executeStep (messageId: string, stepIndex: number): Promise<void> {
        const msg = this.findMessage(messageId)
        if (!msg?.commands?.[stepIndex]) return

        const step = msg.commands[stepIndex]
        if (step.status === 'completed' || step.status === 'executing') return

        await this.executeSingleStep(messageId, stepIndex)
    }

    private async executeAllSteps (messageId: string): Promise<void> {
        const msg = this.findMessage(messageId)
        if (!msg?.commands?.length) return

        this.updateMessageStatus(messageId, 'executing')

        for (let i = 0; i < msg.commands.length; i++) {
            const step = msg.commands[i]
            if (step.status === 'completed' || step.status === 'skipped') continue

            const success = await this.executeSingleStep(messageId, i)
            if (!success) {
                // 当前步骤失败，标记后续步骤为 skipped
                this.skipRemainingSteps(messageId, i + 1)
                this.updateMessageStatus(messageId, 'error')
                this.saveCurrentSession()
                return
            }
        }

        this.updateMessageStatus(messageId, 'completed')
        this.saveCurrentSession()
    }

    private async executeSingleStep (messageId: string, stepIndex: number): Promise<boolean> {
        const msg = this.findMessage(messageId)
        if (!msg?.commands?.[stepIndex]) return false

        const step = msg.commands[stepIndex]

        if (!this.activeSession) {
            this.updateStepResult(messageId, stepIndex, {
                stdout: '',
                stderr: '没有活跃的 SSH 会话，请先连接到远程服务器',
                exitCode: -1,
                duration: 0,
                errorMessage: '没有活跃的 SSH 会话',
            }, 'error')
            this.approvalService.setError('没有活跃的 SSH 会话，请先连接到远程服务器')
            return false
        }

        if (!this.activeSession.open) {
            this.updateStepResult(messageId, stepIndex, {
                stdout: '',
                stderr: 'SSH 会话已断开，请重新连接',
                exitCode: -1,
                duration: 0,
                errorMessage: 'SSH 会话已断开',
            }, 'error')
            this.approvalService.setError('SSH 会话已断开，请重新连接')
            return false
        }

        this.updateStepResult(messageId, stepIndex, null, 'executing')
        this.approvalService.setExecuting()

        try {
            const result = await firstValueFrom(
                this.sshExecutor.executeCommand(this.activeSession, step.command)
            )

            this.updateStepResult(messageId, stepIndex, result, result.exitCode === 0 ? 'completed' : 'error')
            this.approvalService.setCompleted()
            this.recordAudit({
                command: step.command,
                explanation: step.explanation,
                usageExamples: '',
                riskLevel: step.riskLevel,
                needApproval: step.needApproval,
            }, result, true)

            this.logger.info(`Step ${stepIndex} executed: ${step.command}`)
            return result.exitCode === 0
        } catch (err: any) {
            const errorResult: ExecutionResult = {
                stdout: '',
                stderr: err.message || 'Unknown error',
                exitCode: -1,
                duration: 0,
                errorMessage: err.message,
            }
            this.updateStepResult(messageId, stepIndex, errorResult, 'error')
            this.approvalService.setError(err.message || '执行失败')
            this.recordAudit({
                command: step.command,
                explanation: step.explanation,
                usageExamples: '',
                riskLevel: step.riskLevel,
                needApproval: step.needApproval,
            }, errorResult, true)
            this.logger.error(`Step ${stepIndex} failed: ${err.message}`)
            return false
        }
    }

    private updateStepResult (messageId: string, stepIndex: number, result: ExecutionResult | null, status: CommandStep['status']): void {
        const messages = this.messagesSubject.value.map(m => {
            if (m.id !== messageId || !m.commands) return m
            const commands = m.commands.map((s, i) =>
                i === stepIndex ? { ...s, status, executionResult: result } : s
            )
            return { ...m, commands }
        })
        this.messagesSubject.next(messages)
    }

    private skipRemainingSteps (messageId: string, fromIndex: number): void {
        const messages = this.messagesSubject.value.map(m => {
            if (m.id !== messageId || !m.commands) return m
            const commands = m.commands.map((s, i) =>
                i >= fromIndex && s.status === 'pending' ? { ...s, status: 'skipped' as const } : s
            )
            return { ...m, commands }
        })
        this.messagesSubject.next(messages)
    }

    rejectCommand (messageId: string): void {
        this.updateMessageStatus(messageId, 'rejected')
        this.approvalService.reject()

        const msg = this.findMessage(messageId)
        if (msg?.commands) {
            for (const step of msg.commands) {
                if (step.status === 'pending') {
                    this.recordAudit({
                        command: step.command,
                        explanation: step.explanation,
                        usageExamples: '',
                        riskLevel: step.riskLevel,
                        needApproval: step.needApproval,
                    }, {
                        stdout: '',
                        stderr: '',
                        exitCode: null,
                        duration: 0,
                    }, false)
                }
            }
        }
        this.saveCurrentSession()
    }

    async explainLastOutput (): Promise<void> {
        const messages = this.messagesSubject.value
        // 优先从多步骤中查找最后执行的步骤
        let lastCommand = ''
        let lastStdout = ''
        let lastStderr = ''

        for (const m of [...messages].reverse()) {
            if (m.commands) {
                const lastCompletedStep = [...m.commands].reverse().find(s => s.executionResult)
                if (lastCompletedStep) {
                    lastCommand = lastCompletedStep.command
                    lastStdout = lastCompletedStep.executionResult?.stdout ?? ''
                    lastStderr = lastCompletedStep.executionResult?.stderr ?? ''
                    break
                }
            }
            if (m.command && m.executionResult) {
                lastCommand = m.command.command
                lastStdout = m.executionResult.stdout
                lastStderr = m.executionResult.stderr
                break
            }
        }

        if (!lastCommand) return

        this.loadingSubject.next(true)

        const explainMsgId = uuid()
        const explainMsg: AIMessage = {
            id: explainMsgId,
            role: 'assistant',
            content: '',
            thinking: '',
            timestamp: new Date().toISOString(),
        }
        this.addMessage(explainMsg)

        let fullExplanation = ''

        this.aiAgent.explainOutputStream(
            lastCommand,
            lastStdout,
            lastStderr,
        ).subscribe({
            next: (delta) => {
                fullExplanation += delta
                this.updateMessageThinking(explainMsgId, fullExplanation)
            },
            complete: () => {
                const finalMsg: AIMessage = {
                    id: explainMsgId,
                    role: 'assistant',
                    content: fullExplanation,
                    thinking: null,
                    timestamp: new Date().toISOString(),
                }
                this.updateMessage(finalMsg)
                this.loadingSubject.next(false)
                this.saveCurrentSession()
            },
            error: (err: any) => {
                this.loadingSubject.next(false)
                const errMsg: AIMessage = {
                    id: explainMsgId,
                    role: 'assistant',
                    content: `错误: ${err.message || err}`,
                    timestamp: new Date().toISOString(),
                }
                this.updateMessage(errMsg)
                this.logger.error('Explain output error:', err)
                this.saveCurrentSession()
            },
        })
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

    addMessage (message: AIMessage): void {
        const current = this.messagesSubject.value
        this.messagesSubject.next([...current, message])
    }

    removeMessage (id: string): void {
        const messages = this.messagesSubject.value.filter(m => m.id !== id)
        this.messagesSubject.next(messages)
        this.saveCurrentSession()
    }

    updateMessageContent (id: string, content: string): void {
        const messages = this.messagesSubject.value.map(m =>
            m.id === id ? { ...m, content } : m
        )
        this.messagesSubject.next(messages)
    }

    updateMessageThinking (id: string, thinking: string): void {
        const messages = this.messagesSubject.value.map(m =>
            m.id === id ? { ...m, thinking } : m
        )
        this.messagesSubject.next(messages)
    }

    updateMessage (message: AIMessage): void {
        const messages = this.messagesSubject.value.map(m =>
            m.id === message.id ? message : m
        )
        this.messagesSubject.next(messages)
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

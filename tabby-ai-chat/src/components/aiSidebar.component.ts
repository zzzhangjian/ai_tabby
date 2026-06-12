import { Component, OnInit, OnDestroy, ElementRef, ChangeDetectorRef } from '@angular/core'
import { Subscription } from 'rxjs'
import { AIChatService } from '../services/aiChat.service'
import { CommandApprovalService } from '../services/commandApproval.service'
import { ChatSession, AIMessage, CommandStep } from '../api/interfaces'
import { AppService } from 'tabby-core'
import { SettingsTabComponent } from 'tabby-settings'
import { Clipboard } from '@angular/cdk/clipboard'

@Component({
    selector: 'ai-sidebar',
    template: require('./aiSidebar.component.pug'),
    styles: [require('./aiSidebar.component.scss')],
})
export class AISidebarComponent implements OnInit, OnDestroy {
    messages: AIMessage[] = []
    loading = false
    userInput = ''
    errorMessage: string | null = null
    showHistory = false
    sessions: ChatSession[] = []
    currentSessionId: string | null = null
    expandedThinking: Set<string> = new Set()
    collapsedCommands: Set<string> = new Set()
    collapsedExecution: Set<string> = new Set()

    private subscriptions: Subscription[] = []

    constructor (
        public chatService: AIChatService,
        public approvalService: CommandApprovalService,
        private clipboard: Clipboard,
        private appService: AppService,
        private cdr: ChangeDetectorRef,
        private el: ElementRef,
    ) {}

    ngOnInit (): void {
        this.subscriptions.push(
            this.chatService.messages$.subscribe(msgs => {
                this.messages = msgs
                this.cdr.detectChanges()
                this.scrollToBottom()
            }),
        )

        this.subscriptions.push(
            this.chatService.loading$.subscribe(l => {
                this.loading = l
                this.cdr.detectChanges()
            }),
        )

        this.subscriptions.push(
            this.chatService.visible$.subscribe(() => {
                this.cdr.detectChanges()
            }),
        )

        this.subscriptions.push(
            this.chatService.sessions$.subscribe(sessions => {
                this.sessions = sessions
                this.cdr.detectChanges()
            }),
        )

        this.subscriptions.push(
            this.chatService.currentSessionId$.subscribe(id => {
                this.currentSessionId = id
                this.cdr.detectChanges()
            }),
        )

        this.subscriptions.push(
            this.approvalService.state$.subscribe(state => {
                if (state.status === 'error' && state.errorMessage) {
                    this.errorMessage = state.errorMessage
                    setTimeout(() => { this.errorMessage = null; this.cdr.detectChanges() }, 5000)
                }
                this.cdr.detectChanges()
            }),
        )
    }

    ngOnDestroy (): void {
        for (const s of this.subscriptions) {
            s.unsubscribe()
        }
    }

    sendMessage (): void {
        if (!this.userInput.trim() || this.loading) return
        this.errorMessage = null
        this.chatService.sendMessage(this.userInput)
        this.userInput = ''
    }

    isFollowedByFailedAi (msg: AIMessage, messages: AIMessage[]): boolean {
        if (msg.role !== 'user') return false
        const idx = messages.findIndex(m => m.id === msg.id)
        if (idx === -1 || idx === messages.length - 1) return false
        const next = messages[idx + 1]
        if (!next || next.role !== 'assistant') return false
        // 仅当 AI 回复是错误（无命令、无步骤、无思考过程）时显示
        const hasCommands = (next.commands && next.commands.length > 0)
        const hasCommand = !!next.command
        const isError = !hasCommands && !hasCommand && (next.content?.startsWith('错误:') || next.content?.startsWith('错误：') || !!next.content?.match(/^Error|error/i))
        return isError
    }

    resendMessage (msg: AIMessage): void {
        if (this.loading) return
        this.errorMessage = null
        this.chatService.sendMessage(msg.content)
    }

    editMessage (msg: AIMessage): void {
        if (this.loading) return
        this.userInput = msg.content
    }

    handleKeyEnter (event: KeyboardEvent): void {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            this.sendMessage()
        }
    }

    approveCommand (messageId: string): void {
        this.errorMessage = null
        this.chatService.approveAndExecute(messageId)
    }

    rejectCommand (messageId: string): void {
        this.chatService.rejectCommand(messageId)
    }

    explainOutput (): void {
        this.chatService.explainLastOutput()
    }

    toggleCommandUsage (msg: AIMessage): void {
        const id = msg.id
        if (this.collapsedCommands.has(id)) {
            this.collapsedCommands.delete(id)
        } else {
            this.collapsedCommands.add(id)
        }
    }

    toggleThinking (msg: AIMessage): void {
        const id = msg.id
        if (this.expandedThinking.has(id)) {
            this.expandedThinking.delete(id)
        } else {
            this.expandedThinking.add(id)
        }
    }

    toggleExecution (msg: AIMessage): void {
        const id = msg.id
        if (this.collapsedExecution.has(id)) {
            this.collapsedExecution.delete(id)
        } else {
            this.collapsedExecution.add(id)
        }
    }

    isStreaming (msg: AIMessage): boolean {
        return this.loading && !!msg.thinking && !msg.command && !msg.content
    }

    stopStreaming (): void {
        this.chatService.stopStreaming()
    }

    clearChat (): void {
        this.chatService.clearMessages()
    }

    closeSidebar (): void {
        this.chatService.hide()
    }

    newSession (): void {
        this.chatService.newSession()
        this.showHistory = false
    }

    toggleHistory (): void {
        this.showHistory = !this.showHistory
    }

    switchToSession (sessionId: string): void {
        this.chatService.switchSession(sessionId)
        this.showHistory = false
    }

    deleteSession (event: Event, sessionId: string): void {
        event.stopPropagation()
        this.chatService.deleteSession(sessionId)
    }

    clearHistory (): void {
        this.chatService.clearCurrentSession()
    }

    copyCommand (command: string): void {
        this.clipboard.copy(command)
    }

    copyOutput (output: string): void {
        if (output) {
            this.clipboard.copy(output)
        }
    }

    copyMessage (msg: AIMessage): void {
        const parts: string[] = []
        if (msg.role === 'user') {
            parts.push(msg.content)
        } else {
            if (msg.thinking) parts.push(`[思考过程]\n${msg.thinking}`)
            if (msg.content) parts.push(msg.content)
            if (msg.commands?.length) {
                parts.push('[建议命令]')
                msg.commands.forEach((step, i) => {
                    parts.push(`${i + 1}. ${step.command}`)
                    if (step.explanation) parts.push(`   ${step.explanation}`)
                    if (step.executionResult) {
                        if (step.executionResult.stdout) {
                            parts.push(`   [输出]\n${step.executionResult.stdout}`)
                        }
                        if (step.executionResult.stderr) {
                            parts.push(`   [错误]\n${step.executionResult.stderr}`)
                        }
                    }
                })
            }
        }
        const text = parts.join('\n\n')
        if (text) {
            this.clipboard.copy(text)
        }
    }

    deleteMessage (msg: AIMessage): void {
        this.chatService.removeMessage(msg.id)
    }

    openSettings (): void {
        const settingsTab = this.appService.tabs.find(tab => tab instanceof SettingsTabComponent)
        if (settingsTab) {
            (settingsTab as any).activeTab = 'ai-chat'
            this.appService.selectTab(settingsTab)
        } else {
            const tab = this.appService.openNewTabRaw({ type: SettingsTabComponent })
            setImmediate(() => { (tab as any).activeTab = 'ai-chat' })
        }
    }

    formatTime (isoString: string): string {
        const date = new Date(isoString)
        const now = new Date()
        const diff = now.getTime() - date.getTime()
        const minutes = Math.floor(diff / 60000)
        const hours = Math.floor(diff / 3600000)
        const days = Math.floor(diff / 86400000)

        if (minutes < 1) return '刚刚'
        if (minutes < 60) return `${minutes}分钟前`
        if (hours < 24) return `${hours}小时前`
        if (days < 7) return `${days}天前`
        return `${date.getMonth() + 1}/${date.getDate()}`
    }

    getRiskLabel (level: string): string {
        return this.approvalService.getRiskLabel(level as any)
    }

    getRiskColor (level: string): string {
        return this.approvalService.getRiskColor(level as any)
    }

    getStatusLabel (status: string | null | undefined): string {
        switch (status) {
            case 'pending': return '待审批'
            case 'approved': return '已批准'
            case 'rejected': return '已拒绝'
            case 'executing': return '执行中...'
            case 'completed': return '已完成'
            case 'error': return '执行失败'
            default: return ''
        }
    }

    getStatusColor (status: string | null | undefined): string {
        switch (status) {
            case 'pending': return '#ff9800'
            case 'approved': return '#2196f3'
            case 'rejected': return '#9e9e9e'
            case 'executing': return '#2196f3'
            case 'completed': return '#4caf50'
            case 'error': return '#f44336'
            default: return '#9e9e9e'
        }
    }

    getMaxRiskLevel (steps: CommandStep[]): string {
        if (!steps?.length) return 'L1'
        const levels = steps.map(s => s.riskLevel)
        if (levels.includes('L3')) return 'L3'
        if (levels.includes('L2')) return 'L2'
        return 'L1'
    }

    getStepStatusLabel (status: string): string {
        switch (status) {
            case 'pending': return '待执行'
            case 'executing': return '执行中...'
            case 'completed': return '已完成'
            case 'error': return '失败'
            case 'skipped': return '已跳过'
            default: return ''
        }
    }

    private scrollToBottom (): void {
        const el = this.el.nativeElement as HTMLElement
        const container = el.querySelector('.ai-sidebar-messages') as HTMLElement
        if (container) {
            container.scrollTop = container.scrollHeight
        }
    }
}

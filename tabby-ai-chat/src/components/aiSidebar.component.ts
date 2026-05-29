import { Component, OnInit, OnDestroy, ElementRef, ChangeDetectorRef } from '@angular/core'
import { Subscription } from 'rxjs'
import { AIChatService } from '../services/aiChat.service'
import { CommandApprovalService } from '../services/commandApproval.service'
import { AIMessage } from '../api/interfaces'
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

    clearChat (): void {
        this.chatService.clearMessages()
    }

    closeSidebar (): void {
        this.chatService.hide()
    }

    copyCommand (command: string): void {
        this.clipboard.copy(command)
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

    private scrollToBottom (): void {
        const el = this.el.nativeElement as HTMLElement
        const container = el.querySelector('.ai-sidebar-messages') as HTMLElement
        if (container) {
            container.scrollTop = container.scrollHeight
        }
    }
}
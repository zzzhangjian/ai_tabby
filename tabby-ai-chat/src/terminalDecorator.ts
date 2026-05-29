import { Injectable } from '@angular/core'
import { TerminalDecorator, BaseTerminalTabComponent } from 'tabby-terminal'
import { ToolbarButtonProvider, ToolbarButton } from 'tabby-core'
import { AIChatService } from './services/aiChat.service'
import { SSHTabComponent } from 'tabby-ssh'

@Injectable()
export class AIChatTerminalDecorator extends TerminalDecorator {
    constructor (private aiChatService: AIChatService) {
        super()
    }

    attach (terminal: BaseTerminalTabComponent<any>): void {
        if (!(terminal instanceof SSHTabComponent)) {
            return
        }

        const sshTab = terminal as SSHTabComponent
        const tabId = `ssh-${sshTab.profile?.options?.host ?? 'unknown'}-${sshTab.profile?.options?.port ?? 22}`

        const serverContext = {
            host: sshTab.profile?.options?.host ?? 'unknown',
            user: sshTab.profile?.options?.user ?? 'root',
            cwd: '/',
        }

        if (sshTab.session) {
            this.aiChatService.attachToTab(tabId, sshTab.session, serverContext)
        }

        this.subscribeUntilDetached(terminal, sshTab.sessionChanged$.subscribe(session => {
            if (session) {
                this.aiChatService.attachToTab(tabId, session, serverContext)
            } else {
                this.aiChatService.detachFromTab(tabId)
            }
        }))

        this.subscribeUntilDetached(terminal, sshTab.destroyed$.subscribe(() => {
            this.aiChatService.detachFromTab(tabId)
        }))
    }
}

@Injectable()
export class AIChatToolbarButtonProvider extends ToolbarButtonProvider {
    constructor (private aiChatService: AIChatService) {
        super()
    }

    provide (): ToolbarButton[] {
        return [
            {
                icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="9" y1="10" x2="15" y2="10"/><line x1="12" y1="7" x2="12" y2="13"/></svg>`,
                title: 'AI Chat',
                weight: 10,
                click: () => {
                    this.aiChatService.toggleVisibility()
                },
            },
        ]
    }
}

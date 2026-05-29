import { NgModule } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { NgbModule } from '@ng-bootstrap/ng-bootstrap'
import { ToastrModule } from 'ngx-toastr'
import TabbyCoreModule, { ToolbarButtonProvider, ConfigProvider } from 'tabby-core'
import { TerminalDecorator } from 'tabby-terminal'
import { SettingsTabProvider } from 'tabby-settings'

import { AIChatConfigProvider } from './config'

import { AISidebarComponent } from './components/aiSidebar.component'
import { AISettingsTabComponent } from './components/aiSettingsTab.component'

import { AIChatTerminalDecorator, AIChatToolbarButtonProvider } from './terminalDecorator'
import { AISettingsTabProvider } from './settings'
import { SidebarHostService } from './services/sidebarHost.service'

@NgModule({
    imports: [
        CommonModule,
        FormsModule,
        NgbModule,
        ToastrModule,
        TabbyCoreModule,
    ],
    providers: [
        { provide: ConfigProvider, useClass: AIChatConfigProvider, multi: true },
        { provide: TerminalDecorator, useClass: AIChatTerminalDecorator, multi: true },
        { provide: ToolbarButtonProvider, useClass: AIChatToolbarButtonProvider, multi: true },
        { provide: SettingsTabProvider, useClass: AISettingsTabProvider, multi: true },
    ],
    declarations: [
        AISidebarComponent,
        AISettingsTabComponent,
    ],
})
export default class AIChatModule {
    constructor (sidebarHost: SidebarHostService) {
        // SidebarHostService is instantiated here to start listening for visibility changes
    }
}

export { AIChatService } from './services/aiChat.service'
export { AIAgentService } from './services/aiAgent.service'
export { CommandApprovalService } from './services/commandApproval.service'
export { SSHExtractorService } from './services/sshExecutor.service'
export { AuditService, LocalAuditLogger, RemoteAuditLogger } from './services/audit.service'
export { SidebarHostService } from './services/sidebarHost.service'
export { AuditLogger } from './api/auditLogger'
export * from './api/interfaces'
import { Component } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import { ConfigService } from 'tabby-core'
import { AIAgentService } from '../services/aiAgent.service'

@Component({
    template: require('./aiSettingsTab.component.pug'),
    styles: [require('./aiSettingsTab.component.scss')],
})
export class AISettingsTabComponent {
    connectionStatus: 'unknown' | 'testing' | 'success' | 'failed' = 'unknown'
    connectionMessage = ''

    constructor (
        public config: ConfigService,
        private aiAgent: AIAgentService,
    ) {}

    saveConfig (): void {
        this.config.save()
        this.aiAgent.updateConfig({})
    }

    async testConnection (): Promise<void> {
        this.connectionStatus = 'testing'
        this.connectionMessage = ''

        this.config.save()

        try {
            const result = await firstValueFrom(this.aiAgent.validateConnection())
            if (result) {
                this.connectionStatus = 'success'
                this.connectionMessage = '连接成功！API 可用'
            } else {
                this.connectionStatus = 'failed'
                this.connectionMessage = '连接失败，请检查 API Key 和 Base URL'
            }
        } catch (err: any) {
            this.connectionStatus = 'failed'
            this.connectionMessage = `连接失败: ${err.message || err}`
        }
    }
}
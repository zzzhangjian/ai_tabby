import { ConfigProvider } from 'tabby-core'
import { DEFAULT_AI_CONFIG } from './api/interfaces'

export class AIChatConfigProvider extends ConfigProvider {
    defaults = {
        aiChatPlugin: DEFAULT_AI_CONFIG,
    }
}
import {
    Injectable,
    ApplicationRef,
    createComponent,
    EmbeddedViewRef,
    EnvironmentInjector,
} from '@angular/core'
import { AISidebarComponent } from '../components/aiSidebar.component'
import { AIChatService } from './aiChat.service'

@Injectable({ providedIn: 'root' })
export class SidebarHostService {
    private componentRef: any = null
    private hostElement: HTMLElement | null = null

    constructor (
        private appRef: ApplicationRef,
        private injector: EnvironmentInjector,
        private aiChatService: AIChatService,
    ) {
        this.init()
    }

    private init (): void {
        this.aiChatService.visible$.subscribe(visible => {
            if (visible) {
                this.show()
            } else {
                this.hide()
            }
        })
    }

    private show (): void {
        if (this.componentRef) {
            this.hostElement!.style.display = 'flex'
            return
        }

        this.hostElement = document.createElement('div')
        this.hostElement.id = 'ai-sidebar-container'
        this.hostElement.style.cssText = `
            position: fixed;
            top: 0;
            right: 0;
            width: 380px;
            height: 100%;
            z-index: 10000;
            display: flex;
            flex-direction: column;
            box-shadow: -2px 0 12px rgba(0,0,0,0.3);
        `

        document.body.appendChild(this.hostElement)

        this.componentRef = createComponent(AISidebarComponent, {
            environmentInjector: this.injector,
        })

        this.appRef.attachView(this.componentRef.hostView)
        this.hostElement.appendChild(
            (this.componentRef.hostView as EmbeddedViewRef<any>).rootNodes[0]
        )
    }

    private hide (): void {
        if (this.hostElement) {
            this.hostElement.style.display = 'none'
        }
    }
}
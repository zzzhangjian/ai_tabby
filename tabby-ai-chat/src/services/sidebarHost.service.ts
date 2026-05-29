import {
    Injectable,
    ApplicationRef,
    createComponent,
    EmbeddedViewRef,
    EnvironmentInjector,
} from '@angular/core'
import { AISidebarComponent } from '../components/aiSidebar.component'
import { AIChatService } from './aiChat.service'
import { Subscription } from 'rxjs'

@Injectable({ providedIn: 'root' })
export class SidebarHostService {
    private componentRef: any = null
    private sidebarElement: HTMLElement | null = null
    private wrapperElement: HTMLElement | null = null
    private resizeHandle: HTMLElement | null = null
    private visibilitySub: Subscription | null = null
    private resizeObserver: ResizeObserver | null = null
    private styleElement: HTMLStyleElement | null = null
    private isDragging = false
    private dragStartX = 0
    private dragStartWidth = 0

    constructor (
        private appRef: ApplicationRef,
        private injector: EnvironmentInjector,
        private aiChatService: AIChatService,
    ) {
        this.init()
    }

    private init (): void {
        this.visibilitySub = this.aiChatService.visible$.subscribe(visible => {
            if (visible) {
                this.show()
            } else {
                this.hide()
            }
        })
    }

    private findActiveTabBody (): HTMLElement | null {
        const activeTabBody = document.querySelector('tab-body.content-tab-active')
        return activeTabBody as HTMLElement | null
    }

    private show (): void {
        const tabBody = this.findActiveTabBody()
        if (!tabBody) {
            setTimeout(() => this.show(), 200)
            return
        }

        if (this.componentRef && this.wrapperElement) {
            this.wrapperElement.style.display = 'flex'
            this.applyLayout(tabBody)
            return
        }

        this.createSidebar(tabBody)
    }

    private hide (): void {
        if (this.wrapperElement) {
            this.wrapperElement.style.display = 'none'
            this.restoreLayout()
        }
    }

    private createSidebar (tabBody: HTMLElement): void {
        this.resizeHandle = document.createElement('div')
        this.resizeHandle.className = 'ai-sidebar-resize-handle'
        this.resizeHandle.style.cssText = `
            position: absolute;
            left: 0;
            top: 0;
            bottom: 0;
            width: 4px;
            cursor: col-resize;
            z-index: 20;
            background: transparent;
            transition: background 0.15s ease;
        `

        this.resizeHandle.addEventListener('mouseenter', () => {
            if (!this.isDragging && this.resizeHandle) {
                this.resizeHandle.style.background = 'rgba(137, 180, 250, 0.3)'
            }
        })

        this.resizeHandle.addEventListener('mouseleave', () => {
            if (!this.isDragging && this.resizeHandle) {
                this.resizeHandle.style.background = 'transparent'
            }
        })

        this.resizeHandle.addEventListener('mousedown', (e: MouseEvent) => {
            e.preventDefault()
            this.startDrag(e)
        })

        this.wrapperElement = document.createElement('div')
        this.wrapperElement.id = 'ai-sidebar-wrapper'
        this.wrapperElement.style.cssText = `
            display: flex;
            flex-direction: column;
            width: 380px;
            min-width: 280px;
            max-width: 800px;
            height: 100%;
            flex-shrink: 0;
            border-left: 1px solid var(--tabby-border-color, #313244);
            background: var(--tabby-body-bg, #1e1e2e);
            z-index: 10;
            position: relative;
        `

        this.componentRef = createComponent(AISidebarComponent, {
            environmentInjector: this.injector,
        })

        this.appRef.attachView(this.componentRef.hostView)
        this.sidebarElement = (this.componentRef.hostView as EmbeddedViewRef<any>).rootNodes[0] as HTMLElement
        this.wrapperElement.appendChild(this.sidebarElement!)
        this.wrapperElement.appendChild(this.resizeHandle)

        tabBody.appendChild(this.wrapperElement)
        this.applyLayout(tabBody)

        this.resizeObserver = new ResizeObserver(() => {
            if (this.aiChatService.isVisible) {
                this.applyLayout(tabBody)
            }
        })
        this.resizeObserver.observe(tabBody)
    }

    private startDrag (e: MouseEvent): void {
        this.isDragging = true
        this.dragStartX = e.clientX
        this.dragStartWidth = this.wrapperElement!.offsetWidth

        if (this.resizeHandle) {
            this.resizeHandle.style.background = 'rgba(137, 180, 250, 0.5)'
        }

        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
        document.body.style.webkitUserSelect = 'none'

        const onMouseMove = (ev: MouseEvent) => {
            if (!this.isDragging || !this.wrapperElement) return
            const delta = this.dragStartX - ev.clientX
            const newWidth = Math.min(800, Math.max(280, this.dragStartWidth + delta))
            this.wrapperElement.style.width = `${newWidth}px`
        }

        const onMouseUp = () => {
            this.isDragging = false
            document.body.style.cursor = ''
            document.body.style.userSelect = ''
            document.body.style.webkitUserSelect = ''

            if (this.resizeHandle) {
                this.resizeHandle.style.background = 'transparent'
            }

            document.removeEventListener('mousemove', onMouseMove)
            document.removeEventListener('mouseup', onMouseUp)
        }

        document.addEventListener('mousemove', onMouseMove)
        document.addEventListener('mouseup', onMouseUp)
    }

    private applyLayout (tabBody: HTMLElement): void {
        tabBody.style.flexDirection = 'row'
        tabBody.style.overflow = 'hidden'

        const firstChild = tabBody.firstChild as HTMLElement
        if (firstChild && firstChild !== this.wrapperElement) {
            firstChild.style.flex = '1 1 0'
            firstChild.style.minWidth = '0'
            firstChild.style.overflow = 'hidden'
        }

        if (!this.styleElement) {
            this.styleElement = document.createElement('style')
            this.styleElement.id = 'ai-sidebar-scrollbars'
            this.styleElement.textContent = `
                tab-body.content-tab-active > :not(#ai-sidebar-wrapper) {
                    overflow: hidden !important;
                }
                tab-body.content-tab-active > :not(#ai-sidebar-wrapper) *::-webkit-scrollbar {
                    display: none !important;
                    width: 0 !important;
                    height: 0 !important;
                }
                tab-body.content-tab-active > :not(#ai-sidebar-wrapper) * {
                    scrollbar-width: none !important;
                    -ms-overflow-style: none !important;
                }
            `
            document.head.appendChild(this.styleElement)
        }
    }

    private restoreLayout (): void {
        const tabBody = this.findActiveTabBody()
        if (!tabBody) return

        tabBody.style.flexDirection = ''
        tabBody.style.overflow = ''

        const firstChild = tabBody.firstChild as HTMLElement
        if (firstChild && firstChild !== this.wrapperElement) {
            firstChild.style.flex = ''
            firstChild.style.minWidth = ''
            firstChild.style.overflow = ''
        }

        if (this.styleElement) {
            this.styleElement.remove()
            this.styleElement = null
        }
    }

    ngOnDestroy (): void {
        if (this.visibilitySub) {
            this.visibilitySub.unsubscribe()
        }
        if (this.resizeObserver) {
            this.resizeObserver.disconnect()
        }
        if (this.styleElement) {
            this.styleElement.remove()
            this.styleElement = null
        }
        if (this.componentRef) {
            this.appRef.detachView(this.componentRef.hostView)
            this.componentRef.destroy()
        }
        if (this.wrapperElement) {
            this.wrapperElement.remove()
        }
    }
}

import { Injectable } from '@angular/core'
import { BehaviorSubject, Observable } from 'rxjs'
import { RiskLevel, GeneratedCommand, ApprovalStatus } from '../api/interfaces'
import { Logger, LogService } from 'tabby-core'

export interface ApprovalState {
    command: GeneratedCommand | null
    status: ApprovalStatus
    errorMessage?: string
}

@Injectable({ providedIn: 'root' })
export class CommandApprovalService {
    private state = new BehaviorSubject<ApprovalState>({
        command: null,
        status: 'pending',
    })

    private logger: Logger

    get state$ (): Observable<ApprovalState> { return this.state.asObservable() }
    get currentState (): ApprovalState { return this.state.value }

    constructor (logService: LogService) {
        this.logger = logService.create('command-approval')
    }

    proposeCommand (command: GeneratedCommand): void {
        this.logger.info(`Proposing command: "${command.command}" [${command.riskLevel}]`)
        this.state.next({
            command,
            status: 'pending',
        })
    }

    approve (): void {
        if (!this.state.value.command) {
            this.logger.warn('Cannot approve: no command')
            return
        }
        this.logger.info(`Command approved: "${this.state.value.command.command}"`)
        this.state.next({
            ...this.state.value,
            status: 'approved',
        })
    }

    reject (): void {
        if (!this.state.value.command) {
            this.logger.warn('Cannot reject: no command')
            return
        }
        this.logger.info(`Command rejected: "${this.state.value.command.command}"`)
        this.state.next({
            ...this.state.value,
            status: 'rejected',
        })
    }

    setExecuting (): void {
        this.state.next({
            ...this.state.value,
            status: 'executing',
        })
    }

    setCompleted (): void {
        this.state.next({
            ...this.state.value,
            status: 'completed',
        })
    }

    setError (errorMessage: string): void {
        this.logger.error(`Execution error: ${errorMessage}`)
        this.state.next({
            ...this.state.value,
            status: 'error',
            errorMessage,
        })
    }

    reset (): void {
        this.state.next({
            command: null,
            status: 'pending',
        })
    }

    getRiskLabel (level: RiskLevel): string {
        switch (level) {
            case 'L1': return '低风险'
            case 'L2': return '中风险'
            case 'L3': return '高风险'
        }
    }

    getRiskColor (level: RiskLevel): string {
        switch (level) {
            case 'L1': return '#4caf50'
            case 'L2': return '#ff9800'
            case 'L3': return '#f44336'
        }
    }

    getApprovalRequired (level: RiskLevel): boolean {
        return level !== 'L1'
    }

    canAutoApprove (command: GeneratedCommand): boolean {
        return command.riskLevel === 'L1' && !command.needApproval
    }
}
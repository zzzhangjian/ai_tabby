import { Injectable } from '@angular/core'
import { Observable, Subject, throwError, timer } from 'rxjs'
import { takeUntil, timeout, catchError, finalize } from 'rxjs/operators'
import { BaseSession } from 'tabby-terminal'
import { Logger, LogService } from 'tabby-core'
import { ExecutionResult } from '../api/interfaces'

const DEFAULT_TIMEOUT = 60000

const PROMPT_PATTERNS = [
    /\n[^\n]*[\$#]\s*$/,
    /\n[^\n]*❯\s*$/,
    /\n[^\n]*➜\s*$/,
    /\n[^\n]*▶\s*$/,
]

@Injectable({ providedIn: 'root' })
export class SSHExtractorService {
    private logger: Logger
    private activeExecution: { abort: Subject<void> } | null = null

    constructor (logService: LogService) {
        this.logger = logService.create('ssh-executor')
    }

    executeCommand (
        session: BaseSession,
        command: string,
        options?: { timeoutMs?: number; signal?: AbortSignal },
    ): Observable<ExecutionResult> {
        if (!session || !session.open) {
            return throwError(() => new Error('SSH 会话未连接或已关闭'))
        }

        if (this.activeExecution) {
            this.activeExecution.abort.next()
            this.activeExecution = null
        }

        const abort = new Subject<void>()
        const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT
        const startTime = Date.now()

        if (options?.signal) {
            options.signal.addEventListener('abort', () => {
                abort.next()
                abort.complete()
            })
        }

        this.activeExecution = { abort }

        let outputBuffer = ''
        let completed = false
        let capturing = false
        let promptCount = 0

        const outputSub = session.output$.subscribe({
            next: (data: string) => {
                if (completed) return

                if (capturing) {
                    outputBuffer += data
                }

                if (this.detectPrompt(outputBuffer)) {
                    promptCount++
                    if (promptCount >= 1) {
                        completed = true
                        abort.next()
                    }
                }
            },
            error: () => {
                abort.next()
            },
        })

        capturing = true

        this.logger.info(`Executing command via SSH: "${command}"`)
        session.write(Buffer.from(`${command}\n`, 'utf-8'))

        return new Observable<ExecutionResult>(observer => {
            const subscription = abort.pipe(
                timeout(timeoutMs),
                takeUntil(timer(timeoutMs + 1000)),
                finalize(() => outputSub.unsubscribe()),
            ).subscribe({
                next: () => {
                    subscription.unsubscribe()

                    const duration = Date.now() - startTime
                    const cleanOutput = this.cleanCommandOutput(outputBuffer, command)

                    this.logger.info(`Command completed in ${duration}ms`)
                    this.activeExecution = null

                    observer.next({
                        stdout: cleanOutput,
                        stderr: '',
                        exitCode: 0,
                        duration,
                    })
                    observer.complete()
                },
                error: () => {
                    subscription.unsubscribe()

                    const duration = Date.now() - startTime
                    const errorMsg = `命令执行超时 (${timeoutMs / 1000}s)`
                    this.logger.warn(errorMsg)
                    this.activeExecution = null

                    observer.next({
                        stdout: this.cleanCommandOutput(outputBuffer, command),
                        stderr: errorMsg,
                        exitCode: -1,
                        duration,
                        errorMessage: errorMsg,
                    })
                    observer.complete()
                },
            })
        }).pipe(
            catchError(err => {
                this.logger.error('SSH execution error:', err)
                return throwError(() => new Error(`SSH 执行失败: ${err.message || err}`))
            }),
        )
    }

    private detectPrompt (output: string): boolean {
        const tail = output.slice(-200)
        for (const pattern of PROMPT_PATTERNS) {
            if (pattern.test(tail)) {
                return true
            }
        }
        return false
    }

    private cleanCommandOutput (raw: string, command: string): string {
        let cleaned = raw
        cleaned = cleaned.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
        cleaned = cleaned.replace(/\x1B\][^\x07]*\x07/g, '')
        cleaned = cleaned.replace(/\x1B\[[\?]?[0-9;]*[a-zA-Z]/g, '')
        cleaned = cleaned.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
        cleaned = cleaned.replace(/\r\n/g, '\n')
        cleaned = cleaned.replace(/\r/g, '')
        cleaned = cleaned.trim()

        const lines = cleaned.split('\n')
        if (lines.length === 0) return cleaned

        const lastLine = lines[lines.length - 1] ?? ''
        const promptMatch = lastLine.match(/^(?:\(.*?\)\s*)?(\S+@\S+:.*?[\$#])\s*$/)
        const prompt = promptMatch ? promptMatch[1] : ''

        const firstLine = lines[0] ?? ''
        const isCmdEcho = firstLine.trim() === command.trim()
            || firstLine.trim().endsWith(command.trim())

        if (prompt && isCmdEcho) {
            lines[0] = `${prompt} ${command.trim()}`
        }

        if (prompt && lines.length >= 1) {
            lines[lines.length - 1] = prompt
        }

        return lines.join('\n').trim()
    }

    abortCurrentExecution (): void {
        if (this.activeExecution) {
            this.logger.info('Aborting current execution')
            this.activeExecution.abort.next()
            this.activeExecution = null
        }
    }
}

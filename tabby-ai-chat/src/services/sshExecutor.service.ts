import { Injectable } from '@angular/core'
import { Observable, Subject, throwError, timer } from 'rxjs'
import { takeUntil, timeout, catchError, finalize } from 'rxjs/operators'
import { BaseSession } from 'tabby-terminal'
import { Logger, LogService } from 'tabby-core'
import { ExecutionResult } from '../api/interfaces'

const DEFAULT_TIMEOUT = 60000
const SENTINEL_START = '\n__TABBY_AI_CMD_START__'
const SENTINEL_END = '\n__TABBY_AI_CMD_END__\n'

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
        let started = false
        let ended = false

        const outputSub = session.output$.subscribe({
            next: (data: string) => {
                if (ended) return

                if (!started && data.includes(SENTINEL_START)) {
                    started = true
                    const idx = data.indexOf(SENTINEL_START) + SENTINEL_START.length
                    const remaining = data.substring(idx)
                    if (remaining.includes(SENTINEL_END)) {
                        const endIdx = remaining.indexOf(SENTINEL_END)
                        outputBuffer += remaining.substring(0, endIdx)
                        ended = true
                        abort.next()
                    } else {
                        outputBuffer = remaining
                    }
                    return
                }

                if (started) {
                    if (data.includes(SENTINEL_END)) {
                        const endIdx = data.indexOf(SENTINEL_END)
                        outputBuffer += data.substring(0, endIdx)
                        ended = true
                        abort.next()
                    } else {
                        outputBuffer += data
                    }
                }
            },
            error: () => {
                abort.next()
            },
        })

        const wrappedCommand = `stty -echo 2>/dev/null; echo "${SENTINEL_START}"; ${command}; echo "${SENTINEL_END}"; stty echo 2>/dev/null\n`

        this.logger.info(`Executing command via SSH: "${command}"`)
        session.write(Buffer.from(wrappedCommand, 'utf-8'))

        return new Observable<ExecutionResult>(observer => {
            const subscription = abort.pipe(
                timeout(timeoutMs),
                takeUntil(timer(timeoutMs + 1000)),
                finalize(() => outputSub.unsubscribe()),
            ).subscribe({
                next: () => {
                    subscription.unsubscribe()

                    const duration = Date.now() - startTime
                    const cleanOutput = this.cleanOutput(outputBuffer)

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
                        stdout: this.cleanOutput(outputBuffer),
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

    private cleanOutput (raw: string): string {
        return raw
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
            .replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '')
            .trim()
    }

    abortCurrentExecution (): void {
        if (this.activeExecution) {
            this.logger.info('Aborting current execution')
            this.activeExecution.abort.next()
            this.activeExecution = null
        }
    }
}
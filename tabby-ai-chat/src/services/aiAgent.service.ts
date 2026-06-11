import { Injectable } from '@angular/core'
import { OpenAI } from 'openai'
import { Observable, from, of, throwError, Subject } from 'rxjs'
import { catchError, map } from 'rxjs/operators'
import { ConfigService, Logger, LogService } from 'tabby-core'
import { AIPluginConfig, DEFAULT_AI_CONFIG, CommandStep } from '../api/interfaces'

const SYSTEM_PROMPT = `You are a Linux/Unix command-line assistant integrated into Tabby Terminal.
Your job is to convert the user's natural language request into safe, executable shell commands.

## Output Format
You MUST respond with ONLY a valid JSON object and nothing else. The JSON object must follow this exact schema:

{
  "explanation": "<brief overall explanation in Chinese of what the task accomplishes>",
  "steps": [
    {
      "command": "<the shell command to execute>",
      "explanation": "<brief explanation in Chinese of what this step does>",
      "riskLevel": "L1" | "L2" | "L3",
      "needApproval": true | false
    }
  ]
}

## Step Decomposition Rules
1. Break complex tasks into sequential steps. For example, "deploy a new service" should become: backup old files → deploy new package → check startup logs
2. Each step should be a single, atomic command that can be independently verified
3. Steps should be ordered by execution sequence, with verification steps after critical operations
4. For simple requests that only need one command, output a single step
5. Always include a verification/check step after destructive or risky operations (e.g., check logs after restart, verify file exists after copy)
6. Maximum 5 steps. If more are needed, combine related operations

## Risk Level Definitions
- **L1 (Low Risk)**: Reading/querying operations. No modifications. Examples: ls, cat, grep, ps, df, whoami, echo, pwd
- **L2 (Medium Risk)**: Operations that modify the system but are reversible or limited in scope. Examples: cp, mv, mkdir, chmod, kill, systemctl restart, npm install, git operations, docker run/stop
- **L3 (High Risk)**: Destructive or irreversible operations. Examples: rm -rf, format, dd, chown -R, DROP TABLE queries, shutdown, iptables modifications, writes to /etc or /boot, curl | bash, eval

## Rules
1. Always use the safest possible approach to achieve the user's goal
2. Prefer built-in Linux commands over requiring additional installations
3. If the user's request is ambiguous, choose the most likely safe interpretation
4. For L3 commands, always set needApproval to true
5. The explanation should be concise, practical, and in Chinese
6. Do NOT include any markdown code blocks, only the raw JSON
7. Never generate commands that could brick the system (mkfs on mounted partitions, etc.)

## Server Context ( provided when available)
- Host: the target server hostname
- User: the current SSH user
- CWD: current working directory on the server`

@Injectable({ providedIn: 'root' })
export class AIAgentService {
    private client: OpenAI | null = null
    private logger: Logger

    constructor (
        private configService: ConfigService,
        logService: LogService,
    ) {
        this.logger = logService.create('ai-agent')
        this.initConfigWatch()
    }

    private initConfigWatch (): void {
        this.configService.ready$.subscribe(ready => {
            if (ready) {
                this.refreshClient()
            }
        })

        this.configService.changed$.subscribe(() => {
            this.refreshClient()
        })

        this.refreshClient()
    }

    private getPluginConfig (): AIPluginConfig {
        const cfg = this.configService.store?.aiChatPlugin as AIPluginConfig | undefined
        return cfg ?? DEFAULT_AI_CONFIG
    }

    private refreshClient (): void {
        const cfg = this.getPluginConfig()
        if (cfg?.apiKey && cfg?.apiBaseURL) {
            this.client = new OpenAI({
                apiKey: cfg.apiKey,
                baseURL: cfg.apiBaseURL,
                dangerouslyAllowBrowser: true,
            })
            this.logger.info('OpenAI client initialized')
        } else {
            this.client = null
            this.logger.info('OpenAI client not initialized: missing apiKey or apiBaseURL')
        }
    }

    updateConfig (partial: Partial<AIPluginConfig>): void {
        if (!this.configService.store) return
        const current = this.configService.store.aiChatPlugin as AIPluginConfig
        if (current) {
            Object.assign(current, partial)
        }
        this.refreshClient()
    }

    getConfig (): AIPluginConfig {
        return { ...this.getPluginConfig() }
    }

    generateCommand (
        userMessage: string,
        serverContext?: { host?: string; user?: string; cwd?: string },
    ): Observable<{ explanation: string; steps: CommandStep[] }> {
        this.refreshClient()
        if (!this.client) {
            return throwError(() => new Error('AI API 未配置，请在设置中填写 API Key 和 Base URL'))
        }

        const cfg = this.getPluginConfig()

        let contextStr = ''
        if (serverContext) {
            const parts: string[] = []
            if (serverContext.host) parts.push(`Host: ${serverContext.host}`)
            if (serverContext.user) parts.push(`User: ${serverContext.user}`)
            if (serverContext.cwd) parts.push(`CWD: ${serverContext.cwd}`)
            if (parts.length > 0) {
                contextStr = `\nServer Context:\n${parts.join('\n')}`
            }
        }

        const fullPrompt = `${userMessage}${contextStr}`

        this.logger.info('Sending AI request:', fullPrompt.substring(0, 200))

        return from(this.client.chat.completions.create({
            model: cfg.model,
            messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: fullPrompt },
            ],
            max_tokens: cfg.maxTokens,
            temperature: cfg.temperature,
        })).pipe(
            map(response => {
                const rawContent = response.choices[0]?.message?.content?.trim() ?? ''
                return this.parseCommandResponse(rawContent)
            }),
            catchError(err => {
                this.logger.error('AI API error:', err)
                return throwError(() => new Error(`AI API 调用失败: ${err.message || err}`))
            }),
        )
    }

    private parseCommandResponse (rawContent: string): { explanation: string; steps: CommandStep[] } {
        let jsonStr = rawContent

        const jsonMatch = rawContent.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/)
        if (jsonMatch) {
            jsonStr = jsonMatch[1].trim()
        }

        try {
            const parsed = JSON.parse(jsonStr)

            // 新格式：包含 steps 数组
            if (parsed.steps && Array.isArray(parsed.steps) && parsed.steps.length > 0) {
                const steps: CommandStep[] = parsed.steps.map((step: any, index: number) => ({
                    stepIndex: index,
                    command: String(step.command ?? '').trim(),
                    explanation: String(step.explanation ?? ''),
                    riskLevel: this.normalizeRiskLevel(step.riskLevel),
                    needApproval: Boolean(step.needApproval ?? true),
                    status: 'pending' as const,
                    executionResult: null,
                }))
                return {
                    explanation: String(parsed.explanation ?? ''),
                    steps,
                }
            }

            // 兼容旧格式：单命令
            if (parsed.command) {
                return {
                    explanation: String(parsed.explanation ?? ''),
                    steps: [{
                        stepIndex: 0,
                        command: String(parsed.command).trim(),
                        explanation: String(parsed.explanation ?? ''),
                        riskLevel: this.normalizeRiskLevel(parsed.riskLevel),
                        needApproval: Boolean(parsed.needApproval ?? true),
                        status: 'pending' as const,
                        executionResult: null,
                    }],
                }
            }

            return { explanation: rawContent, steps: [] }
        } catch {
            this.logger.warn('Failed to parse AI JSON response, falling back to raw extraction')
            const fallbackCmd = this.extractCommandFallback(rawContent)
            return {
                explanation: rawContent,
                steps: fallbackCmd ? [{
                    stepIndex: 0,
                    command: fallbackCmd,
                    explanation: rawContent,
                    riskLevel: 'L2',
                    needApproval: true,
                    status: 'pending' as const,
                    executionResult: null,
                }] : [],
            }
        }
    }

    private normalizeRiskLevel (level: unknown): 'L1' | 'L2' | 'L3' {
        const l = String(level ?? 'L2').toUpperCase()
        if (l === 'L1' || l === 'LOW') return 'L1'
        if (l === 'L3' || l === 'HIGH') return 'L3'
        return 'L2'
    }

    private extractCommandFallback (text: string): string {
        const lines = text.split('\n')
        for (const line of lines) {
            const trimmed = line.trim()
            if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('//') && !trimmed.startsWith('#')) {
                if (/^[a-z][a-z0-9_\-.[\]]*(?:\s+|$)/i.test(trimmed)) {
                    return trimmed
                }
            }
        }
        return text
    }

    explainOutput (command: string, stdout: string, stderr: string): Observable<string> {
        this.refreshClient()
        if (!this.client) {
            return throwError(() => new Error('AI API 未配置'))
        }

        const cfg = this.getPluginConfig()

        const prompt = `请用简洁的中文解释以下命令的执行结果：

命令: ${command}

标准输出:
${stdout || '(无输出)'}

标准错误:
${stderr || '(无错误)'}

请说明:
1. 命令是否执行成功
2. 输出结果的含义
3. 如果有错误，解释错误原因和建议`

        return from(this.client.chat.completions.create({
            model: cfg.model,
            messages: [
                { role: 'user', content: prompt },
            ],
            max_tokens: cfg.maxTokens,
            temperature: 0.3,
        })).pipe(
            map(response => {
                return response.choices[0]?.message?.content?.trim() ?? '无法解释输出'
            }),
            catchError(err => {
                this.logger.error('AI explain error:', err)
                return throwError(() => new Error(`输出解释失败: ${err.message || err}`))
            }),
        )
    }

    explainCommand (command: string): Observable<string> {
        this.refreshClient()
        if (!this.client) {
            return throwError(() => new Error('AI API 未配置'))
        }

        const cfg = this.getPluginConfig()

        const prompt = `请用简洁的中文解释以下命令，并给出常用参数和使用示例：

命令: ${command}

请按以下格式回答:
1. **命令说明**：简要说明该命令的作用
2. **常用参数**：列出 3-5 个常用参数及其含义
3. **使用示例**：给出 2-3 个常见使用场景的示例命令`

        return from(this.client.chat.completions.create({
            model: cfg.model,
            messages: [
                { role: 'user', content: prompt },
            ],
            max_tokens: cfg.maxTokens,
            temperature: 0.3,
        })).pipe(
            map(response => {
                return response.choices[0]?.message?.content?.trim() ?? '无法解释命令'
            }),
            catchError(err => {
                this.logger.error('AI explain command error:', err)
                return throwError(() => new Error(`命令解释失败: ${err.message || err}`))
            }),
        )
    }

    streamChat (
        messages: Array<{ role: string; content: string }>,
        options?: { max_tokens?: number; temperature?: number },
    ): Observable<string> {
        this.refreshClient()
        if (!this.client) {
            return throwError(() => new Error('AI API 未配置'))
        }

        const cfg = this.getPluginConfig()
        const subject = new Subject<string>()

        this.client.chat.completions.create({
            model: cfg.model,
            messages: messages as any,
            max_tokens: options?.max_tokens ?? cfg.maxTokens,
            temperature: options?.temperature ?? cfg.temperature,
            stream: true,
        }).then(async stream => {
            for await (const chunk of stream) {
                const delta = chunk.choices[0]?.delta?.content
                if (delta) {
                    subject.next(delta)
                }
            }
            subject.complete()
        }).catch(err => {
            this.logger.error('AI stream error:', err)
            subject.error(new Error(`AI 流式调用失败: ${err.message || err}`))
        })

        return subject.asObservable()
    }

    generateCommandStream (
        userMessage: string,
        serverContext?: { host?: string; user?: string; cwd?: string },
    ): Observable<string> {
        this.refreshClient()
        if (!this.client) {
            return throwError(() => new Error('AI API 未配置，请在设置中填写 API Key 和 Base URL'))
        }

        let contextStr = ''
        if (serverContext) {
            const parts: string[] = []
            if (serverContext.host) parts.push(`Host: ${serverContext.host}`)
            if (serverContext.user) parts.push(`User: ${serverContext.user}`)
            if (serverContext.cwd) parts.push(`CWD: ${serverContext.cwd}`)
            if (parts.length > 0) {
                contextStr = `\nServer Context:\n${parts.join('\n')}`
            }
        }

        const fullPrompt = `${userMessage}${contextStr}`

        return this.streamChat([
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: fullPrompt },
        ])
    }

    explainOutputStream (command: string, stdout: string, stderr: string): Observable<string> {
        this.refreshClient()
        if (!this.client) {
            return throwError(() => new Error('AI API 未配置'))
        }

        const prompt = `请用简洁的中文解释以下命令的执行结果：

命令: ${command}

标准输出:
${stdout || '(无输出)'}

标准错误:
${stderr || '(无错误)'}

请说明:
1. 命令是否执行成功
2. 输出结果的含义
3. 如果有错误，解释错误原因和建议`

        return this.streamChat([{ role: 'user', content: prompt }], { temperature: 0.3 })
    }

    validateConnection (): Observable<boolean> {
        this.refreshClient()
        if (!this.client) {
            return of(false)
        }

        return from(this.client.models.list().then(() => true).catch(() => false))
    }
}

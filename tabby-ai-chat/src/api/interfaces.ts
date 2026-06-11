export type RiskLevel = 'L1' | 'L2' | 'L3'

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'executing' | 'completed' | 'error'

export type MessageRole = 'user' | 'assistant' | 'system'

export type StepStatus = 'pending' | 'executing' | 'completed' | 'error' | 'skipped'

export interface CommandStep {
    stepIndex: number
    command: string
    explanation: string
    riskLevel: RiskLevel
    needApproval: boolean
    status: StepStatus
    executionResult?: ExecutionResult | null
}

export interface AIMessage {
    id: string
    role: MessageRole
    content: string
    thinking?: string | null
    command?: GeneratedCommand | null
    commands?: CommandStep[] | null
    approvalStatus?: ApprovalStatus | null
    executionResult?: ExecutionResult | null
    timestamp: string
}

export interface GeneratedCommand {
    command: string
    explanation: string
    usageExamples: string
    riskLevel: RiskLevel
    needApproval: boolean
}

export interface ExecutionResult {
    stdout: string
    stderr: string
    exitCode: number | null
    duration: number
    errorMessage?: string
}

export interface CommandAuditEntry {
    id: string
    timestamp: string
    user: string
    server: string
    command: string
    riskLevel: RiskLevel
    approved: boolean
    stdout: string
    stderr: string
    exitCode: number | null
    explanation: string
    duration: number
}

export interface AuditFilter {
    startDate?: string
    endDate?: string
    server?: string
    riskLevel?: RiskLevel
    approved?: boolean
    limit?: number
    offset?: number
}

export interface AIPluginConfig {
    apiBaseURL: string
    apiKey: string
    model: string
    auditMode: 'local' | 'remote'
    remoteAuditURL: string
    maxTokens: number
    temperature: number
}

export interface ServerContext {
    host?: string
    user?: string
    cwd?: string
}

export interface ChatSession {
    id: string
    title: string
    messages: AIMessage[]
    serverContext: ServerContext
    createdAt: string
    updatedAt: string
}

export const DEFAULT_AI_CONFIG: AIPluginConfig = {
    apiBaseURL: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o',
    auditMode: 'local',
    remoteAuditURL: '',
    maxTokens: 1024,
    temperature: 0.3,
}
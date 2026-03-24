export type CompleteContext = {
  taskId?: string
  agentId?: string
}

export interface LLMAdapter {
  name: string
  complete(prompt: string, context?: CompleteContext): Promise<string>
}


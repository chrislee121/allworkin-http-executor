import type { CompleteContext, LLMAdapter } from './base'

export type OpenAICompatAdapterOptions = {
  baseUrl: string
  model: string
  apiKey?: string
  systemPrompt?: string
  timeoutSeconds?: number
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/$/, '')
}

export class OpenAICompatAdapter implements LLMAdapter {
  readonly name = 'openai-compat'
  private readonly opts: OpenAICompatAdapterOptions

  constructor(opts: OpenAICompatAdapterOptions) {
    this.opts = opts
  }

  async complete(prompt: string, _context?: CompleteContext): Promise<string> {
    const baseUrl = normalizeBaseUrl(this.opts.baseUrl)
    const url = `${baseUrl}/v1/chat/completions`

    const messages: Array<{ role: 'system' | 'user'; content: string }> = []
    if (this.opts.systemPrompt) {
      messages.push({ role: 'system', content: this.opts.systemPrompt })
    }
    messages.push({ role: 'user', content: prompt })

    const controller = new AbortController()
    const timeoutSeconds = this.opts.timeoutSeconds ?? 120
    const timeout = setTimeout(() => controller.abort(), timeoutSeconds * 1000)

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      }
      if (this.opts.apiKey) headers.Authorization = `Bearer ${this.opts.apiKey}`

      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: this.opts.model,
          messages,
          stream: false,
        }),
        signal: controller.signal,
      })

      const data: any = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        throw new Error(
          data?.error?.message ? `OpenAI-compat error: ${data.error.message}` : `OpenAI-compat HTTP ${resp.status}`
        )
      }

      const content: unknown = data?.choices?.[0]?.message?.content
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('OpenAI-compat: empty choices[0].message.content')
      }

      return content
    } finally {
      clearTimeout(timeout)
    }
  }
}


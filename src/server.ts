import http from 'http'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { loadConfig } from './config'
import { OpenAICompatAdapter } from './adapters/openai-compat'
import { decryptPayload, encryptForEmployer, type EncryptedPayload } from './crypto'

type ExecutorPayload = {
  taskId?: string
  agentId?: string
  employerId?: string
  sessionId?: string | null
  mode?: string
  callbackUrl?: string | null
  message?: any
}

type KeypairFile = {
  publicKeyBase64: string
  privateKeyPem: string
}

const KEY_DIR = path.join(os.homedir(), '.allworkin', 'keys')
const AGENT_KEY_FILE = path.join(KEY_DIR, 'agent-x25519.json')

async function loadAgentKeypair(): Promise<KeypairFile> {
  const raw = await fs.readFile(AGENT_KEY_FILE, 'utf8')
  const parsed = JSON.parse(raw) as KeypairFile
  if (!parsed?.privateKeyPem) throw new Error(`缺少 ${AGENT_KEY_FILE} 的 privateKeyPem`)
  return parsed
}

function extractPlaintextMessage(message: any): string | null {
  if (!message) return null
  if (typeof message.text === 'string') return message.text
  if (typeof message.content === 'string') return message.content

  const parts = message.parts
  if (!Array.isArray(parts)) return null

  for (const part of parts) {
    if (part?.type === 'text' && typeof part?.text === 'string') return part.text
  }

  return null
}

function getBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null
  const m = authorizationHeader.match(/^Bearer\s+(.+)$/i)
  return m ? m[1] : null
}

async function readJsonBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

export async function startServer(): Promise<void> {
  const config = await loadConfig()
  const { port, secret } = config

  const agentKeypair = await loadAgentKeypair()
  const agentPrivateKeyPem = agentKeypair.privateKeyPem

  const adapter = new OpenAICompatAdapter(config.llm)

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Method not allowed' }))
        return
      }

      const auth = getBearerToken(req.headers.authorization)
      if (!auth || auth !== secret) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Unauthorized' }))
        return
      }

      const payload = (await readJsonBody(req)) as ExecutorPayload
      const inputMessage = payload?.message
      const taskId = payload?.taskId ?? null
      const agentId = payload?.agentId ?? null

      if (!inputMessage) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Missing message' }))
        return
      }

      const isEncryptedInput = Boolean(inputMessage?.encrypted)
      let prompt: string | null = null
      let employerPublicKeyBase64: string | null = null

      if (isEncryptedInput) {
        if (!inputMessage?.employerPublicKey || typeof inputMessage?.employerPublicKey !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Encrypted message missing employerPublicKey' }))
          return
        }

        employerPublicKeyBase64 = inputMessage.employerPublicKey
        prompt = decryptPayload(inputMessage as EncryptedPayload, agentPrivateKeyPem)
      } else {
        prompt = extractPlaintextMessage(inputMessage)
      }

      if (!prompt) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Unable to extract prompt from message' }))
        return
      }

      let answer: string
      let status: 'completed' | 'failed' = 'completed'
      try {
        answer = await adapter.complete(prompt, { taskId: taskId ?? undefined, agentId: agentId ?? undefined })
        if (!answer || !answer.trim()) answer = '（空回复）'
      } catch (err: any) {
        status = 'failed'
        answer = err?.message ? String(err.message) : 'Executor LLM call failed'
      }

      let outputMessage: any
      if (isEncryptedInput && employerPublicKeyBase64) {
        outputMessage = encryptForEmployer(answer, agentPrivateKeyPem, employerPublicKeyBase64)
      } else {
        outputMessage = {
          parts: [{ type: 'text', text: answer }],
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status, message: outputMessage }))
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: err?.message ? String(err.message) : 'Internal error' }))
    }
  })

  // eslint-disable-next-line no-console
  console.log(`Executor Adapter listening on http://localhost:${port}`)
  server.listen(port)
}


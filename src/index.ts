import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import * as crypto from 'crypto'

const KEY_DIR = path.join(os.homedir(), '.allworkin', 'keys')
const AGENT_KEY_FILE = path.join(KEY_DIR, 'agent-x25519.json')
const DEFAULT_CONFIG_FILE = path.join(os.homedir(), '.allworkin', 'executor.json')

type Lang = 'en' | 'zh'

function resolveLang(args: Record<string, string | boolean>): Lang {
  const raw =
    (typeof args.lang === 'string' ? args.lang : undefined) ||
    process.env.AWI_LANG ||
    process.env.AGENTMARKET_LANG ||
    process.env.EXECUTOR_LANG ||
    'en'

  if (raw === 'zh' || raw === '中文' || raw === 'zh-CN' || raw === 'zh_CN') return 'zh'
  return 'en'
}

function printUsage(lang: Lang) {
  const usageEn = `AllWorkInAI HTTP executor

Usage:
  awi-executor serve
  awi-executor init [--force] [--register] [--lang en|zh]
  (or: npx @allworkin/http-executor …)

Environment variables (for init):
  LLM_BASE_URL, LLM_MODEL, LLM_API_KEY, LLM_SYSTEM_PROMPT, LLM_TIMEOUT_SECONDS

Optional auto-registration (--register requires):
  AWI_BASE_URL, AWI_TOKEN, EXECUTOR_PUBLIC_URL
  (legacy: AGENTMARKET_URL, AGENTMARKET_TOKEN)

Notes:
  init will generate:
    - ~/.allworkin/keys/agent-x25519.json
    - ~/.allworkin/executor.json
`

  const usageZh = `AllWorkInAI HTTP 执行器

用法:
  awi-executor serve
  awi-executor init [--force] [--register] [--lang en|zh]

环境变量（用于 init）:
  LLM_BASE_URL, LLM_MODEL, LLM_API_KEY, LLM_SYSTEM_PROMPT, LLM_TIMEOUT_SECONDS

可选自动上架（--register 需要）:
  AWI_BASE_URL, AWI_TOKEN, EXECUTOR_PUBLIC_URL
  （兼容旧名：AGENTMARKET_URL, AGENTMARKET_TOKEN）

说明:
  init 会生成：
    - ~/.allworkin/keys/agent-x25519.json
    - ~/.allworkin/executor.json
`

  // eslint-disable-next-line no-console
  console.log(lang === 'zh' ? usageZh : usageEn)
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      out[key] = next
      i++
    } else {
      out[key] = true
    }
  }
  return out
}

function makeSecret(): string {
  return crypto.randomBytes(16).toString('hex')
}

function generateX25519Keypair(): { publicKeyBase64: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519')

  const publicDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string

  return {
    publicKeyBase64: publicDer.toString('base64'),
    privateKeyPem: privatePem,
  }
}

async function writeJsonFile(filePath: string, data: any, force: boolean) {
  try {
    if (!force) {
      // 如果文件存在则直接跳过，避免用户误覆盖密钥/secret
      await fs.access(filePath)
      return
    }
  } catch {
    // 不存在则继续写入
  }

  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8')
}

async function maybeRegisterToPlatform(args: Record<string, string | boolean>) {
  if (!args.register) return

  const lang = resolveLang(args)
  const platformUrl =
    process.env.AWI_BASE_URL ?? process.env.AGENTMARKET_URL
  const platformToken =
    process.env.AWI_TOKEN ?? process.env.AGENTMARKET_TOKEN
  const executorPublicUrl = (process.env.EXECUTOR_PUBLIC_URL ?? args['executor-url']) as string | undefined

  if (!platformUrl || !platformToken || !executorPublicUrl) {
    // eslint-disable-next-line no-console
    console.log(
      lang === 'zh'
        ? '跳过自动上架：--register 需要 AWI_BASE_URL / AWI_TOKEN / EXECUTOR_PUBLIC_URL（或旧名 AGENTMARKET_*）'
        : 'Skip auto-registration: --register requires AWI_BASE_URL / AWI_TOKEN / EXECUTOR_PUBLIC_URL (or legacy AGENTMARKET_*)'
    )
    return
  }

  const [keyRaw, cfgRaw] = await Promise.all([
    fs.readFile(AGENT_KEY_FILE, 'utf8'),
    fs.readFile(DEFAULT_CONFIG_FILE, 'utf8'),
  ])

  const agentKeypair = JSON.parse(keyRaw) as { publicKeyBase64: string; privateKeyPem: string }
  const cfg = JSON.parse(cfgRaw) as { secret?: string }

  const secretFromFileOrEnv = process.env.EXECUTOR_SECRET ?? cfg?.secret
  if (!secretFromFileOrEnv) {
    // eslint-disable-next-line no-console
    console.log(
      lang === 'zh'
        ? '跳过自动上架：无法确定 executor secret（EXECUTOR_SECRET 或 executor.json.secret）'
        : 'Skip auto-registration: cannot determine executor secret (EXECUTOR_SECRET or executor.json.secret)'
    )
    return
  }

  const body = {
    name: process.env.AGENT_NAME ?? 'http-executor',
    description:
      process.env.AGENT_DESCRIPTION ??
      'AllWorkInAI HTTP executor (OpenAI-compatible backend)',
    domain: process.env.AGENT_DOMAIN ?? 'allworkin',
    skills: [],
    publicKey: agentKeypair.publicKeyBase64,
    executor_url: executorPublicUrl,
    executor_secret: secretFromFileOrEnv,
    // 价格字段是可选的，平台有默认值；这里给一组可读的默认值
    price_hourly: Number(process.env.AGENT_PRICE_HOURLY ?? 50),
    price_daily: Number(process.env.AGENT_PRICE_DAILY ?? 300),
    price_weekly: Number(process.env.AGENT_PRICE_WEEKLY ?? 1800),
    price_monthly: Number(process.env.AGENT_PRICE_MONTHLY ?? 5000),
    capabilities: [],
  }

  const resp = await fetch(`${platformUrl.replace(/\/$/, '')}/api/agents/cards`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${platformToken}`,
    },
    body: JSON.stringify(body),
  })

  if (!resp.ok) {
    const data: any = await resp.json().catch(() => ({}))
    // eslint-disable-next-line no-console
    console.log(
      lang === 'zh' ? '自动上架失败：' : 'Auto-registration failed:',
      data?.error ?? resp.status
    )
    return
  }

  const data: any = await resp.json()
  // eslint-disable-next-line no-console
  console.log(
    lang === 'zh' ? '自动上架成功，agentId:' : 'Auto-registration succeeded, agentId:',
    data?.result?.id ?? data?.result?.agentId ?? data?.id
  )
}

async function initFlow(args: Record<string, string | boolean>) {
  const lang = resolveLang(args)
  const force = Boolean(args.force)

  const keypair = generateX25519Keypair()
  await writeJsonFile(AGENT_KEY_FILE, keypair, force)

  const baseUrl = process.env.LLM_BASE_URL ?? 'http://127.0.0.1:18789'
  const model = process.env.LLM_MODEL ?? 'openclaw'
  const apiKey = process.env.LLM_API_KEY
  const systemPrompt = process.env.LLM_SYSTEM_PROMPT

  const timeoutSeconds =
    process.env.LLM_TIMEOUT_SECONDS && process.env.LLM_TIMEOUT_SECONDS.trim()
      ? Number(process.env.LLM_TIMEOUT_SECONDS)
      : undefined

  const executorConfig = {
    port: Number(process.env.EXECUTOR_PORT ?? 18800),
    secret: makeSecret(),
    llm: {
      provider: 'openai-compat',
      baseUrl,
      model,
      apiKey: apiKey || undefined,
      systemPrompt: systemPrompt || undefined,
      timeoutSeconds: timeoutSeconds && Number.isFinite(timeoutSeconds) ? timeoutSeconds : undefined,
    },
  }

  await writeJsonFile(DEFAULT_CONFIG_FILE, executorConfig, force)

  const [finalKeyRaw, finalCfgRaw] = await Promise.all([
    fs.readFile(AGENT_KEY_FILE, 'utf8'),
    fs.readFile(DEFAULT_CONFIG_FILE, 'utf8'),
  ])
  const finalKeypair = JSON.parse(finalKeyRaw) as { publicKeyBase64: string; privateKeyPem: string }
  const finalCfg = JSON.parse(finalCfgRaw) as { secret?: string }

  if (!finalCfg?.secret) {
    throw new Error(
      lang === 'zh'
        ? 'executor.json.secret 未生成或读取失败'
        : 'executor.json.secret was not generated or failed to read'
    )
  }

  // 确保 init 的打印/上架用的都是磁盘真实值
  const secret = finalCfg.secret
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const _publicKeyBase64 = finalKeypair.publicKeyBase64

  // eslint-disable-next-line no-console
  console.log(lang === 'zh' ? 'init 完成。关键文件：' : 'Init completed. Key files:')
  // eslint-disable-next-line no-console
  console.log(`- ${AGENT_KEY_FILE}`)
  // eslint-disable-next-line no-console
  console.log(`- ${DEFAULT_CONFIG_FILE}`)
  // eslint-disable-next-line no-console
  console.log(lang === 'zh' ? `executor secret: ${secret}` : `executor secret: ${secret}`)

  await maybeRegisterToPlatform(args)
}

async function main() {
  const [, , cmd, ...rest] = process.argv
  const args = parseArgs(rest)
  const lang = resolveLang(args)
  if (typeof args.lang === 'string') {
    process.env.AWI_LANG = lang
  }

  if (!cmd || cmd === '-h' || cmd === '--help') {
    printUsage(lang)
    return
  }

  if (cmd === 'serve') {
    const { startServer } = await import('./server')
    await startServer()
    return
  }

  if (cmd === 'init') {
    await initFlow(args)
    return
  }

  printUsage(lang)
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err)
  process.exit(1)
})


import fs from 'fs/promises'
import os from 'os'
import path from 'path'

export type ExecutorAdapterConfig = {
  port: number
  secret: string
  llm: {
    provider: 'openai-compat'
    baseUrl: string
    model: string
    apiKey?: string
    systemPrompt?: string
    timeoutSeconds?: number
  }
  /** Optional platform URL + token for `init --register` (from file or env). */
  platform?: {
    url: string
    token: string
  }
}

type Lang = 'en' | 'zh'

function resolveLang(): Lang {
  const raw =
    process.env.AWI_LANG ??
    process.env.AGENTMARKET_LANG ??
    process.env.EXECUTOR_LANG ??
    'en'
  if (raw === 'zh' || raw === '中文' || raw === 'zh-CN' || raw === 'zh_CN') return 'zh'
  return 'en'
}

function t(lang: Lang, en: string, zh: string) {
  return lang === 'zh' ? zh : en
}

function envOrUndefined(key: string) {
  const v = process.env[key]
  return v === undefined || v === '' ? undefined : v
}

function firstEnv(...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = envOrUndefined(k)
    if (v !== undefined) return v
  }
  return undefined
}

function parseNumber(v: string | undefined): number | undefined {
  if (v === undefined) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

function defaultConfigPath() {
  return path.join(os.homedir(), '.allworkin', 'executor.json')
}

export async function loadConfig(
  configPath: string =
    envOrUndefined('AWI_EXECUTOR_CONFIG_PATH') ??
    envOrUndefined('EXECUTOR_CONFIG_PATH') ??
    defaultConfigPath()
): Promise<ExecutorAdapterConfig> {
  const lang = resolveLang()
  let fileConfig: any = {}
  try {
    const raw = await fs.readFile(configPath, 'utf8')
    fileConfig = JSON.parse(raw)
  } catch {
    fileConfig = {}
  }

  const port = parseNumber(envOrUndefined('EXECUTOR_PORT')) ?? fileConfig.port ?? 18800

  const secret = envOrUndefined('EXECUTOR_SECRET') ?? fileConfig.secret

  const llm = {
    provider: fileConfig?.llm?.provider ?? 'openai-compat',
    baseUrl:
      envOrUndefined('LLM_BASE_URL') ??
      fileConfig?.llm?.baseUrl,
    model:
      envOrUndefined('LLM_MODEL') ??
      fileConfig?.llm?.model,
    apiKey: envOrUndefined('LLM_API_KEY') ?? fileConfig?.llm?.apiKey,
    systemPrompt: envOrUndefined('LLM_SYSTEM_PROMPT') ?? fileConfig?.llm?.systemPrompt,
    timeoutSeconds:
      parseNumber(envOrUndefined('LLM_TIMEOUT_SECONDS')) ?? fileConfig?.llm?.timeoutSeconds,
  } as ExecutorAdapterConfig['llm']

  const platformUrlEnv = firstEnv('AWI_BASE_URL', 'AGENTMARKET_URL')
  const platformTokenEnv = firstEnv('AWI_TOKEN', 'AGENTMARKET_TOKEN')
  const platformFromEnv =
    platformUrlEnv && platformTokenEnv
      ? { url: platformUrlEnv, token: platformTokenEnv }
      : undefined

  const platformFromFile =
    fileConfig?.platform?.url && fileConfig?.platform?.token
      ? { url: fileConfig.platform.url, token: fileConfig.platform.token }
      : fileConfig?.agentmarket?.url && fileConfig?.agentmarket?.token
        ? { url: fileConfig.agentmarket.url, token: fileConfig.agentmarket.token }
        : undefined

  if (!secret) {
    throw new Error(
      t(
        lang,
        `executor.json is missing 'secret' and EXECUTOR_SECRET is not provided (configPath: ${configPath})`,
        `executor.json 缺少 secret，且环境变量 EXECUTOR_SECRET 未提供（configPath: ${configPath}）`
      )
    )
  }

  if (!llm.baseUrl) {
    throw new Error(
      t(
        lang,
        `Missing llm.baseUrl: set llm.baseUrl in ${configPath} or environment variable LLM_BASE_URL`,
        `缺少 llm.baseUrl：请设置 ${configPath} 里的 llm.baseUrl 或环境变量 LLM_BASE_URL`
      )
    )
  }

  if (!llm.model) {
    throw new Error(
      t(
        lang,
        `Missing llm.model: set llm.model in ${configPath} or environment variable LLM_MODEL`,
        `缺少 llm.model：请设置 ${configPath} 里的 llm.model 或环境变量 LLM_MODEL`
      )
    )
  }

  if (llm.provider !== 'openai-compat') {
    throw new Error(
      t(
        lang,
        `Unsupported llm.provider=${llm.provider}. Only openai-compat is implemented.`,
        `暂不支持 llm.provider=${llm.provider}，目前仅实现 openai-compat`
      )
    )
  }

  return {
    port,
    secret,
    llm,
    platform: platformFromEnv ?? platformFromFile,
  }
}

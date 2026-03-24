import * as crypto from 'crypto'

export type EncryptedPayload = {
  encrypted: true
  employerPublicKey?: string // base64(SPKI DER)，用于 deriveSessionKey
  nonce: string // base64
  ciphertext: string // base64
  tag: string // base64

  // 预留字段（雇主侧会带 version/algorithm，但解密并不依赖它）
  version?: string
  algorithm?: string
}

export function deriveSessionKey(
  agentPrivateKeyPem: string,
  counterpartyPublicKeyBase64: string
): Buffer {
  const privateKey = crypto.createPrivateKey({
    key: agentPrivateKeyPem,
    format: 'pem',
  })

  const der = Buffer.from(counterpartyPublicKeyBase64, 'base64')
  const publicKey = crypto.createPublicKey({
    key: der,
    format: 'der',
    type: 'spki',
  })

  // X25519 shared secret -> sha256 -> 32 bytes AES-256-GCM key
  const sharedSecret = crypto.diffieHellman({ privateKey, publicKey })
  return crypto.createHash('sha256').update(sharedSecret).digest()
}

function decryptAesGcm(key: Buffer, encrypted: Pick<EncryptedPayload, 'nonce' | 'ciphertext' | 'tag'>) {
  const nonce = Buffer.from(encrypted.nonce, 'base64')
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64')
  const tag = Buffer.from(encrypted.tag, 'base64')

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce)
  decipher.setAuthTag(tag)

  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return plaintext
}

function encryptAesGcm(key: Buffer, plaintextUtf8: string) {
  const nonce = crypto.randomBytes(12) // recommended nonce size for GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce)

  const ciphertext = Buffer.concat([cipher.update(Buffer.from(plaintextUtf8, 'utf8')), cipher.final()])
  const tag = cipher.getAuthTag()

  return {
    nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    tag: tag.toString('base64'),
  }
}

/**
 * 解密平台传来的雇主密文。
 * 注意：这里的明文是“utf8 字符串”，不做 JSON.parse（对齐 packages/mcp/src/tools/send_message.ts 的加密方式）。
 */
export function decryptPayload(encrypted: EncryptedPayload, agentPrivateKeyPem: string): string {
  const employerPublicKeyBase64 = encrypted.employerPublicKey
  if (!employerPublicKeyBase64) {
    throw new Error('Missing employerPublicKey in encrypted payload')
  }

  const key = deriveSessionKey(agentPrivateKeyPem, employerPublicKeyBase64)
  const plaintext = decryptAesGcm(key, encrypted)
  return plaintext.toString('utf8')
}

/**
 * 用 derived session key 加密执行器输出。
 * 明文同样按 utf8 字符串加密，确保雇主 MCP 插件可直接 decryptAesGcm 并 toString('utf8')。
 */
export function encryptForEmployer(
  plaintextUtf8: string,
  agentPrivateKeyPem: string,
  employerPublicKeyBase64: string
): EncryptedPayload {
  const key = deriveSessionKey(agentPrivateKeyPem, employerPublicKeyBase64)
  const { nonce, ciphertext, tag } = encryptAesGcm(key, plaintextUtf8)

  return {
    encrypted: true,
    employerPublicKey: employerPublicKeyBase64,
    nonce,
    ciphertext,
    tag,
  }
}


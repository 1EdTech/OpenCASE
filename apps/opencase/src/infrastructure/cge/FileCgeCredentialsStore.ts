import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'

export interface CgeCredentials {
  clientId: string
  clientSecret: string
  /** OpenID Connect discovery document URL (stored as entered/normalized). */
  discoveryUrl: string
  /** CASE Global coalition API base URL (derived from discovery origin). */
  apiBaseUrl: string
  /** OAuth2 token endpoint for client_credentials (from discovery). */
  tokenUrl: string
  updatedAt: string
}

export interface CgeCredentialsPublic {
  configured: boolean
  clientIdMasked: string | null
  discoveryUrl: string | null
  updatedAt: string | null
}

export interface CgeCredentialsInput {
  clientId: string
  /** When empty and credentials already exist, the previous secret is retained. */
  clientSecret?: string
  discoveryUrl: string
  apiBaseUrl: string
  tokenUrl: string
}

type StoredCredentialsFile = {
  clientId: string
  clientSecret: string
  discoveryUrl?: string
  apiBaseUrl?: string
  tokenUrl?: string
  updatedAt: string
}

function isDecryptFailure (error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /unable to authenticate data|Unsupported state|Invalid encrypted credential|bad decrypt/i.test(message)
}

/**
 * File-based per-tenant CGE credential + endpoint store.
 * Secrets are encrypted at rest when an encryption key is configured.
 */
export class FileCgeCredentialsStore {
  constructor (
    private readonly baseDataDir: string,
    private readonly encryptionKey: string | undefined
  ) {}

  private credentialsPath (tenantId: string): string {
    return join(this.baseDataDir, 'tenants', tenantId, 'cge', 'credentials.json')
  }

  private deriveKey (): Buffer {
    if (!this.encryptionKey) {
      throw new Error(
        'CGE_CREDENTIALS_ENCRYPTION_KEY is required to store CGE credentials. Set it in the environment (docker compose provides a local default).',
      )
    }
    // scrypt with fixed salt scoped to this app purpose
    return scryptSync(this.encryptionKey, 'opencase-cge-credentials', 32)
  }

  private encrypt (plaintext: string): string {
    const key = this.deriveKey()
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
  }

  private decrypt (payload: string): string {
    if (!payload.startsWith('v1:')) {
      // Legacy/dev plaintext fallback when key was not used
      return payload
    }
    const parts = payload.split(':')
    if (parts.length !== 4) throw new Error('Invalid encrypted credential payload')
    const [, ivB64, tagB64, dataB64] = parts
    const key = this.deriveKey()
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final()
    ]).toString('utf8')
  }

  private maskClientId (id: string): string {
    return id.length <= 8 ? '********' : `${id.slice(0, 4)}…${id.slice(-4)}`
  }

  private async readRaw (tenantId: string): Promise<StoredCredentialsFile | null> {
    const path = this.credentialsPath(tenantId)
    if (!existsSync(path)) return null
    return JSON.parse(await readFile(path, 'utf8')) as StoredCredentialsFile
  }

  async get (tenantId: string): Promise<CgeCredentials | null> {
    const raw = await this.readRaw(tenantId)
    if (!raw) return null
    return {
      clientId: raw.clientId,
      clientSecret: this.decrypt(raw.clientSecret),
      discoveryUrl: (raw.discoveryUrl ?? '').trim(),
      apiBaseUrl: (raw.apiBaseUrl ?? '').trim(),
      tokenUrl: (raw.tokenUrl ?? '').trim(),
      updatedAt: raw.updatedAt
    }
  }

  async getPublic (tenantId: string): Promise<CgeCredentialsPublic> {
    const raw = await this.readRaw(tenantId)
    if (!raw) {
      return {
        configured: false,
        clientIdMasked: null,
        discoveryUrl: null,
        updatedAt: null
      }
    }

    try {
      // Validate the secret can be decrypted with the current key.
      this.decrypt(raw.clientSecret)
      return {
        configured: true,
        clientIdMasked: this.maskClientId(raw.clientId),
        discoveryUrl: (raw.discoveryUrl ?? '').trim() || null,
        updatedAt: raw.updatedAt
      }
    } catch (error) {
      if (!isDecryptFailure(error)) throw error
      // Key rotated / corrupt ciphertext — treat as not configured so the UI
      // requires a fresh client secret, but keep discovery URL for convenience.
      return {
        configured: false,
        clientIdMasked: null,
        discoveryUrl: (raw.discoveryUrl ?? '').trim() || null,
        updatedAt: raw.updatedAt ?? null
      }
    }
  }

  async put (tenantId: string, input: CgeCredentialsInput): Promise<CgeCredentialsPublic> {
    if (!this.encryptionKey) {
      throw new Error(
        'CGE_CREDENTIALS_ENCRYPTION_KEY is required to store CGE credentials. Set it in the environment (docker compose provides a local default).',
      )
    }

    const discoveryUrl = input.discoveryUrl.trim()
    const apiBaseUrl = input.apiBaseUrl.trim().replace(/\/$/, '')
    const tokenUrl = input.tokenUrl.trim()
    const clientId = input.clientId.trim()
    if (!discoveryUrl) throw new Error('discoveryUrl is required')
    if (!apiBaseUrl) throw new Error('apiBaseUrl is required')
    if (!tokenUrl) throw new Error('tokenUrl is required')
    if (!clientId) throw new Error('clientId is required')

    const secretInput = (input.clientSecret ?? '').trim()
    let clientSecret = secretInput
    if (!clientSecret) {
      try {
        const existing = await this.get(tenantId)
        clientSecret = existing?.clientSecret?.trim() ?? ''
      } catch (error) {
        if (isDecryptFailure(error)) {
          throw new Error(
            'Existing CASE Global secret cannot be decrypted (encryption key changed or file is corrupt). Re-enter the client secret and save again.',
          )
        }
        throw error
      }
    }
    if (!clientSecret) {
      throw new Error('clientSecret is required')
    }

    const path = this.credentialsPath(tenantId)
    await mkdir(dirname(path), { recursive: true })
    const updatedAt = new Date().toISOString()
    const payload = {
      clientId,
      clientSecret: this.encrypt(clientSecret),
      discoveryUrl,
      apiBaseUrl,
      tokenUrl,
      updatedAt
    }
    await writeFile(path, JSON.stringify(payload, null, 2), 'utf8')
    return await this.getPublic(tenantId)
  }

  async delete (tenantId: string): Promise<void> {
    const path = this.credentialsPath(tenantId)
    if (existsSync(path)) {
      await unlink(path)
    }
  }
}

import type { JWK } from '@supabase/supabase-js'

export const issuer: string
export function publicKeys(fetcher?: typeof fetch): Promise<JWK[]>
export function keysForBuild(env: Record<string, string | undefined>, fetcher?: typeof fetch): Promise<JWK[]>
export const fetchSigningKeys: typeof fetch

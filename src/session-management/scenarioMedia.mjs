import { DEFAULT_SUPABASE_URL } from '../session/defaultSupabase.ts'

// Only the deployment's private bucket is a valid upstream. No arbitrary
// links, redirects, public objects, signed URLs from another project or paths
// taken directly from a scenario document may enter this transport.
export function signedCaseMedia(value) {
  if (typeof value !== 'string' || value.length > 2048) return false
  try {
    const url = new URL(value)
    return url.origin === DEFAULT_SUPABASE_URL && !url.username && !url.password && !url.hash &&
      /^\/storage\/v1\/object\/sign\/case-media\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(url.pathname) &&
      /^\?token=[A-Za-z0-9._-]+$/.test(url.search)
  } catch { return false }
}

export const caseMediaLimit = 25 * 1024 * 1024
export const caseMediaTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']

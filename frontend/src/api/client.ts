export const API = import.meta.env.VITE_API_BASE ?? ''

/** Kestrel answers an oversized upload with an empty 413, so the client supplies the same wording the API uses. */
const TOO_LARGE_MESSAGE = 'The uploaded files are too large. Each file must be 10 MB or less and the total upload must stay under 30 MB.'

type ApiProblem = { title?: string; detail?: string; message?: string; errors?: Record<string, string[] | string> }

/** Error thrown for non-2xx responses. `fieldErrors` carries ValidationProblem details when present. */
export class ApiRequestError extends Error {
  status: number
  fieldErrors: Record<string, string[]>

  constructor(message: string, status: number, fieldErrors: Record<string, string[]> = {}) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  headers.set('Accept', 'application/json')
  if (!(init?.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`${API}${path}`, { ...init, headers })
  if (!response.ok) {
    const problem = (await response.json().catch(() => ({}))) as ApiProblem
    const fieldErrors: Record<string, string[]> = {}
    for (const [key, value] of Object.entries(problem.errors ?? {})) {
      fieldErrors[key] = Array.isArray(value) ? value : [String(value)]
    }
    const flat = Object.values(fieldErrors).flat().join(' ')
    const tooLarge = response.status === 413 ? TOO_LARGE_MESSAGE : ''
    throw new ApiRequestError(
      problem.detail || problem.message || flat || tooLarge || problem.title || `Request failed (${response.status}).`,
      response.status,
      fieldErrors,
    )
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export function errorMessage(caught: unknown, fallback: string) {
  return caught instanceof Error && caught.message ? caught.message : fallback
}

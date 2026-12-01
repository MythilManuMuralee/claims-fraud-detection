import { describe, expect, it, vi } from 'vitest'
import { mockApi } from '../test/fixtures'
import { ApiRequestError, errorMessage, request } from './client'

describe('request', () => {
  it('sends JSON headers and parses the body', async () => {
    const { calls } = mockApi({ 'GET /api/thing': { ok: true } })
    await expect(request('/api/thing')).resolves.toEqual({ ok: true })
    expect(calls[0].headers.get('Accept')).toBe('application/json')
    expect(calls[0].headers.get('Content-Type')).toBe('application/json')
  })

  it('does not force a content type on FormData', async () => {
    const { calls } = mockApi({ 'POST /api/upload': { ok: true } })
    await request('/api/upload', { method: 'POST', body: new FormData() })
    expect(calls[0].headers.has('Content-Type')).toBe(false)
  })

  it('returns undefined for 204', async () => {
    mockApi({ 'POST /api/none': () => ({ status: 204 }) })
    await expect(request('/api/none', { method: 'POST' })).resolves.toBeUndefined()
  })

  it('throws ApiRequestError with field errors', async () => {
    mockApi({ 'POST /api/bad': () => ({ status: 400, body: { title: 'Validation', errors: { Phone: ['bad phone'], Email: 'bad email' } } }) })
    const caught = await request('/api/bad', { method: 'POST' }).catch((error: unknown) => error)
    expect(caught).toBeInstanceOf(ApiRequestError)
    const error = caught as ApiRequestError
    expect(error.status).toBe(400)
    expect(error.fieldErrors).toEqual({ Phone: ['bad phone'], Email: ['bad email'] })
    expect(error.message).toBe('bad phone bad email')
  })

  it('prefers detail, then message, then a status fallback', async () => {
    mockApi({
      'GET /api/a': () => ({ status: 409, body: { detail: 'Detail text', message: 'm' } }),
      'GET /api/b': () => ({ status: 404, body: { message: 'Not here' } }),
    })
    await expect(request('/api/a')).rejects.toThrow('Detail text')
    await expect(request('/api/b')).rejects.toThrow('Not here')
    await expect(request('/api/missing-route-xyz')).rejects.toThrow('No route')
  })

  it('explains an empty 413 from the server', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 413 })))
    await expect(request('/api/x')).rejects.toThrow('The uploaded files are too large. Each file must be 10 MB or less and the total upload must stay under 30 MB.')
  })

  it('falls back when the error body is not JSON', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('boom', { status: 500 })))
    await expect(request('/api/x')).rejects.toThrow('Request failed (500).')
  })
})

describe('errorMessage', () => {
  it('uses the error message or the fallback', () => {
    expect(errorMessage(new Error('x'), 'fb')).toBe('x')
    expect(errorMessage('weird', 'fb')).toBe('fb')
    expect(errorMessage(new Error(''), 'fb')).toBe('fb')
  })
})

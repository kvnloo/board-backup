import { describe, expect, it } from 'vitest'
import { board } from '../src/server/index.ts'
import { vercel } from '../src/backend-vercel/index.default.ts'
import { as, fakeMessageboard } from './messageboard.ts'

const API = 'http://localhost'
const SLACK_USER = { id: 'slack:user:U1', handle: 'rui', name: 'Rui', avatar: null, isBot: false }

describe("vercel()'s syncImport userToken header", () => {
  it('forwards userToken as x-board-user-token without putting it in the body, and omits it when absent', async () => {
    const api = fakeMessageboard()
    const baseFetch = as(api, 'project:prj_www:production')
    const captured: { url: string; headers: Headers; body: Record<string, unknown> }[] = []

    const wrappedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/sync/imports') && init?.method === 'POST') {
        captured.push({
          url,
          headers: new Headers(init.headers),
          body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>,
        })
      }
      return baseFetch(input, init)
    }

    const b = board({
      backend: vercel({ team: 'team_test', api: API, fetch: wrappedFetch, files: api.files }),
    })

    // Seed board + sync registration via fakeMessageboard
    await b.register({ watch: {}, sync: [{ key: 'slack', platform: 'slack' }] })

    await b.syncImport({
      op: 'post',
      author: SLACK_USER,
      from: 'slack',
      channel: 'general',
      text: 'Approved with Connect token',
      userToken: 'tok_connect_user',
      origin: { channel: 'slack:C1', thread: 'slack:C1:1.1', subthread: null, message: '1.1', context: null },
    })

    await b.syncImport({
      op: 'post',
      author: SLACK_USER,
      from: 'slack',
      channel: 'general',
      text: 'Fallback without token',
      origin: { channel: 'slack:C1', thread: 'slack:C1:1.2', subthread: null, message: '1.2', context: null },
    })

    expect(captured).toHaveLength(2)
    expect(captured[0]!.headers.get('x-board-user-token')).toBe('Bearer tok_connect_user')
    expect(captured[0]!.body).not.toHaveProperty('userToken')
    expect(captured[1]!.headers.get('x-board-user-token')).toBeNull()
  })
})

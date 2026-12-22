import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const REPLY = 'See a/b.md:20 and `a/b.md` and [x](docs) and docs/none.md'

const mountReply = async (
  $: Parameters<TestBody>[0],
  on: Parameters<TestBody>[1],
  zellij: string | undefined,
) => {
  on('session.cwd', () => ({ value: '/repo' }))
  on('env.get', (_, e) => ({ value: e.name === 'ZELLIJ' ? zellij : e.name === 'HOME' ? '/home/me' : undefined }))
  on('fs.exists', (_, e) => ({ value: ['/repo/a/b.md', '/repo/docs'].includes(String((e as { path: string }).path)) }))
  return $.ui.mount({
    plugin: 'zellij-open',
    surface: 'terminal',
    component: 'AssistantMessage',
    props: { text: REPLY, isFirstOfReply: true },
  })
}

test('inside zellij, paths that exist become links the mod answers', async ($, on) => {
  const ui = await mountReply($, on, '0')
  const node = await ui.find({ type: 'Markdown' })
  expect(node?.props).toMatchObject({
    text:
      'See [a/b.md:20](https://zellij-open.invalid/repo/a/b.md:20) and [`a/b.md`](https://zellij-open.invalid/repo/a/b.md) and [x](https://zellij-open.invalid/repo/docs) and docs/none.md',
  })
  await ui.unmount()
})

test('outside zellij, the reply is left to Claude Code', async ($, on) => {
  const ui = await mountReply($, on, undefined)
  const node = await ui.find({ type: 'Markdown' })
  expect(JSON.stringify(node ?? null)).not.toContain('zellij-open.invalid')
  await ui.unmount()
})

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

const pressLinkWith = async (
  $: Parameters<TestBody>[0],
  on: Parameters<TestBody>[1],
  installed: readonly string[],
): Promise<{ commands: string[][]; toasts: string[] }> => {
  const commands: string[][] = []
  const toasts: string[] = []
  on('session.cwd', () => ({ value: '/repo' }))
  on('env.get', (_, e) => ({ value: e.name === 'ZELLIJ' ? '0' : undefined }))
  on('fs.exists', () => ({ value: true }))
  on('process.run', (_, e) => {
    const isLookup = e.argv[0] === 'sh'
    if (!isLookup) {
      commands.push([...e.argv])
    }
    const exitCode = isLookup && !installed.includes(String(e.argv[4])) ? 1 : 0
    return { value: { exitCode, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string }).text ?? JSON.stringify(e)))
    return { value: undefined }
  })
  const ui = await $.ui.mount({
    plugin: 'zellij-open',
    surface: 'terminal',
    component: 'AssistantMessage',
    props: { text: 'Read notes.md and run.py:42', isFirstOfReply: true },
  })
  const key = (await ui.find({ type: 'Markdown' }))?.key ?? ''
  for (let click = 0; click < 2; click += 1) {
    await ui.press({ key, link: { href: 'https://zellij-open.invalid/repo/notes.md' } })
    await ui.press({ key, link: { href: 'https://zellij-open.invalid/repo/run.py:42' } })
  }
  await ui.unmount()
  return { commands, toasts }
}

test('with leaf and bat installed, markdown and Python open in them', async ($, on) => {
  const { commands, toasts } = await pressLinkWith($, on, ['leaf', 'bat'])
  expect(commands[0]).toContain('leaf')
  expect(commands[1]).toContain('bat')
  expect(commands[1]).toContain('--highlight-line')
  expect(toasts).toEqual([])
})

test('without leaf and bat, files open in the editor with one notice each', async ($, on) => {
  const { commands, toasts } = await pressLinkWith($, on, [])
  expect(commands).toHaveLength(4)
  expect(commands[0]).toEqual(['zellij', 'edit', '--direction', 'right', '/repo/notes.md'])
  expect(commands[1]).toEqual(['zellij', 'edit', '--direction', 'right', '--line-number', '42', '/repo/run.py'])
  expect(toasts).toHaveLength(2)
})

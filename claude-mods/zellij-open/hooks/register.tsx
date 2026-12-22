import type { Register } from 'claude-code'

type FileTarget = { path: string; line: number | null }

type LinkedText = { text: string; fileHrefs: string[] }

const SCHEME = /^[a-z][a-z0-9+.-]*:/i
const FENCE = /^(```|~~~)/
const MAX_CANDIDATES = 200
const MAX_PRESSABLE = 256
const MAX_CACHED_REPLIES = 100
const LINK_ORIGIN = 'https://zellij-open.invalid'

// One pass over a non-fenced segment: existing links, inline code and URLs are
// matched first so that a bare path inside them is never linked a second time.
const TOKEN =
  /\[([^\]\n]*)\]\(([^)\s]+)\)|`([^`\n]+)`|https?:\/\/[^\s)>\]]+|((?:~|\.{1,2})?\/?[\w.@+-]+(?:\/[\w.@+-]+)*\/?)(:\d+(?::\d+)?)?/g

const parseFileTarget = (href: string): FileTarget | null => {
  if (!href.startsWith(`${LINK_ORIGIN}/`)) {
    return null
  }
  const rest = decodeURIComponent(href.slice(LINK_ORIGIN.length))
  const suffix = /:(\d+)(?::\d+)?$/.exec(rest)
  if (suffix) {
    return { path: rest.slice(0, suffix.index), line: Number(suffix[1]) }
  }
  return { path: rest, line: null }
}

const looksLikePath = (candidate: string): boolean =>
  !/\s/.test(candidate) && (candidate.includes('/') || /\.[A-Za-z][\w]{0,7}$/.test(candidate))

const splitLineSuffix = (raw: string): { path: string; suffix: string } => {
  const match = /(:\d+(?::\d+)?)$/.exec(raw)
  return match ? { path: raw.slice(0, match.index), suffix: match[1] ?? '' } : { path: raw, suffix: '' }
}

const toAbsolute = (path: string, cwd: string, home: string): string => {
  if (path.startsWith('/')) {
    return path
  }
  if (path === '~' || path.startsWith('~/')) {
    return home + path.slice(1)
  }
  return `${cwd.replace(/\/$/, '')}/${path.replace(/^\.\//, '')}`
}

const fileHref = (absolutePath: string, suffix: string): string => `${LINK_ORIGIN}${encodeURI(absolutePath)}${suffix}`

const escapeLabel = (label: string): string => label.replace(/[\\_*[\]]/g, '\\$&')

const trimTrailingPunctuation = (raw: string): { core: string; tail: string } => {
  const match = /[.,;:!?]+$/.exec(raw)
  return match ? { core: raw.slice(0, match.index), tail: match[0] } : { core: raw, tail: '' }
}

type Viewer = 'leaf' | 'bat'

const viewerFor = (path: string): Viewer | null => {
  if (/\.(md|markdown)$/i.test(path)) {
    return 'leaf'
  }
  if (/\.py$/i.test(path)) {
    return 'bat'
  }
  return null
}

const viewerArgv = (viewer: Viewer, target: FileTarget): string[] => {
  if (viewer === 'leaf') {
    return ['leaf', target.path]
  }
  const view = ['bat', '--paging=always', '--wrap=never', '--style=numbers,changes']
  if (target.line === null) {
    view.push('--pager', 'less -R')
  } else {
    view.push('--highlight-line', String(target.line), '--pager', `less -R +${Math.max(1, target.line - 5)}`)
  }
  return [...view, target.path]
}

const zellijCommand = (target: FileTarget, viewer: Viewer | null): string[] => {
  if (viewer !== null) {
    const name = target.path.split('/').pop() ?? target.path
    return ['zellij', 'run', '--direction', 'right', '--close-on-exit', '--name', name, '--', ...viewerArgv(viewer, target)]
  }
  const argv = ['zellij', 'edit', '--direction', 'right']
  if (target.line !== null) {
    argv.push('--line-number', String(target.line))
  }
  argv.push(target.path)
  return argv
}

export const register: Register = on => {
  const linkedByText = new Map<string, LinkedText>()
  const isViewerInstalled = new Map<Viewer, boolean>()

  const linkPaths = async (
    text: string,
    cwd: string,
    home: string,
    exists: (path: string) => Promise<boolean>,
  ): Promise<LinkedText> => {
    const cached = linkedByText.get(text)
    if (cached) {
      linkedByText.delete(text)
      linkedByText.set(text, cached)
      return cached
    }

    const lines = text.split('\n')
    const isInFence: boolean[] = []
    let isFenceOpen = false
    for (const line of lines) {
      const isFenceLine = FENCE.test(line.trimStart())
      isInFence.push(isFenceOpen || isFenceLine)
      if (isFenceLine) {
        isFenceOpen = !isFenceOpen
      }
    }

    const candidatePaths = new Set<string>()
    lines.forEach((line, index) => {
      if (isInFence[index]) {
        return
      }
      for (const match of line.matchAll(TOKEN)) {
        const [, , linkTarget, inlineCode, barePath] = match
        if (linkTarget !== undefined && !SCHEME.test(linkTarget)) {
          candidatePaths.add(splitLineSuffix(linkTarget).path)
        } else if (inlineCode !== undefined && looksLikePath(inlineCode)) {
          candidatePaths.add(splitLineSuffix(inlineCode).path)
        } else if (barePath !== undefined) {
          const { core } = trimTrailingPunctuation(barePath)
          if (looksLikePath(core)) {
            candidatePaths.add(core)
          }
        }
      }
    })

    const existingPaths = new Map<string, string>()
    await Promise.all(
      [...candidatePaths].slice(0, MAX_CANDIDATES).map(async path => {
        const absolutePath = toAbsolute(path, cwd, home)
        if (await exists(absolutePath).catch(() => false)) {
          existingPaths.set(path, absolutePath)
        }
      }),
    )

    const fileHrefs: string[] = []
    const linkedLines = lines.map((line, index) => {
      if (isInFence[index] || existingPaths.size === 0) {
        return line
      }
      return line.replace(TOKEN, (whole, label, linkTarget, inlineCode, barePath, lineSuffix) => {
        if (linkTarget !== undefined) {
          const { path, suffix } = splitLineSuffix(linkTarget)
          const absolutePath = existingPaths.get(path)
          if (SCHEME.test(linkTarget) || absolutePath === undefined) {
            return whole
          }
          const href = fileHref(absolutePath, suffix)
          fileHrefs.push(href)
          return `[${label}](${href})`
        }
        if (inlineCode !== undefined) {
          const { path, suffix } = splitLineSuffix(inlineCode)
          const absolutePath = existingPaths.get(path)
          if (absolutePath === undefined) {
            return whole
          }
          const href = fileHref(absolutePath, suffix)
          fileHrefs.push(href)
          return `[${whole}](${href})`
        }
        if (barePath !== undefined) {
          const { core, tail } = trimTrailingPunctuation(barePath)
          const absolutePath = existingPaths.get(core)
          if (absolutePath === undefined) {
            return whole
          }
          const suffix = tail === '' ? (lineSuffix ?? '') : ''
          const href = fileHref(absolutePath, suffix)
          fileHrefs.push(href)
          return `[${escapeLabel(core + suffix)}](${href})${tail}${tail === '' ? '' : (lineSuffix ?? '')}`
        }
        return whole
      })
    })

    const linked = { text: linkedLines.join('\n'), fileHrefs: [...new Set(fileHrefs)].slice(0, MAX_PRESSABLE) }
    linkedByText.set(text, linked)
    if (linkedByText.size > MAX_CACHED_REPLIES) {
      const oldestText = linkedByText.keys().next().value
      if (oldestText !== undefined) {
        linkedByText.delete(oldestText)
      }
    }
    return linked
  }

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isSummary || (await $.env.get('ZELLIJ')) === undefined) {
      return next(e)
    }
    const cwd = await $.session.cwd()
    const home = (await $.env.get('HOME')) ?? cwd
    const linked = await linkPaths(e.props.text, cwd, home, path => $.fs.exists(path))
    if (linked.fileHrefs.length === 0) {
      return next(e)
    }

    const { Markdown } = $.ui.resolve(e)
    const openInZellij = async (link: { href: string }): Promise<void> => {
      const target = parseFileTarget(link.href)
      if (target === null) {
        return
      }
      let viewer = viewerFor(target.path)
      if (viewer !== null) {
        let isInstalled = isViewerInstalled.get(viewer)
        if (isInstalled === undefined) {
          const found = await $.process.run(['sh', '-c', 'command -v "$1"', 'sh', viewer])
          isInstalled = found.exitCode === 0
          isViewerInstalled.set(viewer, isInstalled)
          if (!isInstalled) {
            $.ui.toast(`zellij-open: ${viewer} not found, opening with $EDITOR`)
          }
        }
        if (!isInstalled) {
          viewer = null
        }
      }
      const ran = await $.process.run(zellijCommand(target, viewer))
      if (ran.exitCode !== 0) {
        $.ui.toast(`zellij-open failed (${ran.exitCode}): ${ran.stderr.slice(0, 120)}`)
      }
    }

    return (
      <Markdown
        key={`msg:${e.requestId}`}
        text={linked.text}
        onLinkPress={openInZellij}
        pressableLinks={linked.fileHrefs}
      />
    )
  })
}

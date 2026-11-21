import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Theme } from '../types'
import { THEMES, parseUserTheme, tile } from './themes'
import { lookOf, sceneOk } from './native'

// Claude Desktop 6.28899 and later load no extension from the React DevTools slot (REACT_PROFILE is gone), so the
// mod paints through Claude Code's own theme API ($.theme.set, see native.ts). The slot is still known here so that
// "Remove extension" can take out what an earlier version installed: %APPDATA%\Claude or
// %LOCALAPPDATA%\Claude-Data\<id> on Windows, ~/Library/Application Support/Claude on macOS.
const SLOT = ['extensions', 'fmkadmapgofadopljbjfkapdkoienihi']
const MAC_SUPPORT = ['Library', 'Application Support']
// macOS: the LaunchAgent an earlier version left to set REACT_PROFILE=1 at each login
const AGENT = 'com.github.0toshigami.themes-for-claude'
const UNSET = {
  windows: 'Delete the user environment variable REACT_PROFILE by hand',
  macos: 'Run launchctl unsetenv REACT_PROFILE in Terminal',
} as const
const current = atom({ plugin: 'themes-for-claude', key: 'current' } as const, 'claude')
// missing: no extension of an earlier version left in the slot; else one to remove
type Setup = 'missing' | 'restart' | 'ready'
const setup = atom({ plugin: 'themes-for-claude', key: 'setup' } as const, 'missing' as Setup)
const isStripOpen = atom({ plugin: 'themes-for-claude', key: 'isStripOpen' } as const, false)
// the strip shows one kind of theme at a time
type Tab = 'live' | 'color' | 'mine'
const TABS: Record<Tab, string> = { live: 'Wallpaper colors', color: 'Color themes', mine: 'Yours' }
const tab = atom({ plugin: 'themes-for-claude', key: 'tab' } as const, 'color' as Tab)
// Remove extension asks once more before it deletes anything
const confirmRemove = atom({ plugin: 'themes-for-claude', key: 'confirmRemove' } as const, false)

// Paths join with the separator the base path already uses: Windows paths hold a backslash, macOS ones never do
const join = (base: string, ...parts: string[]) => [base, ...parts].join(base.includes('\\') ? '\\' : '/')

// Newer Windows installs keep their data in %LOCALAPPDATA%\Claude-Data\<package id>; the one in use holds
// Local State (the folder can also be there empty, beside a %APPDATA%\Claude still in use)
const claudeData = async ($: EngineInterface) => {
  const local = await $.env.get('LOCALAPPDATA')
  const root = local && join(local, 'Claude-Data')
  if (!root || !(await $.fs.exists(root))) return undefined
  for (const d of await $.fs.list(root))
    if (d.kind !== 'file' && (await $.fs.exists(join(root, d.name, 'Local State')))) return join(root, d.name)
  return undefined
}

// home: where the person's own themes folder is (empty when unknown); userData: Claude Desktop's own data folder;
// undefined: neither Windows nor macOS with Claude Desktop
type Host = { os: 'windows' | 'macos'; home: string; userData: string }
const hostOf = async ($: EngineInterface): Promise<Host | undefined> => {
  const appData = await $.env.get('APPDATA')
  if (appData) {
    const userData = (await claudeData($).catch(() => undefined)) ?? join(appData, 'Claude')
    return { os: 'windows', home: (await $.env.get('USERPROFILE')) ?? '', userData }
  }
  const home = await $.env.get('HOME')
  const userData = home && join(home, ...MAC_SUPPORT, 'Claude')
  return { os: 'macos', home: home ?? '', userData: userData ?? '' }
}

const slot = async ($: EngineInterface) => {
  const host = await hostOf($)
  return host?.userData ? join(host.userData, ...SLOT) : undefined
}
const agentFile = (host: Host) => join(host.home, 'Library', 'LaunchAgents', `${AGENT}.plist`)

let mine: Theme[] = []
const MINE = ['.claude', 'themes-for-claude']
const mineDir = async ($: EngineInterface) => {
  const host = await hostOf($)
  return host?.home ? join(host.home, ...MINE) : undefined
}
// the person's own backdrop scenes (<id>.svg beside <id>.json), drawn behind the chat
let scenes: Record<string, string> = {}

const loadMine = async ($: EngineInterface) => {
  const dir = await mineDir($)
  if (!dir || !(await $.fs.exists(dir))) return void ((mine = []), (scenes = {}))
  const files = await $.fs.list(dir)
  const has = (name: string) => files.some(f => f.kind === 'file' && f.name === name)
  const found: Theme[] = []
  const svgs: Record<string, string> = {}
  for (const f of files) {
    if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
    const id = f.name.slice(0, -5)
    const t = parseUserTheme(String(await $.fs.read(join(dir, f.name))))
    if (!t || t.id !== id || THEMES.some(b => b.id === t.id)) continue
    found.push(t)
    if (!has(`${id}.svg`)) continue
    const svg = String(await $.fs.read(join(dir, `${id}.svg`)).catch(() => ''))
    if (sceneOk(svg)) svgs[id] = svg
    else $.ui.log(`themes-for-claude: ${id}.svg is not drawn: keep it one pure-vector <svg> under 131072 characters`, { to: 'debug' })
  }
  mine = found
  scenes = svgs
}
const allThemes = () => [...THEMES, ...mine]
const tabOf = (t: Theme): Tab => mine.includes(t) ? 'mine' : t.wallpaper ? 'live' : 'color'

const active = async ($: EngineInterface) => {
  const id = await read($, current)
  return id === 'claude' ? undefined : allThemes().find(t => t.id === id)
}

// whether an earlier version's extension is still in the slot
const check = async ($: EngineInterface) => {
  const dir = await slot($)
  const manifest = dir ? await $.fs.read(join(dir, 'manifest.json')).catch(() => '') : ''
  await update($, setup, () => (String(manifest).includes('"theme.js"') ? 'ready' : 'missing'))
}

// true when the apps started from now on no longer get REACT_PROFILE
const clearProfile = async ($: EngineInterface, host: Host) => {
  if (host.os === 'windows') {
    // (setx first: it tells Windows, so apps started later see the change; reg delete then drops the empty value it leaves)
    const { exitCode } = await $.process.run(['setx', 'REACT_PROFILE', ''])
    await $.process.run(['reg', 'delete', 'HKCU\\Environment', '/v', 'REACT_PROFILE', '/f'])
    return exitCode === 0
  }
  const { exitCode } = await $.process.run(['launchctl', 'unsetenv', 'REACT_PROFILE'])
  await $.process.run(['rm', '-f', agentFile(host)])
  return exitCode === 0
}

type Manifest = { content_scripts?: { js?: string[] }[]; web_accessible_resources?: { resources?: string[] }[] }
// our web-accessible files, the scenes among them a pattern; with theme.js, the files we delete on remove
const OURS = ['theme.json', 'event.json', 'scenes/*.js']
// The slot is React DevTools' and other mods may share it, so take out only our entries;
// undefined when nothing but ours was there
export const withoutOurs = (m: Manifest): Manifest | undefined => {
  const scripts = (m.content_scripts ?? []).filter(s => !s.js?.includes('theme.js'))
  if (!scripts.length) return undefined
  const war = (m.web_accessible_resources ?? [])
    .map(w => ({ ...w, resources: w.resources?.filter(r => !OURS.includes(r)) }))
    .filter(w => w.resources?.length)
  return { ...m, content_scripts: scripts, web_accessible_resources: war }
}

const remove = async ($: EngineInterface) => {
  const host = await hostOf($)
  const dir = await slot($)
  await update($, confirmRemove, () => false)
  if (!host || !dir) return $.ui.toast('Claude Desktop\'s data folder was not found, so there is nothing to remove here.')
  let manifest: Manifest | undefined
  try {
    manifest = JSON.parse(String(await $.fs.read(join(dir, 'manifest.json'))))
  } catch {}
  // an unreadable manifest may still belong to another mod: then delete only our files, never the folder
  const rest = manifest && withoutOurs(manifest)
  let exitCode: number | null
  let cleared = true
  if (!manifest || rest) {
    if (rest) await $.fs.write(join(dir, 'manifest.json'), JSON.stringify(rest, null, 2))
    const files = ['theme.js', ...OURS].map(f => join(dir, ...f.split('/')))
    // (del expands the scenes/*.js pattern itself; rm takes the scene files by name, as the folder holds no other)
    const scenesDir = join(dir, 'scenes')
    const ownScenes = host.os === 'macos' && (await $.fs.exists(scenesDir))
      ? (await $.fs.list(scenesDir)).filter(f => f.kind === 'file' && f.name.endsWith('.js')).map(f => join(scenesDir, f.name)) : []
    ;({ exitCode } = await $.process.run(host.os === 'windows'
      ? ['cmd', '/c', 'del', '/q', ...files]
      : ['rm', '-f', '--', ...files.filter(f => !f.endsWith('*.js')), ...ownScenes]))
  } else {
    cleared = await clearProfile($, host)
    ;({ exitCode } = await $.process.run(host.os === 'windows' ? ['cmd', '/c', 'rmdir', '/s', '/q', dir] : ['rm', '-rf', dir]))
  }
  await update($, setup, () => 'missing')
  $.ui.toast(exitCode !== 0 ? `Could not remove every file. Delete them by hand in ${dir}`
    : !cleared ? `Extension removed, but REACT_PROFILE is still set. ${UNSET[host.os]}.`
    : 'The old extension is removed. The themes keep working without it.')
}

// the worn theme, through Claude Code's theme API. ask: the person picked it now (only then may the theme be
// cleared: a clear wipes whatever theme stands, whichever mod set it)
const paint = async ($: EngineInterface, t: Theme | undefined, ask = false) => {
  const look = t && lookOf(t, Object.hasOwn(scenes, t.id))
  if (look) {
    const set = await $.theme.set(look)
    if (ask && !set.isDrawn) $.ui.toast(`${t!.name} is saved, but this window does not draw themes: ${set.reason}`)
  } else if (ask) await $.theme.clear()
}

const pick = async ($: EngineInterface, t: Theme) => {
  await update($, current, () => t.id)
  await $.store.set('current', t.id)
  await paint($, t.bg ? t : undefined, true)
  $.ui.toast(`Theme: ${t.name}`)
}

// "+ Make your own": the make-theme skill's opening line in the prompt box, never over a draft the person is writing
const makeOwn = async ($: EngineInterface) => {
  if ((await $.prompt.read()).text.trim()) return $.ui.toast('Send or clear your draft, then ask Claude: "make me a theme"')
  if ((await $.prompt.fill({ text: 'Make me a theme: ' })).refusal) $.ui.toast('The prompt box is busy. Ask Claude: "make me a theme"')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // (not /theme: Claude Code has its own)
    await $.command.register({ name: 'themes', description: 'Pick a theme for Claude Desktop' })
    try {
      await loadMine($).catch(() => {})
      // the pick, kept across sessions; else the one an earlier version wrote into the extension
      let id = await $.store.get('current')
      if (typeof id !== 'string') {
        const dir = await slot($)
        const saved = dir ? JSON.parse(String(await $.fs.read(join(dir, 'theme.json')).catch(() => '{}'))) : {}
        id = typeof saved.id === 'string' ? saved.id : 'claude'
      }
      await update($, current, () => String(id))
      // (never a clear here: that would wipe another mod's theme at every start)
      await paint($, await active($))
    } catch (error) {
      $.ui.log(`themes-for-claude: the worn theme could not be set: ${error}`, { to: 'debug' })
    }
    $.ui.status(undefined) // (what a version before 0.7.4 left there)
    return next(e)
  })

  on('command.run', { command: 'themes' }, async $ => {
    await check($).catch(() => {})
    await loadMine($).catch(() => {})
    const open = await update($, isStripOpen, o => !o)
    if (open) {
      const id = await read($, current)
      const worn = allThemes().find(t => t.id === id)
      await update($, tab, () => (worn ? tabOf(worn) : 'color'))
      await update($, confirmRemove, () => false)
    }
    return { text: open ? 'Theme strip opened above the prompt.' : 'Theme strip closed.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isStripOpen))) return next(e)
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const Svg = 'Svg' in els ? els.Svg : undefined
    const now = await read($, current)
    const leftover = (await read($, setup)) !== 'missing'
    const showing = await read($, tab)
    const asking = await read($, confirmRemove)
    const worn = allThemes().find(t => t.id === now) ?? THEMES[0] as Theme
    const shown = allThemes().filter(t => tabOf(t) === showing)
    // the whole tile is a hover scope: the pointer on the picture lights its name and shows its tagline in the header
    const tileOf = (t: Theme) => (
      <Box key={`tile-${t.id}`} hover={{ scope: `tip-${t.id}` }} flexDirection="column" alignItems="center" gap="xs">
        {Svg ? <Svg source={tile(t, t.id === now)} alt={`Preview of ${t.name}`} width={100} /> : null}
        <Button key={`use-${t.id}`} label={t.id === now ? `✓ ${t.name}` : t.name} dimColor={t.id !== now}
          variant={t.id === now ? 'primary' : undefined} hover={{ dimColor: false }} onPress={() => pick($, t)} />
      </Box>
    )
    return (
      <Box flexDirection="column" gap={1} paddingX={1}>
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
          {/* what is worn, always in sight whichever tab is open: its picture and its name */}
          <Box flexDirection="row" flexShrink={1} gap={1} alignItems="center">
            <Text weight="semibold">Themes</Text>
            <Text dimColor>Wearing</Text>
            {Svg ? <Svg source={tile(worn, false)} alt={`Preview of ${worn.name}`} width={48} /> : null}
            <Text weight="semibold">{worn.name}</Text>
            {shown.map(t => (
              <Box key={`tip-${t.id}`} display="none" hover={{ scope: `tip-${t.id}`, display: 'flex' }} flexShrink={1}>
                <Text dimColor italic wrap="truncate-end">{`  —  ${t.name}: ${t.tagline}`}</Text>
              </Box>
            ))}
          </Box>
          <Button key="close" role="dismiss" label="Close" onPress={() => update($, isStripOpen, () => false)} />
        </Box>
        <Box key="tabs" flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Box flexDirection="row" gap="xs">
            {(Object.keys(TABS) as Tab[]).map(k => (
              <Button key={`tab-${k}`} label={k === tabOf(worn) ? `● ${TABS[k]}` : TABS[k]} variant={k === showing ? 'primary' : undefined}
                dimColor={k !== showing} onPress={() => update($, tab, () => k)} />
            ))}
          </Box>
          {asking || !leftover ? null
            : <Button key="remove" label="Remove old extension" dimColor onPress={() => update($, confirmRemove, () => true)} />}
        </Box>
        {/* (right under the button that asked, so it is in sight however far the tiles scroll) */}
        {asking ? (
          <Box key="confirm" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
            <Text color="warning">Remove the extension an earlier version installed? Claude Desktop no longer loads it.</Text>
            <Button key="remove-yes" label="Remove" onPress={() => remove($)} />
            <Button key="remove-no" label="Cancel" dimColor onPress={() => update($, confirmRemove, () => false)} />
          </Box>
        ) : null}
        {showing === 'live' ? (
          <Text key="live-note" dimColor>These take the wallpaper's colors; their moving scenes need the old extension.</Text>
        ) : null}
        <Box key="tiles" flexDirection="row" flexWrap="wrap" gap={1}>
          {shown.map(tileOf)}
          {showing === 'mine' ? (
            <Box key="make" flexDirection="column" justifyContent="center" alignItems="center" gap="xs">
              <Button key="make-own" label="+ Make your own" onPress={() => makeOwn($)} />
              <Text dimColor>from an idea or a picture</Text>
            </Box>
          ) : null}
        </Box>
      </Box>
    )
  })

  // the person's own scene, behind the chat
  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (e.props.plugin !== 'themes-for-claude') return next(e)
    if (!Object.hasOwn(scenes, e.props.scene)) await loadMine($).catch(() => {})
    const svg = scenes[e.props.scene]
    const els = $.ui.resolve(e)
    if (!svg || !('Svg' in els)) return next(e)
    const t = mine.find(m => m.id === e.props.scene)
    return <els.Svg source={svg} alt={t ? `${t.name}: ${t.tagline}` : e.props.scene} />
  })
}

import { expect, test } from 'claude-code/testing'

import { withoutOurs } from '../hooks/register'
import { lookOf, sceneOk } from '../hooks/native'
import { THEMES, parseUserTheme, tile } from '../hooks/themes'

const props = { hasSurvey: false, isWorking: false, maxRows: 40, columns: 100 }
const ran = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

test('a person\'s own theme is read as a simple theme, and a bad one is refused', async () => {
  const good = parseUserTheme(JSON.stringify({ id: 'my-dusk', name: 'My Dusk', tagline: 't', bg: '#112233', text: '#eeeeee',
    accent: '#ff8800', vars: { 'cds-radius': '6px', 'Bad Key': 'x' }, wallpaper: 'moonlit' }), 'html{}')
  expect(good?.css).toBe('html{}')
  expect(good?.vars).toEqual({ 'cds-radius': '6px' })
  expect(good?.wallpaper).toBeUndefined()
  expect(parseUserTheme('{"id":"x y","name":"n","bg":"#000000","text":"#ffffff","accent":"#ff0000"}')).toBeUndefined()
  expect(parseUserTheme('{"id":"ok-id","name":"n","bg":"red","text":"#ffffff","accent":"#ff0000"}')).toBeUndefined()
  expect(parseUserTheme('not json')).toBeUndefined()
})

test('every theme has a tile the desktop takes, and a look for the theme API; Claude has none', async () => {
  for (const t of THEMES) expect(tile(t, true).length < 131072).toBe(true)
  expect(lookOf(THEMES[0]!, false)).toBeUndefined()
  // every built-in theme with colors makes a palette Desktop paints
  for (const t of THEMES.slice(1)) expect(lookOf(t, false)?.colors).toBeDefined()
  expect(lookOf(THEMES[1]!, false)?.backdrop).toBeUndefined()
  const own = parseUserTheme(JSON.stringify({ id: 'sakura-night', name: 'Sakura Night', bg: '#1d1418', text: '#f3e1e8', accent: '#f08fae' }))!
  expect(lookOf(own, true)?.backdrop).toEqual({ scene: 'sakura-night', glass: { blur: 14, tint: '#1d1418', opacity: .5 } })
  // a scene is one pure-vector svg under the engine's cap
  expect(sceneOk('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>')).toBe(true)
  expect(sceneOk('<svg><image width="1" height="1"/></svg>')).toBe(false)
  expect(sceneOk('<svg><a href="x"/></svg>')).toBe(false)
  expect(sceneOk(`<svg>${' '.repeat(131072)}</svg>`)).toBe(false)
  expect(sceneOk('<div/>')).toBe(false)
})

test('removing takes out only our entries from a shared slot, and the whole slot when it was ours', async () => {
  const war = [{ resources: ['theme.json', 'event.json'], matches: ['<all_urls>'] }]
  const shared = withoutOurs({ content_scripts: [{ js: ['splash.js'] }, { js: ['theme.js'] }], web_accessible_resources: war })
  expect(shared?.content_scripts).toEqual([{ js: ['splash.js'] }])
  expect(shared?.web_accessible_resources).toEqual([])
  expect(withoutOurs({ content_scripts: [{ js: ['theme.js'] }], web_accessible_resources: war })).toBeUndefined()
})

test('the strip above the prompt shows only once opened, a button per theme, and closes', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}))
  // an extension an earlier version installed is in the slot once `leftover` is true
  let leftover = false
  on('env.get', ($, e) => ({ value: e.name === 'APPDATA' ? 'C:\\AppData' : undefined }))
  on('fs.read', ($, e) => {
    if (leftover && e.path.endsWith('manifest.json')) return { value: '{"content_scripts":[{"js":["theme.js"]}]}' }
    throw new Error('ENOENT')
  })
  const shut = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
  expect(await shut.find({ key: 'close' })).toBeUndefined()
  await shut.unmount()
  // no extension needed: the tiles are there at once, and nothing asks to install one
  await $.command.run({ command: 'themes' })
  const bare = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
  expect(await bare.find({ key: 'install' })).toBeUndefined()
  expect(await bare.find({ key: 'remove' })).toBeUndefined()
  expect(await bare.find({ key: 'use-sakura' })).toBeDefined()
  await bare.unmount()
  leftover = true
  await $.command.run({ command: 'themes' })
  await $.command.run({ command: 'themes' })
  const ui = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
  expect(await ui.find({ key: 'remove' })).toBeDefined()
  // one kind at a time, opened on the worn theme's (Claude: a color theme)
  for (const t of THEMES) expect(!!(await ui.find({ key: `use-${t.id}` }))).toBe(!t.wallpaper)
  await ui.press({ key: 'tab-live' })
  for (const t of THEMES) expect(!!(await ui.find({ key: `use-${t.id}` }))).toBe(!!t.wallpaper)
  expect(await ui.find({ type: 'Text', text: /moving scenes need the old extension/ })).toBeDefined()
  await ui.press({ key: 'tab-mine' })
  expect(await ui.find({ key: 'make-own' })).toBeDefined()
  // Remove asks first, and Cancel takes it back
  await ui.press({ key: 'remove' })
  expect(await ui.find({ key: 'remove-yes' })).toBeDefined()
  await ui.press({ key: 'remove-no' })
  expect(await ui.find({ key: 'remove-yes' })).toBeUndefined()
  await ui.press({ key: 'close' })
  await ui.unmount()
  const after = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
  expect(await after.find({ key: 'close' })).toBeUndefined()
  await after.unmount()
})

test('a pick goes through the theme API with the person\'s own scene, is kept, and Claude clears it', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}))
  const mineDir = 'C:\\Users\\p\\.claude\\themes-for-claude'
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#1d1418"/></svg>'
  const files: Record<string, string> = {
    'sakura-night.json': JSON.stringify({ id: 'sakura-night', name: 'Sakura Night', tagline: 'Petals', bg: '#1d1418', text: '#f3e1e8', accent: '#f08fae' }),
    'sakura-night.svg': svg,
  }
  on('env.get', ($, e) => ({ value: ({ APPDATA: 'C:\\Roaming', USERPROFILE: 'C:\\Users\\p' } as Record<string, string>)[e.name] }))
  on('fs.exists', ($, e) => ({ value: e.path === mineDir }))
  on('fs.list', ($, e) => ({ value: e.path === mineDir
    ? Object.keys(files).map(name => ({ kind: 'file' as const, name, size: 1, mtimeMs: 1, isLink: false })) : [] }))
  on('fs.read', ($, e) => {
    const name = e.path.split('\\').at(-1)!
    if (e.path.startsWith(mineDir) && Object.hasOwn(files, name)) return { value: files[name]! }
    throw new Error('ENOENT')
  })
  const kept = new Map<string, unknown>()
  on('store.get', ($, e) => ({ value: kept.get(e.key) }))
  on('store.set', ($, e) => { kept.set(e.key, e.value); return { value: undefined } })
  const sets: unknown[] = []
  let clears = 0
  on('theme.set', ($, e) => { sets.push(e); return { value: { isDrawn: true, requestId: 'r' } } })
  on('theme.clear', () => { clears++; return { value: { isDrawn: false, reason: 'cleared' } } })
  on('ui.toast', () => ({ value: undefined }))
  await $.command.run({ command: 'themes' })
  const ui = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
  await ui.press({ key: 'tab-mine' })
  await ui.press({ key: 'use-sakura-night' })
  expect(sets.at(-1)).toEqual(expect.objectContaining({ backdrop: expect.objectContaining({ scene: 'sakura-night' }), colors: expect.anything() }))
  expect(kept.get('current')).toBe('sakura-night')
  // the scene is drawn behind the chat from the person's file
  const back = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'Backdrop',
    props: { scene: 'sakura-night', plugin: 'themes-for-claude', glass: { blur: 14, opacity: .5 } } })
  expect((await back.find({ type: 'Svg' }))?.props.source).toBe(svg)
  await back.unmount()
  // another mod's backdrop is left alone
  const other = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'Backdrop',
    props: { scene: 'sakura-night', plugin: 'someone-else', glass: false } })
  expect(await other.find({ type: 'Svg' })).toBeUndefined()
  await other.unmount()
  await ui.press({ key: 'tab-color' })
  await ui.press({ key: 'use-claude' })
  expect(clears).toBe(1)
  expect(kept.get('current')).toBe('claude')
  await ui.unmount()
})

test('on Windows the old extension is found in the Claude-Data folder in use, else in %APPDATA%\\Claude', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}))
  const id = 'extensions\\fmkadmapgofadopljbjfkapdkoienihi'
  const data = 'C:\\Local\\Claude-Data'
  let inUse = true // whether Claude-Data\claude_x holds Local State
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: ({ APPDATA: 'C:\\Roaming', LOCALAPPDATA: 'C:\\Local' } as Record<string, string>)[e.name] }))
  on('fs.exists', ($, e) => ({ value: e.path === data || (inUse && e.path === `${data}\\claude_x\\Local State`) }))
  on('fs.list', ($, e) => ({ value: e.path === data ? [{ kind: 'directory' as const, name: 'claude_x', size: 0, mtimeMs: 0, isLink: false }] : [] }))
  on('fs.read', ($, e) => {
    if (e.path.endsWith('manifest.json')) return { value: '{"content_scripts":[{"js":["theme.js"]}]}' }
    throw new Error('ENOENT')
  })
  on('process.run', ($, e) => { runs.push([...e.argv]); return { value: ran } })
  on('ui.toast', () => ({ value: undefined }))
  const removeIt = async () => {
    await $.command.run({ command: 'themes' })
    const ui = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
    await ui.press({ key: 'remove' })
    await ui.press({ key: 'remove-yes' })
    await ui.unmount()
    await $.command.run({ command: 'themes' })
  }
  await removeIt()
  expect(runs).toContainEqual(['cmd', '/c', 'rmdir', '/s', '/q', `${data}\\claude_x\\${id}`])
  inUse = false
  await removeIt()
  expect(runs).toContainEqual(['cmd', '/c', 'rmdir', '/s', '/q', `C:\\Roaming\\Claude\\${id}`])
})

test('on Windows removing clears REACT_PROFILE with setx and reg delete, and says so when setx fails', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}))
  const slot = 'C:\\Roaming\\Claude\\extensions\\fmkadmapgofadopljbjfkapdkoienihi'
  const runs: string[][] = []
  const toasts: string[] = []
  let setxCode = 0
  on('env.get', ($, e) => ({ value: e.name === 'APPDATA' ? 'C:\\Roaming' : undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', ($, e) => {
    if (e.path === `${slot}\\manifest.json`) return { value: '{"content_scripts":[{"js":["theme.js"]}]}' }
    throw new Error('ENOENT')
  })
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    return { value: { ...ran, exitCode: e.argv[0] === 'setx' && e.argv[2] === '' ? setxCode : 0 } }
  })
  on('ui.toast', ($, e) => { toasts.push(e.text); return { value: undefined } })
  const removeIt = async () => {
    await $.command.run({ command: 'themes' })
    const ui = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
    await ui.press({ key: 'remove' })
    await ui.press({ key: 'remove-yes' })
    await ui.unmount()
    await $.command.run({ command: 'themes' })
    return toasts.at(-1)
  }

  expect(await removeIt()).toMatch(/^The old extension is removed/)
  expect(runs).toContainEqual(['setx', 'REACT_PROFILE', ''])
  expect(runs).toContainEqual(['reg', 'delete', 'HKCU\\Environment', '/v', 'REACT_PROFILE', '/f'])
  expect(runs).toContainEqual(['cmd', '/c', 'rmdir', '/s', '/q', slot])
  setxCode = 1
  expect(await removeIt()).toMatch(/REACT_PROFILE is still set/)
})

test('on macOS removing takes out the slot, REACT_PROFILE and the LaunchAgent', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}))
  const home = '/Users/p', support = `${home}/Library/Application Support`
  const slot = `${support}/Claude/extensions/fmkadmapgofadopljbjfkapdkoienihi`
  const agent = `${home}/Library/LaunchAgents/com.github.0toshigami.themes-for-claude.plist`
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? home : undefined }))
  // (run on Windows, the engine hands these hooks /Users/p as E:\Users\p)
  const posix = (p: string) => p.replace(/^[A-Za-z]:/, '').replaceAll('\\', '/')
  on('fs.exists', () => ({ value: false }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', ($, e) => {
    if (posix(e.path) === `${slot}/manifest.json`) return { value: '{"content_scripts":[{"js":["theme.js"]}]}' }
    throw new Error('ENOENT')
  })
  on('process.run', ($, e) => { runs.push([...e.argv]); return { value: ran } })
  on('ui.toast', () => ({ value: undefined }))

  await $.command.run({ command: 'themes' })
  const ui = await $.ui.mount({ plugin: 'themes-for-claude', surface: 'desktop', component: 'AbovePrompt', props })
  await ui.press({ key: 'remove' })
  await ui.press({ key: 'remove-yes' })
  await ui.unmount()
  expect(runs).toContainEqual(['launchctl', 'unsetenv', 'REACT_PROFILE'])
  expect(runs.map(r => r.map(posix))).toContainEqual(['rm', '-f', agent])
  expect(runs.map(r => r.map(posix))).toContainEqual(['rm', '-rf', slot])
})

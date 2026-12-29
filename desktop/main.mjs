import {app, BrowserWindow, Menu, shell, dialog, session} from 'electron'
import {mkdirSync, appendFileSync, existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {launch} from './server.mjs'

const appDir = fileURLToPath(new URL('.', import.meta.url))
process.chdir(appDir)
app.setName('WenCore')
app.setAppUserModelId('com.wencore.desktop')
// Isolated profiles for automated tests; never reuse/lock the user's profile.
if (process.env.WEN_USER_DATA) app.setPath('userData', process.env.WEN_USER_DATA)

const logDir = join(app.getPath('userData'), 'logs')
mkdirSync(logDir, {recursive: true})
const log = line => appendFileSync(join(logDir, 'startup.log'),
  `[${new Date().toISOString()}] ${line}\n`)
log(`WenCore desktop ${app.getVersion()} starting (electron ${process.versions.electron}, node ${process.versions.node})`)

if (!app.requestSingleInstanceLock()) {
  log('second instance detected; quitting')
  app.exit(0)
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) { if (win.isMinimized()) win.restore(); win.focus() }
  })
}

const libraryRoot = process.env.WEN_DATA ||
  join(process.env.LOCALAPPDATA || join(app.getPath('home'), 'AppData', 'Local'), 'WenCore', 'Library')
const exportDir = join(app.getPath('downloads'), 'WenCore')

let mainWindow = null
let allowedOrigin = ''
const reservedNames = new Set()
const localOnly = url => url === allowedOrigin || url.startsWith(allowedOrigin + '/')
function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#FAF7F1',
    title: '文枢 WenCore',
    icon: join(appDir, 'assets', 'icon.ico'),
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  mainWindow.once('ready-to-show', () => { mainWindow.show(); log('main window shown') })
  mainWindow.webContents.setWindowOpenHandler(({url}) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return {action: 'deny'}
  })
  // Qwen R1-5: pin the exact local origin; cover redirects and frames too.
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!localOnly(url)) { e.preventDefault(); if (/^https:/.test(url)) shell.openExternal(url) }
  })
  mainWindow.webContents.on('will-redirect', (e, url) => { if (!localOnly(url)) e.preventDefault() })
  mainWindow.webContents.on('will-frame-navigate', (e, url) => { if (!localOnly(url)) e.preventDefault() })
  // Autosave (900 ms) plus explicit Ctrl+S protect edits; do not show Chromium's
  // generic leave-site dialog on window close.
  mainWindow.webContents.on('will-prevent-unload', e => e.preventDefault())
  mainWindow.loadURL(url)
  mainWindow.on('closed', () => { mainWindow = null })
}

function buildMenu() {
  const template = [
    {
      label: '文件(&F)',
      submenu: [
        {label: '打开资料库文件夹', click: () => shell.openPath(libraryRoot)},
        {label: '打开导出文件夹', click: () => shell.openPath(exportDir)},
        {type: 'separator'},
        {label: '退出(&X)', role: 'quit'}
      ]
    },
    {
      label: '编辑(&E)',
      submenu: [
        {label: '撤销', role: 'undo'},
        {label: '重做', role: 'redo'},
        {type: 'separator'},
        {label: '剪切', role: 'cut'},
        {label: '复制', role: 'copy'},
        {label: '粘贴', role: 'paste'},
        {label: '全选', role: 'selectAll'}
      ]
    },
    {
      label: '视图(&V)',
      submenu: [
        {label: '重新加载', role: 'reload'},
        {label: '放大', role: 'zoomIn'},
        {label: '缩小', role: 'zoomOut'},
        {label: '重置缩放', role: 'resetZoom'}
      ]
    },
    {
      label: '帮助(&H)',
      submenu: [
        {
          label: '关于文枢',
          click: () => dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: '关于文枢',
            message: '文枢 WenCore ' + app.getVersion(),
            detail: '文档领域的剪映。AI 提供素材，人类负责选择、理解、编排、修改和创作。\n完全离线运行，用户文件始终是数据权威。\n资料库：' + libraryRoot
          })
        },
        {label: '打开启动日志', click: () => shell.openPath(join(logDir, 'startup.log'))}
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(() => {
  buildMenu()
  mkdirSync(exportDir, {recursive: true})
  // Electron shows a native save dialog by default, which blocks headless
  // acceptance and kiosk use; exports auto-save to Downloads\WenCore instead.
  session.defaultSession.on('will-download', (_e, item) => {
    // Qwen R1-6: never silently overwrite a previous export.
    // L-3: independent filename validation; do not rely solely on upstream sanitization.
    let name = item.getFilename()
    // F-1/R2-5: allow CJK; trim trailing spaces/dots before reserved-name check.
    const base = name.replace(/[. ]+$/, '')
    // R3-2: strip the extension first so CON.html / NUL.md are caught as device names.
    const stem = (base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base).replace(/[. ]+$/, '')
    const reserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i
    if (!name || /[\\/:*?"<>|]/.test(name) || !/^[\p{L}\p{N}\p{M}.\- ·]+$/u.test(name) || reserved.test(stem))
      name = 'export-' + Date.now() + '.html'
    const dot = name.lastIndexOf('.')
    let target = join(exportDir, name)
    // R2-4: reserve synchronously; file creation is async so existsSync alone races.
    for (let n = 1; existsSync(target) || reservedNames.has(target); n++)
      target = join(exportDir, dot < 0 ? name + '-' + n : name.slice(0, dot) + '-' + n + name.slice(dot))
    reservedNames.add(target)
    item.setSavePath(target)
    item.on('done', (_ev, state) => { reservedNames.delete(target); log(`export ${state}: ${target}`) })
  })
  // L-2: explicit deny-all permission baseline (clipboard write allowed for paste).
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'))
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'clipboard-sanitized-write')
  let launched
  try { launched = launch(libraryRoot) } catch (e) {
    log('launch failed: ' + (e && e.stack || e))
    dialog.showErrorBox('文枢启动失败', String(e && e.message || e))
    app.quit()
    return
  }
  const {server, url} = launched
  server.on('listening', () => {
    const u = url()
    allowedOrigin = u.replace(/#.*$/, '').replace(/\/$/, '')
    log('local service listening: ' + u.replace(/#.*$/, '#<session>'))
    createWindow(u)
  })
  server.on('error', err => {
    log('service error: ' + err.message)
    dialog.showErrorBox('文枢启动失败', '本地服务无法启动：' + err.message)
    app.quit()
  })
})
process.on('unhandledRejection', e => log('unhandledRejection: ' + (e && e.stack || e)))
app.on('window-all-closed', () => { log('all windows closed; quitting'); app.quit() })
app.on('before-quit', () => log('quit'))

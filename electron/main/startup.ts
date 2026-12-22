import type {BrowserWindow} from 'electron'
import {t} from '../config/lang'
import {rendererLoadPath} from '../lib/env-main'
import {AppRuntime} from '../mapi/env'
import Log from '../mapi/log/main'

type RecoveryState = 'slow' | 'failed' | 'retry'

/** 恢复操作随主进程打包，即使开发服务无法返回 HTML 也能在原启动窗重试。 */
function recoveryPage(state: RecoveryState) {
    const message = state === 'retry' ? t('common.loadingDots') : t(`startup.${state}`)
    const retry = state === 'retry' ? '' : `<a href="https://startup.invalid/retry">${t('startup.retry')}</a>`
    const html = `<!doctype html><meta charset="utf-8"><title>LinkAndroid</title>
        <style>
            body { margin:0; display:grid; place-content:center; text-align:center; height:100vh;
                color:#111827; font:14px "Segoe UI","Microsoft YaHei",sans-serif; -webkit-app-region:drag }
            strong { font-size:22px }
            p { color:#4b5563; margin:14px 24px 24px }
            a { display:inline-block; margin:0 5px; padding:8px 18px; border-radius:6px; text-decoration:none;
                background:#f1f2f4; color:inherit; -webkit-app-region:no-drag }
            a:first-child:not(:only-child) { background:#ea0056; color:white }
            a:hover { filter:brightness(.94) }
        </style>
        <strong>LinkAndroid</strong>
        <p role="status">${message}</p>
        <div>${retry}<a href="https://startup.invalid/exit">${t('common.exit')}</a></div>`
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}

/** 只有首个路由的绘制信号可以交接窗口。超时继续等待，重试只重新加载主文档。 */
export function loadMainWindow(main: BrowserWindow, splash: BrowserWindow) {
    let startedAt: number
    let attempt = 0
    let timeout: ReturnType<typeof setTimeout>
    let canRetry = false
    const elapsed = () => ({attempt, elapsedMs: Date.now() - startedAt})
    const finish = () => {
        clearTimeout(timeout)
        AppRuntime.splashWindow = null
        if (!splash.isDestroyed()) splash.close()
    }
    const recover = (state: RecoveryState) => {
        if (splash.isDestroyed() || main.isDestroyed()) return
        clearTimeout(timeout)
        canRetry = state !== 'retry'
        Log.info(`Startup.${state}`, elapsed())
        splash.setAlwaysOnTop(false)
        splash.setSkipTaskbar(false)
        splash.loadURL(recoveryPage(state)).catch((error) => {
            if (!splash.isDestroyed()) Log.error('Startup.recovery', String(error))
        })
    }
    const load = () => {
        const current = ++attempt
        startedAt = Date.now()
        timeout = setTimeout(() => recover('slow'), 15000)
        rendererLoadPath(main, 'index.html').catch((error) => {
            // 新导航会中止上一次加载，旧请求不能覆盖当前状态。
            if (current === attempt && error.code !== 'ERR_ABORTED') recover('failed')
        })
    }
    splash.webContents.on('will-navigate', (event) => {
        event.preventDefault()
        if (main.isDestroyed()) return
        if (event.url === 'https://startup.invalid/exit') splash.close()
        if (canRetry && event.url === 'https://startup.invalid/retry') {
            recover('retry')
            load()
        }
    })
    main.once('closed', finish)
    main.webContents.ipc.once('main:painted', () => {
        if (main.isDestroyed()) return
        Log.info('Startup.painted', elapsed())
        finish()
        main.show()
        main.focus()
    })
    load()
}

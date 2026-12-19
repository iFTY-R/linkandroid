// 在项目根目录执行 node scripts/navigation-perf.mjs [构建根目录]。使用独立配置和数据库。
import {strict as assert} from 'node:assert'
import {access, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {_electron as electron} from '@playwright/test'

const root = resolve(process.argv[2] || '.')
await access(join(root, 'dist/index.html'))
await access(join(root, 'dist-electron/main/index.js'))
const profile = await mkdtemp(join(tmpdir(), 'linkandroid-nav-'))
const pages = ['device', 'ai', 'task', 'setting']
const rounds = 9

// 以 click 捕获为起点。按下时的即时高亮不能代替内容区完成更新。
function installObserver() {
    const samples = []
    const longTasks = []
    window.navigationSamples = samples
    window.navigationLongTasks = longTasks
    new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longTasks.push({start: entry.startTime, duration: entry.duration})
    }).observe({type: 'longtask'})
    document.addEventListener('click', (event) => {
        const button = event.target.closest('.page-nav-item')
        if (!button) return
        const start = performance.now()
        const content = document.querySelector('.page-container > .flex-grow')
        const old = content.firstElementChild
        const observer = new MutationObserver(() => {
            if (!button.classList.contains('active') || !content.firstElementChild || content.firstElementChild === old) return
            observer.disconnect()
            const dom = performance.now() - start
            requestAnimationFrame(() => requestAnimationFrame(() => {
                samples.push({start, dom, end: performance.now(), path: location.hash.split('?')[0]})
            }))
        })
        observer.observe(content, {childList: true})
        observer.observe(button, {attributes: true})
    }, true)
}

async function snapshot(session, round) {
    // 在每轮的同一位置取样，排除临时对象和跨页过渡的影响。
    await session.send('HeapProfiler.collectGarbage')
    const {nodes, jsEventListeners} = await session.send('Memory.getDOMCounters')
    const {usedSize} = await session.send('Runtime.getHeapUsage')
    return {round, nodes, jsEventListeners, heapKiB: Math.round(usedSize / 1024)}
}

function median(values) {
    const sorted = values.slice().sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return Math.round((sorted[mid] + sorted[sorted.length - 1 - mid]) / 2)
}

async function measure(app) {
    const errors = []
    const attach = page => page.on('pageerror', error => errors.push(error.message))
    app.windows().forEach(attach)
    app.on('window', attach)
    const main = page => page.url().split(/[?#]/)[0].endsWith('/index.html')
    const page = app.windows().find(main) || await app.waitForEvent('window', {predicate: main, timeout: 30000})
    await page.locator('.pb-device-container').waitFor()
    await page.evaluate(installObserver)
    const session = await page.context().newCDPSession(page)
    const nav = page.locator('.page-nav-item')
    await nav.nth(1).hover()
    await page.waitForTimeout(900)
    console.log('GPU 合成', await app.evaluate(({app}) => app.getGPUFeatureStatus().gpu_compositing))
    console.log('悬停过渡', await nav.nth(1).evaluate(el => getComputedStyle(el).transitionDuration))
    const memory = []
    let count = 0
    for (let round = 1; round <= rounds; round++) {
        for (const index of [1, 2, 3, 0]) {
            await nav.nth(index).click()
            await page.waitForFunction(n => window.navigationSamples.length === n, ++count, {timeout: 10000})
            // 留出上次页面异步填充和动画收尾的时间，等待本身不计入切换耗时。
            await page.waitForTimeout(265)
        }
        if ([1, 5, rounds].includes(round)) memory.push(await snapshot(session, round))
    }
    const {samples, tasks} = await page.evaluate(() => ({
        samples: window.navigationSamples,
        tasks: window.navigationLongTasks,
    }))
    assert.equal(samples.length, rounds * pages.length)
    console.table(pages.map(name => {
        const rows = samples.filter(row => row.path === '#/' + name)
        assert.equal(rows.length, rounds, name)
        const repeated = rows.slice(1)
        const blocking = tasks.filter(task => rows.some(row => task.start <= row.end && task.start + task.duration >= row.start))
        return {
            name,
            firstMs: Math.round(rows[0].dom),
            medianMs: median(repeated.map(row => row.dom)),
            secondFrameMs: median(repeated.map(row => row.end - row.start)),
            longTasks: blocking.length,
        }
    }))
    console.table(memory)
    assert.deepEqual(errors, [], '渲染进程发生异常 ' + errors.join(', '))
}

let app
try {
    const env = {...process.env, LINKANDROID_DATA_ROOT: join(profile, 'data')}
    delete env.VITE_DEV_SERVER_URL
    app = await electron.launch({args: ['--user-data-dir=' + join(profile, 'user'), root], env})
    await measure(app)
} finally {
    if (app) {
        await app.evaluate(({app}) => app.exit(0)).catch(() => {})
        await app.close().catch(() => {})
    }
    await rm(profile, {recursive: true, force: true, maxRetries: 3})
}

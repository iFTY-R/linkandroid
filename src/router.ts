import {createRouter, createWebHashHistory} from 'vue-router'

const loadAi = () => import('./pages/Ai.vue')
const loadTask = () => import('./pages/Task.vue')
const loadSetting = () => import('./pages/Setting.vue')

const routes = [
    {
        path: '/',
        component: () => import('./layouts/Main.vue'),
        children: [
            {path: '', component: () => import('./pages/Home.vue')},
            {path: 'home', component: () => import('./pages/Home.vue')},
            {path: 'device', component: () => import('./pages/Device.vue')},
            {path: 'ai', component: loadAi},
            {path: 'task', component: loadTask},
            {path: 'setting', component: loadSetting},
            {path: 'help', component: () => import('./pages/Help.vue')},
        ],
    },
    {
        path: '/',
        component: () => import('./layouts/Raw.vue'),
        children: [],
    },
    // 404 兜底：匹配所有未定义路径，渲染 NotFound 页面并在测试模式下输出 console.error
    {
        path: '/:pathMatch(.*)*',
        component: () => import('./pages/NotFound.vue'),
    },
]

const router = createRouter({
    history: createWebHashHistory(),
    routes,
})

// watch router change
router.beforeEach((to, from, next) => {
    window.$mapi?.statistics?.tick('visit', {
        path: to.path,
    })
    next()
})

// 设备页首次完成渲染后，分空闲时段预取模块。实际页面仍由路由挂载和销毁。
const stopWarmup = router.afterEach((to, _, failure) => {
    if (failure || to.path !== '/device') return
    stopWarmup()
    const queue = [loadTask, loadSetting, loadAi]
    function schedule() {
        if (!queue.length) return
        window.requestIdleCallback(async () => {
            if (document.hidden) {
                document.addEventListener('visibilitychange', schedule, {once: true})
                return
            }
            // 预取失败后由正式导航重试并沿用现有 router.onError。
            await queue.shift()?.().catch(() => undefined)
            schedule()
        })
    }
    requestAnimationFrame(schedule)
})

export default router

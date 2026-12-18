import {computed, shallowReactive} from 'vue'
import type {MirrorHostMode, MirrorRect} from '../types/Device'

export type MirrorHost = {
    deviceId: string
    mirrorId: string
    mode: MirrorHostMode
    offline: boolean
}

// 离线占位独立于运行态，保留用户选择的显示位置。重投后用新会话替换。
export const mirrorHosts = shallowReactive(new Map<string, MirrorHost>())
export const mergedHost = computed(() => Array.from(mirrorHosts.values()).find((host) => host.mode === 'merged'))

export function clearMirrorHost(deviceId: string) {
    const host = mirrorHosts.get(deviceId)
    mirrorHosts.delete(deviceId)
    if (host?.mode === 'desktop') {
        void window.$mapi.scrcpy.releaseHost(host.mirrorId).catch(() => {})
    }
}

export function offlineMirrorHost(deviceId: string, mirrorId?: string) {
    const host = mirrorHosts.get(deviceId)
    if (!host || host.mirrorId !== mirrorId || host.offline) return
    mirrorHosts.set(deviceId, {...host, offline: true})
    if (host.mode === 'desktop') {
        void window.$mapi.scrcpy.offlineHost(host.mirrorId).catch(() => {})
    }
}

/** 分别取整两条边，避免小数缩放下宽高越过客户区。原生子窗会盖住网页弹窗，弹窗期间临时移到客户区外。 */
export function mergedRect(): MirrorRect | undefined {
    const area = document.getElementById('merged-mirror-area')?.getBoundingClientRect()
    if (!area?.width || !area.height) return
    const px = (value: number) => Math.round(value * window.devicePixelRatio)
    const dialogs = document.querySelectorAll<HTMLElement>('.arco-modal, .arco-drawer, [aria-modal="true"]')
    const covered = Array.from(dialogs).some((dialog) => dialog.getClientRects().length > 0)
    return {
        x: px(covered ? window.innerWidth + 16 : area.left),
        y: px(area.top),
        width: px(area.right) - px(area.left),
        height: px(area.bottom) - px(area.top),
    }
}

import {shallowRef} from 'vue'
import type {DeviceRecord} from '../types/Device'

/** 设备卡和合并窗口共用主布局中的一个控制面板。 */
export const mirrorControlsDialog = shallowRef<{
    toggleDialog: (open: boolean, device?: DeviceRecord) => void
}>()

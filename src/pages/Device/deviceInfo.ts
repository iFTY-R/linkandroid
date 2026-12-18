// 单次只读 ADB 请求获取快照。固定命令不拼接设备别名、路径或外部参数。
export const deviceInfoCommand = [
    'echo "android=$(getprop ro.build.version.release 2>/dev/null)"',
    'echo "model=$(getprop ro.product.model 2>/dev/null)"',
    'dumpsys battery 2>/dev/null',
    'df -kP /data 2>/dev/null || df -k /data 2>/dev/null',
].join('; ')

/** 部分系统限制 dumpsys 或 df，单列缺失时仍显示可读取的项目。 */
export function parseDeviceInfo(output: string) {
    const android = output.match(/^android=([^\r\n]+)/m)?.[1].trim()
    const model = output.match(/^model=([^\r\n]+)/m)?.[1].trim()
    const level = Number(output.match(/^\s*level:\s*(\d+)\s*$/m)?.[1])
    const scale = Number(output.match(/^\s*scale:\s*(\d+)\s*$/m)?.[1] ?? 100)
    const battery = scale > 0 && level <= scale ? Math.round((level / scale) * 100) : undefined
    const charging = /^\s*status:\s*2\s*$/m.test(output)
    // 与上传前空间检查一致，df -k 的容量单位为 KiB。使用实际已用列，避免将保留块计入占用。
    const row = output.match(/^\S+\s+(\d+)\s+(\d+)\s+-?\d+\s+\d+%\s+\/\S*/m)
    const total = Number(row?.[1]) * 1024
    const used = Number(row?.[2]) * 1024
    const storage = total > 0 && used <= total ? {used, total} : undefined
    return {android, model, battery, charging, storage}
}

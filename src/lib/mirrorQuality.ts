// 档位从 0 到 8。旧配置可以是任意合法 scrcpy 码率，继承时原样使用。
export const qualityRates = ['1M', '2M', '4M', '6M', '8M', '10M', '12M', '16M', '20M']
export const maxSizes = [
    {label: '480p', value: '720'},
    {label: '720p', value: '1280'},
    {label: '1080p', value: '1920'},
    {label: '2K', value: '2560'},
]
export const frameRates = ['24', '30', '60', '90', '120', '144', '240', 'unlimited']

/** 档位优先于通用默认值。未设置过码率的安装使用 USB 4 档和 Wi-Fi 2 档。 */
export function connectionQuality(wireless: boolean, level: unknown, legacy?: string) {
    if (typeof level === 'number' && Number.isInteger(level) && qualityRates[level]) {
        return {rate: qualityRates[level], level, inherited: false}
    }
    const fallback = wireless ? 2 : 4
    const rate = legacy || qualityRates[fallback]
    const exact = qualityRates.indexOf(rate)
    return {rate, level: exact < 0 ? fallback : exact, inherited: true}
}

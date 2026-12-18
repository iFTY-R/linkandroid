import {nativeImage} from 'electron'
import {crc32} from 'node:zlib'

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')

/** 解码器可能容忍缺尾的图片。逐块检查边界和校验码，确保文件完整后再交给系统解码。 */
export function validateScreenshot(png: Buffer) {
    if (!png.subarray(0, 8).equals(pngSignature)) throw new Error('Invalid PNG screenshot')
    let offset = pngSignature.length
    while (offset + 12 <= png.length) {
        const size = png.readUInt32BE(offset)
        const end = offset + 8 + size
        if (end + 4 > png.length || crc32(png.subarray(offset + 4, end)) !== png.readUInt32BE(end)) {
            throw new Error('Corrupt PNG screenshot')
        }
        const type = png.toString('latin1', offset + 4, offset + 8)
        offset = end + 4
        if (type === 'IEND') {
            if (size !== 0 || offset !== png.length) throw new Error('Invalid PNG ending')
            const image = nativeImage.createFromBuffer(png)
            if (image.isEmpty()) throw new Error('Invalid PNG screenshot')
            return image
        }
    }
    throw new Error('Incomplete PNG screenshot')
}

export function decodeScreenshot(base64: string) {
    const png = Buffer.from(base64, 'base64')
    // Buffer.from 会忽略部分非法字符，回编码核对输入为完整的纯 base64。
    if (png.toString('base64') !== base64) throw new Error('Invalid screenshot encoding')
    return {png, image: validateScreenshot(png)}
}

/** 保留卡片使用的 JPEG 数据 URL。每个异步阶段之间都可丢弃已离屏、超时或被推送替代的帧。 */
export async function encodeDevicePreview(png: string, needed: () => boolean): Promise<string | null> {
    if (!needed()) return null
    const image = new Image()
    image.src = 'data:image/png;base64,' + png
    await image.decode()
    if (!needed()) return null

    const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('canvas unavailable')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    // 避免 toDataURL 在切页的同一帧同步压缩 JPEG 和生成 Base64。
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
    if (!needed()) return null
    if (!blob) throw new Error('preview encoding failed')
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
    })
}

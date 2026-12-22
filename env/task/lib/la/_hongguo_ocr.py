"""仅在红果控件缺失时识别画面边缘。截图与识别文字只在本机内存中传递。"""
import base64
import os
import struct
import subprocess

# 复用一个隐藏的 Windows 中文识别引擎。二进制灰度图避免将帧写入临时目录或命令行。
_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$engineType = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$language = $engineType::AvailableRecognizerLanguages | Where-Object { $_.LanguageTag -like 'zh-Hans*' } | Select-Object -First 1
if (!$language) { exit 2 }
$engine = $engineType::TryCreateFromLanguage($language)
if (!$engine) { exit 2 }
$task = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Length -eq 1 -and $_.IsGenericMethod -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1
$await = $task.MakeGenericMethod([Windows.Media.Ocr.OcrResult])
$reader = [IO.BinaryReader]::new([Console]::OpenStandardInput())
while ($true) {
    try { $width = $reader.ReadInt32() } catch { break }
    $height = $reader.ReadInt32()
    $pixels = $reader.ReadBytes($width * $height)
    $buffer = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($pixels)
    $bitmap = $bitmapType::CreateCopyFromBuffer($buffer, [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8, $width, $height)
    try {
        $result = $await.Invoke($null, @($engine.RecognizeAsync($bitmap))).GetAwaiter().GetResult()
        $text = ($result.Lines | ForEach-Object { $_.Text }) -join [char]10
        [Console]::WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)))
    } finally {
        $bitmap.Dispose()
    }
}
"""


class HongguoOcr:
    """按需启动，中文语言包不可用时由调用方回退到控件识别。"""

    def __init__(self):
        self.worker = None
        self.available = os.name == "nt"

    def read(self, image):
        if self.worker is None:
            powershell = os.path.join(os.environ["SystemRoot"], "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
            self.worker = subprocess.Popen(
                [powershell, "-NoProfile", "-NonInteractive", "-Command", _SCRIPT],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        gray = image.convert("L")
        self.worker.stdin.write(struct.pack("<ii", *gray.size) + gray.tobytes())
        self.worker.stdin.flush()
        result = self.worker.stdout.readline()
        if not result:
            raise RuntimeError("中文识别引擎不可用")
        return base64.b64decode(result).decode("utf-8").splitlines()

    def footer(self, device, *, check_resume=False):
        # 识别推广时仅裁取底部。续播复核额外检查同一帧的顶部倒计时，横屏不提供手势尺寸。
        if not self.available:
            return None
        image = device.raw().screenshot()
        width, height = image.size
        footer = image.crop((0, round(height * 0.69), width, round(height * 0.984)))
        footer.thumbnail((1600, 1300))
        try:
            lines = self.read(footer)
            if not check_resume or width >= height:
                return lines
            # 复核使用同一帧顶部的倒计时。状态栏中的时钟不参与判定。
            header = image.crop((0, round(height * 0.05), width, round(height * 0.27)))
            header.thumbnail((1600, 900))
            return lines, self.read(header), (width, height)
        except (OSError, RuntimeError, ValueError):
            # 当前会话缺少语言包或识别进程失效时，避免每秒重复取帧和启动进程。
            self.available = False
            self.close()
            return None

    def close(self):
        if self.worker:
            try:
                self.worker.stdin.close()
            except BrokenPipeError:
                pass
            try:
                self.worker.wait(timeout=1)
            except subprocess.TimeoutExpired:
                self.worker.kill()
                self.worker.wait()
            self.worker.stdout.close()
            self.worker = None

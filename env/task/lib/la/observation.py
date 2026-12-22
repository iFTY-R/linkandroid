"""投屏工作区的本地控件快照、只读观察和可选的红果广告后续播。"""
import re
import time
from xml.etree import ElementTree

from ._hongguo_ocr import HongguoOcr


_AD = re.compile(r"^(?:广告|广告中|广告播放中|正在播放广告|跳过广告|关闭广告|广告剩余|广告倒计时)(?:[ ·|：:]*\d+\s*(?:秒|s))?$", re.I)
_TIMER = re.compile(r"^(?:\d+\s*(?:秒|s)\s*(?:后可|后)?跳过(?:广告)?|跳过(?:广告)?\s*\d+\s*(?:秒|s))$", re.I)
_EPISODE = re.compile(r"^(?:第\s*\d+\s*集|(?:自动播放|播放)?下一集|继续播放|选集)$")


def _signal(label):
    if _TIMER.fullmatch(label):
        return "倒计时"
    if _AD.fullmatch(label):
        return "广告标记"
    if _EPISODE.fullmatch(label):
        return "剧集控件"
    return ""


def _controls(xml, package, *, exact=False):
    """仅使用前台应用可见节点。整个输入子树、密码、键盘与系统浮层均不参与。"""
    root = ElementTree.fromstring(xml)
    controls = []
    seen = set()

    def visit(node):
        attrs = node.attrib
        # 不遍历已排除字段的子节点，避免 Android 将输入内容暴露在子节点中。
        if (
            attrs.get("password") == "true"
            or attrs.get("visible-to-user") == "false"
            or attrs.get("editable") == "true"
            or attrs.get("class", "").endswith("EditText")
        ):
            return
        if attrs.get("package") == package:
            text = attrs.get("text", "").strip()
            desc = attrs.get("content-desc", "").strip()
            resource = attrs.get("resource-id", "")
            bounds = attrs.get("bounds", "")
            # 预览限制长度并合并重复节点。按唯一控件点击时必须比较原值并保留同名节点。
            if not exact:
                text, desc, resource, bounds = text[:100], desc[:100], resource[:160], bounds[:64]
            key = (text, desc, resource, bounds)
            if (text or desc or resource) and (exact or key not in seen):
                if not exact:
                    seen.add(key)
                controls.append({
                    "text": text, "description": desc, "resourceId": resource,
                    "bounds": bounds, "clickable": attrs.get("clickable") == "true",
                    "signal": _signal(text) or _signal(desc),
                })
        for child in node:
            visit(child)

    visit(root)
    # 长列表优先保留关心的播放线索，避免同一页产生过大的窗口消息。
    controls.sort(key=lambda item: not item["signal"])
    return controls


def read_screen(device):
    """采集前后核对前台应用，拒绝把切换应用期间的节点归到上一页。"""
    package = device.appCurrent().get("package")
    if not package:
        raise RuntimeError("无法确认当前应用")
    xml = device.dumpHierarchy()
    if device.appCurrent().get("package") != package:
        raise RuntimeError("采集时应用发生切换")
    controls = _controls(xml, package)
    return {"package": package, "controls": controls[:150], "total": len(controls)}


def observe_playback(device, package, seconds=90):
    """仅记录连续两次出现的播放线索。离开目标应用时立即结束观察。"""
    end = time.monotonic() + seconds
    previous = confirmed = None
    print("开始只读观察", package, "最长", seconds, "秒")
    while time.monotonic() < end:
        if device.appCurrent().get("package") != package:
            print("已离开目标应用，结束观察")
            return
        try:
            snapshot = read_screen(device)
        except RuntimeError:
            print("采集时应用发生切换，结束观察")
            return
        signals = {item["signal"] for item in snapshot["controls"] if item["signal"]}
        if "广告标记" in signals or "倒计时" in signals:
            state = "疑似广告"
        elif "剧集控件" in signals:
            state = "可见剧集控件"
        else:
            state = "缺少播放线索" if snapshot["total"] else "未读取到控件"
        if state == previous and state != confirmed:
            confirmed = state
            print("连续两次确认", state, "、".join(sorted(signals)))
        previous = state
        time.sleep(1.5)
    print("观察结束")


_HONGGUO = "com.phoenix.read"
# 只读观察允许列出宽泛线索。自动静音需明确的播放指示，避免将“广告”徽标、免广告入口当成片中广告。
_AD_PLAYER = re.compile(r"广告(?:播放)?中|正在播放广告|跳过广告|广告正在播放")
_DURATION = r"(?:\d{1,3}(?:秒|s)|[0-5]?\d:[0-5]\d)"
_COUNTDOWN = re.compile(
    rf"(?:广告(?:剩余|还剩|倒计时)?|剩余广告|跳过(?:广告)?)[·|:：]?{_DURATION}"
    rf"|(?:广告)?{_DURATION}(?:后可|后|可)?(?:跳过(?:广告)?|关闭广告)"
    rf"|{_DURATION}后(?:广告结束|可继续观看)",
    re.I,
)
# 只接受独立视频广告 Activity，普通 WebView、广告落地页和泛用 ADActivity 都缺少播放证据。
_VIDEO_ACTIVITY = re.compile(
    r"(?:TT(?:Reward|FullScreen)(?:Express)?Video|RewardVideo(?:Portrait|Landscape)?AD"
    r"|(?:Reward)?VideoAd|AdVideoPlayer)Activity",
    re.I,
)


_RESUME = re.compile(r"上滑继续观?看(?:短剧|剧集|剧)$")
_RESUME_BLOCKER = re.compile(
    r"倒计时|广告剩余|广告还剩|广告播放中|正在播放广告|广告正在播放|\d+(?:秒|[sS]|[：:]\d{2})|^\d{1,3}$"
)


def _player_labels(xml):
    return {
        "".join(label.split())
        for item in _controls(xml, _HONGGUO)
        for label in (item["text"], item["description"])
        if label
    }


def _ad_controls(labels):
    """电商插播会同时暴露顶部广告标记与底部续看提示，单一标签和剧集页均不采信。"""
    return ("广告" in labels and any(_RESUME.fullmatch(label) for label in labels)
            and not any(_EPISODE.fullmatch(label) for label in labels))


def _resume_prompt(labels):
    """同时出现明确的上滑续看提示与推广按钮，单条字幕不能授权手势。"""
    resume = any(_RESUME.search(label) for label in labels)
    promotion = any(re.search(
        r"(?:点击进入游戏|立即下载|立即安装|立即体验|立即玩|立即查看|点击下载|了解详情|立即购买|立即抢购|^广告)$",
        label,
    ) for label in labels)
    return resume and promotion


def _ad_footer(lines):
    labels = ["".join(line.split()) for line in lines]
    return _resume_prompt(labels) or any(_COUNTDOWN.fullmatch(label) or _AD_PLAYER.fullmatch(label) for label in labels)


def _resume_size(device, ocr):
    """用新画面复核推广与续看提示，排除仍在倒计时的画面和横屏。"""
    current = device.appCurrent()
    if current.get("package") != _HONGGUO or not current.get("activity", "").endswith(".ShortSeriesActivity"):
        return None
    frame = ocr.footer(device, check_resume=True)
    if not isinstance(frame, tuple):
        return None
    footer, header, size = frame
    labels = ["".join(line.split()) for line in footer]
    if not _resume_prompt(labels):
        return None
    # 游戏广告常无可读控件，电商广告则须再次看到完整的广告和续看控件。
    controls = _player_labels(device.dumpHierarchy())
    if controls and (not _ad_controls(controls) or controls.intersection({"取消", "确认", "关闭", "允许", "拒绝"})):
        return None
    visible = controls.union(labels, ("".join(line.split()) for line in header))
    if any(_RESUME_BLOCKER.search(line) or _AD_PLAYER.fullmatch(line) for line in visible):
        return None
    after = device.appCurrent()
    if after.get("package") != _HONGGUO or after.get("activity") != current.get("activity"):
        return None
    return size


def _hongguo_sample(device, ocr=None, before=None):
    """同一包名、同一页面内取证。切换应用时立即通知宿主恢复声音。"""
    if before is None:
        before = device.appCurrent()
    if before.get("package") != _HONGGUO:
        return "left", "package"
    xml = device.dumpHierarchy()
    after = device.appCurrent()
    if after.get("package") != _HONGGUO:
        return "left", "package"
    activity = after.get("activity") or ""
    if activity != (before.get("activity") or ""):
        return "wait", "unknown"
    if _VIDEO_ACTIVITY.fullmatch(activity.rsplit(".", 1)[-1]):
        return "ad", "activity"

    labels = _player_labels(xml)
    if not labels:
        # 真机 7.4.9.32 插播时仍为 ShortSeriesActivity，XML 可能只有容器和返回按钮。
        if not ocr or activity.rsplit(".", 1)[-1] != "ShortSeriesActivity":
            return "wait", "empty"
        lines = ocr.footer(device)
        current = device.appCurrent()
        if current.get("package") != _HONGGUO:
            return "left", "package"
        if current.get("activity") != activity:
            return "wait", "unknown"
        if lines is None:
            return "wait", "unavailable"
        if _ad_footer(lines):
            return "ad", "footer"
        return "wait", "empty"
    if any(_COUNTDOWN.fullmatch(label) for label in labels):
        return "ad", "countdown"
    if any(_AD_PLAYER.fullmatch(label) for label in labels):
        return "ad", "playing"
    # 分离显示的倒计时必须有配套提示。单独的时间也可能来自正片进度条。
    if labels.intersection({"广告", "广告倒计时", "广告剩余", "跳过", "关闭广告"}):
        if any(re.fullmatch(r"\d{1,3}(?:秒|s)", label, re.I) for label in labels):
            return "ad", "countdown"
        if activity.rsplit(".", 1)[-1] == "ShortSeriesActivity" and _ad_controls(labels):
            return "ad", "controls"
        return "wait", "unknown"
    if any(_EPISODE.fullmatch(label) and label != "继续播放" for label in labels):
        return "clear", "episode"
    return "wait", "unknown"


def watch_hongguo(device, *, auto_resume=False, wait_for_app=False):
    """输出识别状态供宿主控制声音，只有显式启用 auto_resume 才允许上滑。"""
    ocr = HongguoOcr()
    try:
        _watch_hongguo(device, ocr, auto_resume, wait_for_app)
    finally:
        ocr.close()


def _watch_hongguo(device, ocr, auto_resume, wait_for_app):
    previous = None
    ready_size = None
    attempted = False
    verify_until = None
    while True:
        try:
            # 仅在首次进入前等待。即使首次采集过程中切到其他应用，也要立即结束。
            before = None
            if wait_for_app:
                before = device.appCurrent()
                if before.get("package") != _HONGGUO:
                    print("HG:wait:foreground", flush=True)
                    time.sleep(2)
                    continue
                wait_for_app = False
            state, reason = _hongguo_sample(device, ocr, before)
            confirmed = state == previous or state == "left"
            previous = state
            print("HG:{}:{}".format(state if confirmed else "wait", reason), flush=True)
            if state == "left":
                return
            if confirmed and state == "clear":
                if attempted:
                    print("HG:resume:returned", flush=True)
                attempted = False
                verify_until = None
            if verify_until is not None and time.monotonic() >= verify_until:
                print("HG:resume:pending", flush=True)
                verify_until = None

            # 先确认广告并静音，再连续两次核对可上滑提示和尺寸。每段只发一次手势。
            if auto_resume and not attempted and confirmed and reason in ("footer", "controls"):
                size = _resume_size(device, ocr)
                if size and size == ready_size:
                    attempted = True
                    width, height = size
                    x = round(width * 0.45)
                    device.swipe(x, round(height * 0.68), x, round(height * 0.18), duration=0.42)
                    print("HG:resume:swiped", flush=True)
                    verify_until = time.monotonic() + 8
                elif size:
                    print("HG:resume:checking", flush=True)
                ready_size = size
            else:
                ready_size = None
        except Exception:
            # 设备断线、XML 解析错误等异常可能含界面原文，协议只传错误类别。
            print("HG:error:read", flush=True)
            return
        time.sleep(1)

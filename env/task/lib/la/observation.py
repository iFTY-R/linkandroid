"""投屏工作区的本地控件快照与只读播放观察。"""
import re
import time
from xml.etree import ElementTree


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


def _controls(xml, package):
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
            text = attrs.get("text", "").strip()[:100]
            desc = attrs.get("content-desc", "").strip()[:100]
            resource = attrs.get("resource-id", "")[:160]
            bounds = attrs.get("bounds", "")[:64]
            key = (text, desc, resource, bounds)
            if (text or desc or resource) and key not in seen:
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

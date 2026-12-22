"""独立投屏的通用规则。规则仅含数据，设备与进程生命周期由宿主绑定。"""
import base64
from collections import Counter
from io import BytesIO
import re
import sys
import time

from .observation import _controls


_FIELDS = ("text", "description", "resourceId")
_PACKAGE = re.compile(r"android|[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+")


class _Finished(Exception):
    """向运行入口传递固定结束原因，禁止把设备异常和控件原文送入日志。"""


def _emit(event):
    print("MR:" + event, flush=True)


def _valid_text(value):
    return (isinstance(value, str) and bool(value.strip()) and len(value) <= 120
            and not re.search(r"[\0\r\n]", value))


def _in_range(value, minimum, maximum):
    return type(value) is int and minimum <= value <= maximum


def _valid_action(action):
    kind = action["type"]
    if kind == "log":
        return _valid_text(action["message"])
    if kind == "click":
        return action["field"] in _FIELDS and _valid_text(action["value"])
    if kind == "swipe":
        return action["direction"] in ("up", "down", "left", "right")
    if kind == "wait":
        return _in_range(action["ms"], 100, 5000)
    return kind == "mute"


def _valid(rule):
    """宿主校验完整配置。执行端在首个动作前复核版本、动作白名单和影响循环的参数。"""
    if rule["template"] != "custom" or type(rule["version"]) is not int or rule["version"] != 1:
        return False
    if len(rule["package"]) > 255 or not _PACKAGE.fullmatch(rule["package"]):
        return False
    if not _in_range(rule["confirmations"], 1, 5):
        return False
    trigger = rule["trigger"]
    if trigger["type"] == "interval":
        if not _in_range(trigger["seconds"], 2, 3600):
            return False
    elif trigger["type"] not in ("once", "match"):
        return False
    conditions = rule["conditions"]
    if rule["mode"] not in ("all", "any") or not isinstance(conditions, list) or len(conditions) > 8:
        return False
    for condition in conditions:
        if (condition["field"] not in (*_FIELDS, "activity")
                or condition["operator"] not in ("equals", "contains", "absent")
                or not _valid_text(condition["value"])):
            return False
    actions = rule["actions"]
    if not isinstance(actions, list) or not 1 <= len(actions) <= 8 or not all(map(_valid_action, actions)):
        return False
    kinds = [action["type"] for action in actions]
    if "mute" in kinds and (trigger["type"] != "match" or kinds.count("mute") > 1):
        return False
    return set(kinds) != {"wait"}


def _foreground(device, package, *, waiting=False):
    current = device.appCurrent()
    if not current.get("package"):
        raise _Finished("error:read")
    if current["package"] != package:
        if waiting:
            return None
        raise _Finished("left")
    if not current.get("activity"):
        raise _Finished("error:read")
    return current["activity"]


def _matching_values(condition, activity, controls):
    """执行时首个命中即可；调试时统计所有匹配项，否定条件统计被排除的精确值。"""
    field = condition["field"]
    values = [activity] if field == "activity" else (control[field] for control in controls)
    target = condition["value"]
    contains = condition["operator"] == "contains"
    return (target in value if contains else target == value for value in values)


def _matches(condition, activity, controls):
    found = any(_matching_values(condition, activity, controls))
    return not found if condition["operator"] == "absent" else found


def _sample(device, rule, activity):
    """同一轮的条件共享一次快照。空控件树和切页中的快照既不算命中，也不算解除。"""
    conditions = rule["conditions"]
    if not conditions:
        return True
    # 页面条件足以决定结果时，无需读取其他控件。any 模式下空控件树也不应吞掉有效的页面命中。
    combine = all if rule["mode"] == "all" else any
    page_match = combine(_matches(item, activity, []) for item in conditions if item["field"] == "activity")
    if rule["mode"] == "all" and not page_match:
        return False
    if rule["mode"] == "any" and page_match:
        return True
    fields = [item for item in conditions if item["field"] != "activity"]
    if not fields:
        return page_match
    controls = _controls(device.dumpHierarchy(), rule["package"], exact=True)
    if _foreground(device, rule["package"]) != activity or not controls:
        return None
    return combine(_matches(item, activity, controls) for item in fields)


def _ensure_page(device, package, activity):
    if _foreground(device, package) != activity:
        raise _Finished("error:target")


def _debug_sample(device, rule, activity, number, selected=None, *, recheck=False):
    """同一帧报告每个条件的命中数。空树的结果保留为未知，避免误判「不存在」。"""
    conditions = rule["conditions"]
    indices = range(len(conditions)) if selected is None else (selected,)
    controls = []
    if any(conditions[i]["field"] != "activity" for i in indices):
        controls = _controls(device.dumpHierarchy(), rule["package"], exact=True)
        _ensure_page(device, rule["package"], activity)

    results = []
    for i in indices:
        condition = conditions[i]
        if condition["field"] != "activity" and not controls:
            results.append((i, "unknown", 0))
            continue
        count = sum(_matching_values(condition, activity, controls))
        matched = count == 0 if condition["operator"] == "absent" else count > 0
        results.append((i, "yes" if matched else "no", count))

    # 任一模式有命中即可，全部模式有失配即可；其余情况需要可靠的每项结果。
    states = {result for _, result, _ in results}
    priority = ("no", "unknown", "yes") if rule["mode"] == "all" else ("yes", "unknown", "no")
    outcome = next((value for value in priority if value in states), "yes")
    # 暂停后额外复核不增加连续确认次数。失效时更新最后一帧证据并阻止动作。
    if not recheck or outcome != "yes":
        for i, result, count in results:
            _emit(f"condition:{i}:{result}:{count}")
        _emit(f"sample:{number}:{outcome}")
    if outcome != "yes":
        raise _Finished("miss")


def _screen_preview(device, size):
    """截图仅在内存中缩放。受限应用或尺寸不一致时，保留列表选取能力。"""
    try:
        image = device.raw().screenshot()
        if image.size != size:
            return ""
        image.thumbnail((900, 900))
        with BytesIO() as buffer:
            image.convert("RGB").save(buffer, format="JPEG", quality=80)
            return base64.b64encode(buffer.getvalue()).decode("ascii")
    except Exception:
        return ""


def read_rule_screen(device):
    """读取本机选取器快照。坐标对应原始屏幕，匹配数与执行时的唯一定位口径一致。"""
    page = device.appCurrent()
    package, activity = page.get("package"), page.get("activity")
    width, height = device.size()
    if not package or not activity or width <= 0 or height <= 0:
        raise _Finished("error:read")

    size = (width, height)
    xml = device.dumpHierarchy()
    _ensure_page(device, package, activity)
    preview = _screen_preview(device, size)
    if device.size() != size:
        raise _Finished("error:target")
    _ensure_page(device, package, activity)

    # 先按完整原值计数，避免上限以外的重复节点被误认为唯一。第 121 字用于提示字段超长。
    controls = _controls(xml, package, exact=True)
    counts = {field: Counter(item[field] for item in controls if item[field]) for field in _FIELDS}
    visible = controls[:500]
    for item in visible:
        item["counts"] = {field: counts[field][item[field]] for field in _FIELDS}
        for field in _FIELDS:
            item[field] = item[field][:121]
    return {
        "package": package, "activity": activity, "width": width, "height": height,
        "preview": preview, "controls": visible, "total": len(controls),
    }


def _click_point(device, package, activity, action):
    """在当前页重新定位，拒绝歧义、空矩形及物理屏幕以外的坐标。"""
    controls = _controls(device.dumpHierarchy(), package, exact=True)
    _ensure_page(device, package, activity)
    hits = [control for control in controls if control[action["field"]] == action["value"]]
    if len(hits) != 1:
        raise _Finished("error:target")
    bounds = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", hits[0]["bounds"])
    if not bounds:
        raise _Finished("error:target")
    left, top, right, bottom = map(int, bounds.groups())
    width, height = device.size()
    if not (0 <= left < right <= width and 0 <= top < bottom <= height):
        raise _Finished("error:target")
    return (left + right) // 2, (top + bottom) // 2


def _execute(device, rule, activity, *, debug=False, selected=None):
    package = rule["package"]
    muted = False
    actions = rule["actions"]
    indices = range(len(actions)) if selected is None else (selected,)
    for index in indices:
        action = actions[index]
        if debug:
            # 一步一许可。暂停期间用户可切换应用，收到许可后再核对页面和首步条件。
            _emit(f"ready:{index}")
            if sys.stdin.readline() not in (f"go:{index}\n", f"go:{index}\r\n"):
                raise _Finished("error:config")
            if index == 0 and selected is None:
                _ensure_page(device, package, activity)
                _debug_sample(device, rule, activity, rule["confirmations"], recheck=True)
        _ensure_page(device, package, activity)
        kind = action["type"]
        if kind == "wait":
            # 长动作链分段等待，及时发现离开应用，并为当前静音会话续期。
            remaining = action["ms"]
            while remaining:
                chunk = min(remaining, 1000)
                time.sleep(chunk / 1000)
                remaining -= chunk
                _ensure_page(device, package, activity)
                _emit("muted" if muted else "watching")
        elif kind == "mute":
            muted = True
            _emit("muted")
            if debug:
                # 让宿主完成异步音频控制后再结束本轮，单步静音也能实际听到效果。
                time.sleep(1)
                _ensure_page(device, package, activity)
        elif kind in ("click", "swipe"):
            if kind == "click":
                point = _click_point(device, package, activity, action)
                _ensure_page(device, package, activity)
            try:
                if kind == "click":
                    device.click(*point)
                else:
                    device.swipeExt(action["direction"], scale=0.5, duration=0.4)
            except Exception:
                raise _Finished("error:action") from None
        # 日志文本由宿主按序号从已校验规则取得。用户内容不能生成新的运行信号。
        _emit(f"step:{index}")
    return muted


def _watch(device, rule):
    package = rule["package"]
    trigger = rule["trigger"]
    activity = _foreground(device, package, waiting=True)
    while activity is None:
        _emit("waiting")
        time.sleep(1)
        activity = _foreground(device, package, waiting=True)

    active = muted = False
    previous = None
    count = 0
    next_run = 0
    while True:
        matched = _sample(device, rule, activity)
        # 不把两个不同页面的证据拼成一次确认。瞬时空帧也不能使同一动作重复触发。
        sample = (activity, matched)
        count = count + 1 if sample == previous else 1
        previous = sample
        confirmed = count >= rule["confirmations"]
        if matched and confirmed and not active and time.monotonic() >= next_run:
            _emit("matched")
            muted = _execute(device, rule, activity)
            if trigger["type"] == "once":
                return "done"
            if trigger["type"] == "match":
                active = True
            else:
                # 每次等动作全部结束再计时，慢设备不补发错过的触发。
                next_run = time.monotonic() + trigger["seconds"]
        elif matched is False and confirmed and active:
            active = muted = False
            _emit("clear")
        else:
            _emit("muted" if muted and matched else "watching")
        time.sleep(1)
        activity = _foreground(device, package)


def _debug_once(device, rule, mode, index):
    """试跑只检验当前前台，至多执行一轮。仅单动作模式跳过判断条件。"""
    package = rule["package"]
    activity = _foreground(device, package)
    if mode in ("check", "condition"):
        _debug_sample(device, rule, activity, 1, index)
    else:
        if mode != "action":
            for number in range(1, rule["confirmations"] + 1):
                if number > 1:
                    time.sleep(1)
                    _ensure_page(device, package, activity)
                _debug_sample(device, rule, activity, number)
        _execute(device, rule, activity, debug=True, selected=index)
    return "done"


def _run_checked(device, rule, operation, *args):
    """监听和调试共用配置校验、设备错误脱敏及唯一结束信号。"""
    try:
        if not _valid(rule):
            return _emit("error:config")
    except (KeyError, TypeError):
        return _emit("error:config")
    try:
        result = operation(device, rule, *args)
    except _Finished as reason:
        result = str(reason)
    except Exception:
        result = "error:read"
    _emit(result)


def run_rule(device, rule):
    """等待目标应用，按规则串行执行，离开应用时结束。"""
    _run_checked(device, rule, _watch)


def debug_rule(device, rule, mode, index=None):
    """只读检查、单动作、整轮试跑或分步调试。run 与 step 的放行节奏由宿主决定。"""
    if mode in ("action", "condition"):
        key = "actions" if mode == "action" else "conditions"
        items = rule.get(key) if isinstance(rule, dict) else None
        if not isinstance(items, list) or not _in_range(index, 0, len(items) - 1):
            return _emit("error:config")
    elif mode not in ("check", "run", "step") or index is not None:
        return _emit("error:config")
    _run_checked(device, rule, _debug_once, mode, index)

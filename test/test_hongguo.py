"""脱敏 XML 回放，无需 Android 设备或安装 la 的运行依赖。"""
from contextlib import redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
from io import StringIO
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

# 只加载识别器和相邻的 OCR 实现，避免执行 la.__init__ 导入 Android 设备驱动。
lib = Path(__file__).resolve().parents[1] / "env/task/lib/la"
spec = spec_from_file_location("observation", lib / "observation.py", submodule_search_locations=[str(lib)])
observation = module_from_spec(spec)
sys.modules[spec.name] = observation
spec.loader.exec_module(observation)


def frame(*labels):
    nodes = "".join(f'<node package="com.phoenix.read" text="{label}"/>' for label in labels)
    return f"<hierarchy>{nodes}</hierarchy>"


class Replay:
    """每帧两次前台查询，回放完成后切离目标应用。"""

    def __init__(self, pages, activity="PlayerActivity"):
        self.pages = iter(pages)
        foreground = {"package": "com.phoenix.read", "activity": activity}
        self.apps = iter([foreground] * (2 * len(pages)))

    def appCurrent(self):
        return next(self.apps, {"package": "other"})

    def dumpHierarchy(self):
        return next(self.pages)


def events(device):
    stream = StringIO()
    with patch.object(observation.time, "sleep"), redirect_stdout(stream):
        observation.watch_hongguo(device)
    return stream.getvalue().splitlines()


class HongguoTests(unittest.TestCase):
    def test_auto_start_waits_only_until_first_playback(self):
        device = Mock()
        other = {"package": "other"}
        player = {"package": "com.phoenix.read", "activity": "ShortSeriesActivity"}
        # 用有限的前台序列，若离开后又进入等待，下一次查询会使测试失败而非无限轮询。
        device.appCurrent.side_effect = [other, other, player, player, player, player, other]
        device.dumpHierarchy.side_effect = [frame("广告播放中"), frame("广告播放中")]
        with patch.object(observation.HongguoOcr, "footer") as read, \
                patch.object(observation.time, "sleep"), redirect_stdout(StringIO()) as stream:
            observation.watch_hongguo(device, auto_resume=True, wait_for_app=True)
        self.assertEqual(stream.getvalue().splitlines(), [
            "HG:wait:foreground", "HG:wait:foreground",
            "HG:wait:playing", "HG:ad:playing", "HG:left:package",
        ])
        self.assertEqual(device.dumpHierarchy.call_count, 2)
        read.assert_not_called()
        device.raw.assert_not_called()
        device.swipe.assert_not_called()

    def test_auto_start_exits_when_first_frame_loses_foreground(self):
        device = Mock()
        device.appCurrent.side_effect = [
            {"package": "com.phoenix.read", "activity": "ShortSeriesActivity"},
            {"package": "other"},
        ]
        device.dumpHierarchy.return_value = frame("广告播放中")
        with patch.object(observation.time, "sleep") as sleep, redirect_stdout(StringIO()) as stream:
            observation.watch_hongguo(device, wait_for_app=True)
        self.assertEqual(stream.getvalue().splitlines(), ["HG:left:package"])
        device.dumpHierarchy.assert_called_once()
        sleep.assert_not_called()

    def test_manual_start_outside_hongguo_exits_immediately(self):
        device = Mock()
        device.appCurrent.side_effect = [{"package": "other"}]
        self.assertEqual(events(device), ["HG:left:package"])
        device.appCurrent.assert_called_once()
        device.dumpHierarchy.assert_not_called()
        device.raw.assert_not_called()
        device.swipe.assert_not_called()

    def test_auto_resume_is_opt_in_and_once_per_break(self):
        ad = ("ad", "footer")
        clear = ("clear", "episode")
        sequence = [ad] * 6 + [clear, ad, ad, clear, clear] + [ad] * 3 + [("left", "package")]
        device = Mock()
        with patch.object(observation, "_hongguo_sample", side_effect=sequence), \
                patch.object(observation, "_resume_size", return_value=(1240, 2772)), \
                patch.object(observation.time, "sleep"), redirect_stdout(StringIO()) as stream:
            observation.watch_hongguo(device, auto_resume=True)
        self.assertEqual(device.swipe.call_count, 2)
        device.swipe.assert_called_with(558, 1885, 558, 499, duration=0.42)
        self.assertEqual(stream.getvalue().count("HG:resume:returned"), 1)
        with patch.object(observation, "_hongguo_sample", side_effect=sequence):
            self.assertFalse(any("resume" in line for line in events(device)))
        self.assertEqual(device.swipe.call_count, 2)

    def test_no_repeat_when_swipe_cannot_be_verified(self):
        device = Mock()
        sequence = [("ad", "footer")] * 6 + [("left", "package")]
        with patch.object(observation, "_hongguo_sample", side_effect=sequence), \
                patch.object(observation, "_resume_size", return_value=(1080, 2400)), \
                patch.object(observation.time, "sleep"), \
                patch.object(observation.time, "monotonic", side_effect=[0, 9]), \
                redirect_stdout(StringIO()) as stream:
            observation.watch_hongguo(device, auto_resume=True)
        device.swipe.assert_called_once()
        self.assertEqual(stream.getvalue().count("HG:resume:pending"), 1)
        self.assertNotIn("HG:resume:returned", stream.getvalue())

    def test_countdown_or_change_invalidates_resume(self):
        foreground = {"package": "com.phoenix.read", "activity": "player.ShortSeriesActivity"}
        device, ocr = Mock(), Mock()
        device.appCurrent.return_value = foreground
        device.dumpHierarchy.return_value = frame()
        lines = ["点击进入游戏", "上滑继续看短剧"]
        size = (1240, 2772)
        for header in [["广告剩余 3 秒"], ["5s"], ["00:12"], ["广告播放中"]]:
            ocr.footer.return_value = lines, header, size
            self.assertIsNone(observation._resume_size(device, ocr))
        for response in [None, lines, (lines[:1], [], size), (lines[1:], [], size)]:
            ocr.footer.return_value = response
            self.assertIsNone(observation._resume_size(device, ocr))
        ocr.footer.return_value = lines, [], size
        self.assertEqual(observation._resume_size(device, ocr), size)
        device.dumpHierarchy.return_value = frame("第12集")
        self.assertIsNone(observation._resume_size(device, ocr))
        device.dumpHierarchy.return_value = frame()
        device.appCurrent.side_effect = [foreground, {"package": "other"}]
        self.assertIsNone(observation._resume_size(device, ocr))

    def test_two_fresh_checks_must_agree(self):
        device = Mock()
        sequence = [("ad", "footer")] * 5 + [("left", "package")]
        sizes = [(1240, 2772), None, (1240, 2772), (1080, 2400)]
        with patch.object(observation, "_hongguo_sample", side_effect=sequence), \
                patch.object(observation, "_resume_size", side_effect=sizes), \
                patch.object(observation.time, "sleep"), redirect_stdout(StringIO()) as stream:
            observation.watch_hongguo(device, auto_resume=True)
        device.swipe.assert_not_called()
        self.assertNotIn("HG:error", stream.getvalue())

    def test_shopping_ad_with_visible_controls(self):
        # PHK110 第 36 集后实测，推广按钮只在画面中可见，广告标记和续看提示在控件中。
        foreground = {"package": "com.phoenix.read", "activity": "player.ShortSeriesActivity"}
        ad = frame("广告", "热卖", "上滑继续观看短剧", "返回")
        device = Mock()
        device.appCurrent.side_effect = [foreground] * 14 + [{"package": "other"}]
        device.dumpHierarchy.side_effect = [ad] * 5 + [frame("第37集", "选集")] * 2
        footer = ["立 即 抢 购", "^ 上 滑 继 续 观 看 短 剧"]
        with patch.object(observation.HongguoOcr, "footer", return_value=(footer, [], (1240, 2772))) as read, \
                patch.object(observation.time, "sleep"), redirect_stdout(StringIO()) as stream:
            observation.watch_hongguo(device, auto_resume=True, wait_for_app=True)
        self.assertEqual(stream.getvalue().splitlines(), [
            "HG:wait:controls", "HG:ad:controls", "HG:resume:checking", "HG:ad:controls",
            "HG:resume:swiped", "HG:wait:episode", "HG:clear:episode", "HG:resume:returned", "HG:left:package",
        ])
        self.assertEqual(read.call_count, 2)
        device.swipe.assert_called_once_with(558, 1885, 558, 499, duration=0.42)

    def test_shopping_ad_requires_matching_evidence(self):
        device, ocr = Mock(), Mock()
        prompt = "上滑继续观看短剧"
        device.appCurrent.return_value = {"package": "com.phoenix.read", "activity": "player.ShortSeriesActivity"}
        ocr.footer.return_value = ["立即抢购", prompt], [], (1240, 2772)
        for labels in [("广告",), (prompt,), ("免广告", prompt), ("广告", prompt, "第37集")]:
            device.dumpHierarchy.return_value = frame(*labels)
            self.assertNotEqual(observation._hongguo_sample(device, ocr)[0], "ad")
            self.assertIsNone(observation._resume_size(device, ocr))
        for conflict in ["取消", "5秒", "广告播放中", "选集"]:
            device.dumpHierarchy.return_value = frame("广告", prompt, conflict)
            self.assertIsNone(observation._resume_size(device, ocr))
        device.dumpHierarchy.return_value = frame("广告", prompt)
        ocr.footer.return_value = [prompt], [], (1240, 2772)
        self.assertIsNone(observation._resume_size(device, ocr))
        device.appCurrent.return_value = {"package": "com.phoenix.read", "activity": "other.PlayerActivity"}
        self.assertEqual(observation._hongguo_sample(device, ocr), ("wait", "unknown"))

    def test_real_game_ad_footer(self):
        lines = ["& 点 击 进 入 游 戏", "上 滑 继 续 看 短 剧"]
        self.assertTrue(observation._ad_footer(lines))
        self.assertFalse(observation._ad_footer(lines[:1]))
        self.assertFalse(observation._ad_footer(lines[1:]))
        self.assertFalse(observation._ad_footer(["免广告", "继续播放"]))
        self.assertFalse(observation._ad_footer(["免广告", "上滑继续看短剧"]))
        device = Replay([frame(), frame(), frame("选集"), frame("第9集")], "ShortSeriesActivity")
        foreground = {"package": "com.phoenix.read", "activity": "ShortSeriesActivity"}
        device.apps = iter([foreground] * 10)
        with patch.object(observation.HongguoOcr, "footer", return_value=lines) as read:
            self.assertEqual(events(device), [
                "HG:wait:footer", "HG:ad:footer", "HG:wait:episode", "HG:clear:episode", "HG:left:package",
            ])
            self.assertEqual(read.call_count, 2)

    def test_ocr_scope_and_foreground_recheck(self):
        device = Replay([frame()], "ShortSeriesActivity")
        with patch.object(observation.HongguoOcr, "footer", return_value=["广告播放中"]) as read:
            self.assertEqual(events(device), ["HG:left:package"])
            self.assertEqual(events(Replay([frame()])), ["HG:wait:empty", "HG:left:package"])
            self.assertEqual(read.call_count, 1)
        device = Replay([frame()], "ShortSeriesActivity")
        device.apps = iter([{"package": "com.phoenix.read", "activity": "ShortSeriesActivity"}] * 3)
        with patch.object(observation.HongguoOcr, "footer", return_value=None):
            self.assertEqual(events(device), ["HG:wait:unavailable", "HG:left:package"])

    def test_confirm_and_renew_then_restore(self):
        device = Replay([
            frame("广告播放中", "选集"), frame("5 秒后可跳过广告"), frame("广告", "4s"),
            frame(), frame("第 5 集"), frame("下一集"),
        ])
        self.assertEqual(events(device), [
            "HG:wait:playing", "HG:ad:countdown", "HG:ad:countdown",
            "HG:wait:empty", "HG:wait:episode", "HG:clear:episode", "HG:left:package",
        ])

    def test_weak_evidence_breaks_continuity(self):
        device = Replay([
            frame("正在播放广告"), frame("广告", "选集"), frame("跳过广告"),
            frame("看广告解锁下一集", "广告策划", "继续播放", "免广告", "01:20"),
            frame("广告 00:08"), frame("5s"), frame("跳过广告"),
        ])
        self.assertEqual(events(device), [
            "HG:wait:playing", "HG:wait:unknown", "HG:wait:playing",
            "HG:wait:unknown", "HG:wait:countdown", "HG:wait:unknown",
            "HG:wait:playing", "HG:left:package",
        ])

    def test_only_visible_foreground_controls(self):
        xml = """<hierarchy>
            <node package="other" text="广告中"/>
            <node package="com.phoenix.read" visible-to-user="false" text="广告中"/>
            <node editable="true"><node package="com.phoenix.read" text="跳过广告"/></node>
            <node package="com.phoenix.read" text="标题" content-desc="广告倒计时：6秒"/>
        </hierarchy>"""
        self.assertEqual(events(Replay([xml, xml])), [
            "HG:wait:countdown", "HG:ad:countdown", "HG:left:package",
        ])
        self.assertEqual(events(Replay([xml.replace("广告倒计时：6秒", "")])), [
            "HG:wait:unknown", "HG:left:package",
        ])

    def test_activity_and_foreground_change(self):
        device = Replay([frame(), frame()], "sdk.TTRewardVideoActivity")
        self.assertEqual(events(device), ["HG:wait:activity", "HG:ad:activity", "HG:left:package"])
        device = Replay([frame("广告中")])
        device.apps = iter([
            {"package": "com.phoenix.read", "activity": "PlayerActivity"},
            {"package": "com.phoenix.read", "activity": "TTRewardVideoActivity"},
        ])
        self.assertEqual(events(device), ["HG:wait:unknown", "HG:left:package"])
        device.apps = iter([{"package": "com.phoenix.read"}])
        device.pages = iter([frame("广告中")])
        self.assertEqual(events(device), ["HG:left:package"])

    def test_unavailable_device_or_invalid_xml(self):
        self.assertEqual(events(Replay([])), ["HG:left:package"])
        self.assertEqual(events(Replay(["<invalid"])), ["HG:error:read"])
        device = Replay([frame()])
        with patch.object(device, "dumpHierarchy", side_effect=RuntimeError("private data")):
            self.assertEqual(events(device), ["HG:error:read"])

    def test_observer_still_exposes_weak_labels(self):
        screen = observation.read_screen(Replay([frame("广告", "继续播放")]))
        self.assertEqual([c["signal"] for c in screen["controls"]], ["广告标记", "剧集控件"])


if __name__ == "__main__":
    unittest.main()

"""通用规则离线回放。使用有限假时钟，避免测试等待或接入手机。"""
from contextlib import redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
from io import StringIO
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

# 解析器只使用标准库，独立加载以便在无 adb 和 uiautomator2 的环境复跑。
lib = Path(__file__).resolve().parents[1] / "env/task/lib/la"
spec = spec_from_file_location("mirror_rules", lib / "mirror_rules.py", submodule_search_locations=[str(lib)])
runtime = module_from_spec(spec)
sys.modules[spec.name] = runtime
spec.loader.exec_module(runtime)

PACKAGE = "com.example.player"
PAGE = {"package": PACKAGE, "activity": "PlayerActivity"}
OTHER = {"package": "other"}
LOG = {"type": "log", "message": "MR:done"}
CLICK = {"type": "click", "field": "text", "value": "下一集"}
SWIPE = {"type": "swipe", "direction": "up"}
HIT = {"field": "text", "operator": "equals", "value": "广告"}


def rule(**params):
    return {
        "template": "custom", "version": 1, "package": PACKAGE, "trigger": {"type": "once"},
        "confirmations": 1, "mode": "all", "conditions": [], "actions": [LOG], **params,
    }


def frame(text, bounds="[40,100][160,200]"):
    return (f'<hierarchy><node package="{PACKAGE}" text="{text}" bounds="{bounds}" '
            'content-desc="播放器" resource-id="test:id/title"/></hierarchy>')


class MirrorRuleTests(unittest.TestCase):
    def setUp(self):
        self.device = Mock()
        self.device.size.return_value = (1080, 1920)
        self.device.appCurrent.return_value = PAGE
        self.device.dumpHierarchy.return_value = frame("下一集")
        self.now = 0

    def sleep(self, seconds):
        self.now += seconds
        if self.now > 50:
            raise TimeoutError("回放超时")

    def run_events(self, **params):
        self.now = 0
        with patch.object(runtime.time, "sleep", self.sleep), \
                patch.object(runtime.time, "monotonic", lambda: self.now), redirect_stdout(StringIO()) as stream:
            runtime.run_rule(self.device, rule(**params))
        self.assertLessEqual(self.now, 50)
        return stream.getvalue().splitlines()

    def debug_events(self, operation, index=None, commands="", **params):
        self.now = 0
        with patch.object(runtime.time, "sleep", self.sleep), patch.object(sys, "stdin", StringIO(commands)), \
                redirect_stdout(StringIO()) as stream:
            runtime.debug_rule(self.device, rule(**params), operation, index)
        return stream.getvalue().splitlines()

    def test_debug_check_counts_all_matches_in_one_frame_and_never_executes(self):
        self.device.dumpHierarchy.return_value = frame("下一集").replace(
            "</hierarchy>", frame("下一集预告").replace("<hierarchy>", ""))
        conditions = [
            dict(HIT, operator="contains", value="下一集"),
            dict(HIT, operator="absent", value="下一集"),
            dict(HIT, operator="absent"),
            dict(HIT, field="description", value="播放器"),
            dict(HIT, field="resourceId", value="test:id/title"),
            dict(HIT, field="activity", value=PAGE["activity"]),
        ]
        self.assertEqual(self.debug_events("check", conditions=conditions, actions=[CLICK], confirmations=3), [
            "MR:condition:0:yes:2", "MR:condition:1:no:1", "MR:condition:2:yes:0", "MR:condition:3:yes:2",
            "MR:condition:4:yes:2", "MR:condition:5:yes:1", "MR:sample:1:no", "MR:miss",
        ])
        self.device.dumpHierarchy.assert_called_once()
        self.device.click.assert_not_called()
        self.assertEqual(self.debug_events("check", mode="any"), ["MR:sample:1:yes", "MR:done"])

    def test_debug_single_condition_preserves_index_and_skips_unrelated_fields(self):
        conditions = [HIT, dict(HIT, field="activity", value=PAGE["activity"])]
        self.assertEqual(self.debug_events("condition", 1, conditions=conditions, confirmations=4), [
            "MR:condition:1:yes:1", "MR:sample:1:yes", "MR:done",
        ])
        self.device.dumpHierarchy.assert_not_called()

    def test_debug_empty_tree_is_unknown_even_for_absence(self):
        self.device.dumpHierarchy.return_value = "<hierarchy/>"
        for mode, page, outcome in (
                ("all", "Other", "no"), ("all", PAGE["activity"], "unknown"),
                ("any", "Other", "unknown"), ("any", PAGE["activity"], "yes")):
            conditions = [dict(HIT, operator="absent"), dict(HIT, field="activity", value=page)]
            events = self.debug_events("check", conditions=conditions, mode=mode)
            self.assertEqual(events[0], "MR:condition:0:unknown:0")
            self.assertEqual(events[-2:], ["MR:sample:1:" + outcome, "MR:done" if outcome == "yes" else "MR:miss"])

    def test_debug_single_action_skips_conditions_but_checks_target(self):
        params = dict(actions=[SWIPE, CLICK, SWIPE], conditions=[HIT])
        self.assertEqual(self.debug_events("action", 1, "go:1\r\n", **params), [
            "MR:ready:1", "MR:step:1", "MR:done",
        ])
        self.device.dumpHierarchy.assert_called_once()
        self.device.click.assert_called_once_with(100, 150)
        self.device.swipeExt.assert_not_called()
        self.device.appCurrent.return_value = OTHER
        self.assertEqual(self.debug_events("action", 0, "go:0\n", **params), ["MR:left"])
        self.device.swipeExt.assert_not_called()

    def test_debug_every_action_needs_new_permission(self):
        for commands in ("", "go:1\n", "go:0", "go:0 something\n"):
            self.assertEqual(self.debug_events("step", commands=commands, actions=[SWIPE]), [
                "MR:sample:1:yes", "MR:ready:0", "MR:error:config",
            ])
        self.assertEqual(self.debug_events("step", commands="go:0\ngo:0\n", actions=[LOG, SWIPE]), [
            "MR:sample:1:yes", "MR:ready:0", "MR:step:0", "MR:ready:1", "MR:error:config",
        ])
        self.device.swipeExt.assert_not_called()

    def test_debug_run_confirms_then_executes_at_most_one_round(self):
        self.device.dumpHierarchy.return_value = frame("广告")
        events = self.debug_events("run", commands="go:0\ngo:1\n", trigger={"type": "interval", "seconds": 2},
                                   confirmations=2, conditions=[HIT], actions=[{"type": "wait", "ms": 1000}, SWIPE])
        self.assertEqual(events, [
            "MR:condition:0:yes:1", "MR:sample:1:yes", "MR:condition:0:yes:1", "MR:sample:2:yes",
            "MR:ready:0", "MR:watching", "MR:step:0", "MR:ready:1", "MR:step:1", "MR:done",
        ])
        self.assertEqual(self.now, 2)
        self.assertEqual(self.device.dumpHierarchy.call_count, 3)
        self.device.swipeExt.assert_called_once()

    def test_debug_miss_before_or_after_pause_prevents_execution(self):
        params = dict(conditions=[HIT], confirmations=2, actions=[SWIPE], commands="go:0\n")
        self.device.dumpHierarchy.side_effect = [frame("广告"), frame("剧情")]
        events = self.debug_events("run", **params)
        self.assertNotIn("MR:ready:0", events)
        self.assertEqual(events[-2:], ["MR:sample:2:no", "MR:miss"])
        self.device.dumpHierarchy.side_effect = [frame("广告"), frame("广告"), frame("剧情")]
        self.assertEqual(self.debug_events("step", **params)[-4:], [
            "MR:ready:0", "MR:condition:0:no:0", "MR:sample:2:no", "MR:miss",
        ])
        self.device.swipeExt.assert_not_called()

    def test_debug_page_changes_and_device_failures_stop_at_affected_action(self):
        changed = dict(PAGE, activity="Elsewhere")
        self.device.appCurrent.side_effect = [PAGE, changed]
        self.assertEqual(self.debug_events("run", confirmations=2), ["MR:sample:1:yes", "MR:error:target"])
        self.device.appCurrent.side_effect = [PAGE, OTHER]
        self.assertEqual(self.debug_events("action", 0, "go:0\n", actions=[CLICK]), ["MR:ready:0", "MR:left"])
        self.device.appCurrent.side_effect = None
        self.device.click.side_effect = RuntimeError("private data")
        self.assertEqual(self.debug_events("step", commands="go:0\ngo:1\n", actions=[CLICK, SWIPE]),
                         ["MR:sample:1:yes", "MR:ready:0", "MR:error:action"])
        self.device.swipeExt.assert_not_called()

    def test_debug_mute_emits_signal_before_finishing(self):
        events = self.debug_events("action", 0, "go:0\n", actions=[{"type": "mute"}], trigger={"type": "match"})
        self.assertEqual(events, ["MR:ready:0", "MR:muted", "MR:step:0", "MR:done"])
        self.assertEqual(self.now, 1)

    def test_debug_invalid_mode_index_or_rule_never_reads_device(self):
        for mode, index in [("bad", None), ("condition", 0), ("action", -1), ("action", True),
                            ("action", 1), ("check", 0), ("step", 2), ("run", 1)]:
            self.assertEqual(self.debug_events(mode, index), ["MR:error:config"])
        self.assertEqual(self.debug_events("step", version=2), ["MR:error:config"])
        self.device.appCurrent.assert_not_called()

    def test_picker_scales_preview_in_memory_and_keeps_screen_coordinates(self):
        image = self.device.raw.return_value.screenshot.return_value
        image.size = self.device.size.return_value
        image.convert.return_value.save.side_effect = lambda stream, **kwargs: stream.write(b"jpeg")
        snapshot = runtime.read_rule_screen(self.device)
        image.thumbnail.assert_called_once_with((900, 900))
        image.convert.assert_called_once_with("RGB")
        self.assertEqual(image.convert.return_value.save.call_args.kwargs["format"], "JPEG")
        self.assertEqual(snapshot["preview"], "anBlZw==")
        self.assertEqual((snapshot["width"], snapshot["height"]), (1080, 1920))
        self.assertEqual(snapshot["activity"], PAGE["activity"])
        self.assertEqual(snapshot["package"], PACKAGE)
        self.assertEqual(snapshot["controls"][0]["bounds"], "[40,100][160,200]")
        self.device.click.assert_not_called()

    def test_picker_counts_full_values_and_duplicates_outside_preview(self):
        prefix = "字" * 121
        first = f'<node package="{PACKAGE}" text="跳过" content-desc="{prefix}甲" resource-id="title"/>'
        other = f'<node package="{PACKAGE}" text="继续" content-desc="{prefix}乙" resource-id="title"/>'
        self.device.dumpHierarchy.return_value = "<hierarchy>" + first + other * 499 + first + "</hierarchy>"
        snapshot = runtime.read_rule_screen(self.device)
        self.assertEqual(snapshot["total"], 501)
        self.assertEqual(len(snapshot["controls"]), 500)
        item = snapshot["controls"][0]
        self.assertEqual(item["description"], prefix)
        self.assertEqual(item["counts"], {"text": 2, "description": 2, "resourceId": 501})
        self.assertEqual(snapshot["controls"][1]["counts"]["description"], 499)

    def test_picker_filters_hidden_inputs_and_foreign_nodes_even_without_preview(self):
        self.device.dumpHierarchy.return_value = f'''<hierarchy>
            <node package="{PACKAGE}" text="可见"/>
            <node package="{PACKAGE}" text="隐藏" visible-to-user="false"/>
            <node package="{PACKAGE}" editable="true"><node package="{PACKAGE}" text="输入内容"/></node>
            <node package="other" text="可见"/>
        </hierarchy>'''
        self.device.raw.return_value.screenshot.side_effect = OSError("screenshot disabled")
        snapshot = runtime.read_rule_screen(self.device)
        self.assertEqual(snapshot["preview"], "")
        self.assertEqual(snapshot["total"], 1)
        self.assertEqual(snapshot["controls"][0]["counts"], {"text": 1, "description": 0, "resourceId": 0})

    def test_picker_empty_tree_and_incompatible_preview_dimensions(self):
        self.device.dumpHierarchy.return_value = "<hierarchy/>"
        image = self.device.raw.return_value.screenshot.return_value
        image.size = (1920, 1080)
        snapshot = runtime.read_rule_screen(self.device)
        self.assertEqual(snapshot["controls"], [])
        self.assertEqual(snapshot["total"], 0)
        self.assertEqual(snapshot["preview"], "")
        image.thumbnail.assert_not_called()

    def test_picker_rejects_foreground_or_orientation_changes(self):
        for pages in [[OTHER], [PAGE, OTHER], [PAGE, PAGE, dict(PAGE, activity="Changed")]]:
            self.device.appCurrent.side_effect = pages
            with self.assertRaises(runtime._Finished):
                runtime.read_rule_screen(self.device)
        self.device.appCurrent.side_effect = None
        self.device.size.side_effect = [(1080, 1920), (1920, 1080)]
        with self.assertRaises(runtime._Finished):
            runtime.read_rule_screen(self.device)

    def test_wait_and_once_without_tree(self):
        self.device.appCurrent.side_effect = lambda: OTHER if self.now < 2 else PAGE
        self.assertEqual(self.run_events(mode="any", confirmations=2), [
            "MR:waiting", "MR:waiting", "MR:watching", "MR:matched", "MR:step:0", "MR:done",
        ])
        self.device.dumpHierarchy.assert_not_called()

    def test_conditions_share_snapshot_and_match_exact_absence(self):
        conditions = [
            {"field": "activity", "operator": "contains", "value": "Player"},
            {"field": "description", "operator": "equals", "value": "播放器"},
            {"field": "resourceId", "operator": "contains", "value": ":id/title"},
            {"field": "text", "operator": "absent", "value": "下一"},
        ]
        self.assertEqual(self.run_events(conditions=conditions)[-1], "MR:done")
        self.device.dumpHierarchy.assert_called_once()
        self.assertEqual(self.run_events(mode="any", conditions=[HIT, conditions[1]])[-1], "MR:done")

    def test_untrusted_samples_cannot_match_absence(self):
        absent = dict(HIT, operator="absent")
        self.device.dumpHierarchy.side_effect = [
            "<hierarchy/>", frame("其他").replace(PACKAGE, "other"),
            frame("隐藏").replace("<node ", '<node editable="true" '), frame("广告"), frame("下一集"),
        ]
        self.assertEqual(self.run_events(conditions=[absent]).count("MR:watching"), 4)
        self.device.dumpHierarchy.side_effect = ["<invalid"]
        self.assertEqual(self.run_events(conditions=[absent]), ["MR:error:read"])

    def test_activity_can_decide_before_collecting_controls(self):
        activity = {"field": "activity", "operator": "equals", "value": PAGE["activity"]}
        self.assertEqual(self.run_events(mode="any", conditions=[HIT, activity])[-1], "MR:done")
        self.device.appCurrent.side_effect = [PAGE, OTHER]
        self.assertEqual(self.run_events(conditions=[HIT, dict(activity, operator="absent")]),
                         ["MR:watching", "MR:left"])
        self.device.dumpHierarchy.assert_not_called()

    def test_activity_transition_resets_confirmation(self):
        changed = dict(PAGE, activity="Changed")
        self.device.appCurrent.side_effect = [PAGE, PAGE, PAGE, changed, changed, changed, changed, changed, changed]
        self.device.dumpHierarchy.return_value = frame("广告")
        events = self.run_events(conditions=[HIT], confirmations=2)
        self.assertEqual(events[:4], ["MR:watching"] * 3 + ["MR:matched"])
        self.assertEqual(events[-1], "MR:done")

    def test_match_debounces_clear_and_only_repeats_after_reset(self):
        frames = ["广告", "广告", "广告", "正常", "广告", "正常", "正常", "广告", "广告"]
        self.device.appCurrent.side_effect = lambda: PAGE if self.now < len(frames) else OTHER
        self.device.dumpHierarchy.side_effect = list(map(frame, frames))
        events = self.run_events(trigger={"type": "match"}, conditions=[HIT], confirmations=2,
                                 actions=[{"type": "mute"}, LOG])
        self.assertEqual(events.count("MR:matched"), 2)
        self.assertEqual(events.count("MR:step:1"), 2)
        self.assertEqual(events.count("MR:muted"), 4)
        self.assertEqual(events.count("MR:clear"), 1)
        self.assertEqual(events[-1], "MR:left")

    def test_interval_measured_from_completion(self):
        self.device.appCurrent.side_effect = lambda: PAGE if self.now < 8 else OTHER
        events = self.run_events(trigger={"type": "interval", "seconds": 3},
                                 actions=[{"type": "wait", "ms": 1000}, SWIPE])
        self.assertEqual(events.count("MR:matched"), 2)
        self.assertEqual(self.device.swipeExt.call_count, 2)
        self.assertEqual(events[-1], "MR:left")

    def test_order_and_fresh_click_bounds(self):
        self.device.dumpHierarchy.side_effect = [frame("广告"), frame("下一集")]
        events = self.run_events(conditions=[HIT], actions=[LOG, CLICK, SWIPE])
        self.assertEqual(events, ["MR:matched", "MR:step:0", "MR:step:1", "MR:step:2", "MR:done"])
        self.device.click.assert_called_once_with(100, 150)
        self.device.swipeExt.assert_called_once_with("up", scale=0.5, duration=0.4)

    def test_ambiguous_offscreen_or_truncated_target_never_clicked(self):
        duplicate = frame("下一集").replace("</hierarchy>", frame("下一集").replace("<hierarchy>", ""))
        for xml in [duplicate, frame("下一集", "[2,1][3,9999]"), frame("下一集", "[3,1][3,4]"),
                    frame("下一集", "bad"), frame("下一集预告")]:
            self.device.dumpHierarchy.return_value = xml
            self.assertEqual(self.run_events(actions=[CLICK])[-1], "MR:error:target")
        self.device.dumpHierarchy.return_value = frame("字" * 101)
        self.assertEqual(self.run_events(actions=[dict(CLICK, value="字" * 100)])[-1], "MR:error:target")
        self.device.click.assert_not_called()

    def test_foreground_changes_during_read_and_before_click(self):
        self.device.appCurrent.side_effect = [PAGE, OTHER]
        self.assertEqual(self.run_events(conditions=[HIT]), ["MR:left"])
        self.device.appCurrent.side_effect = [PAGE, PAGE, PAGE, dict(PAGE, activity="Changed")]
        self.assertEqual(self.run_events(actions=[CLICK])[-1], "MR:error:target")
        self.device.click.assert_not_called()

    def test_long_wait_renews_audio_and_skips_later_actions_on_exit(self):
        self.device.appCurrent.side_effect = lambda: PAGE if self.now < 9 else OTHER
        wait = {"type": "wait", "ms": 5000}
        events = self.run_events(trigger={"type": "match"}, actions=[{"type": "mute"}, wait, wait, SWIPE])
        self.assertEqual(events.count("MR:muted"), 9)
        self.assertEqual(events[-1], "MR:left")
        self.device.swipeExt.assert_not_called()

    def test_invalid_rule_does_not_run_any_steps(self):
        for bad in [{"trigger": {"type": "interval", "seconds": 0}}, {"confirmations": True},
                    {"package": "any*"}, {"version": 2}, {"conditions": [dict(HIT, field="script")]},
                    {"actions": [LOG, {"type": "shell"}]}, {"actions": [{"type": "mute"}]},
                    {"actions": [{"type": "wait", "ms": 200}]}, {"actions": [LOG] * 9}]:
            self.assertEqual(self.run_events(**bad), ["MR:error:config"])
        self.device.appCurrent.assert_not_called()

    def test_action_exception_stops_chain_without_raw_output(self):
        self.device.click.side_effect = RuntimeError("private data")
        self.assertEqual(self.run_events(actions=[CLICK, SWIPE]), ["MR:matched", "MR:error:action"])
        self.device.swipeExt.assert_not_called()


if __name__ == "__main__":
    unittest.main()

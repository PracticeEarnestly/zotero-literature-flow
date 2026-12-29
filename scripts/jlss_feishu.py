#!/usr/bin/env python3
"""Deliver a fixed login reminder via Hermes' configured Feishu home chat."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import subprocess
import time

REMINDER = ("【P520 · 聚联】登录已失效，全文任务已保留。请在 P520 的 Zotero 打开"
            "「工具 → Literature Flow · 全文与 PDF → FullTextFlow 聚联登录」，"
            "在聚联页面完成手机验证。验证通过后任务会自动继续。请勿在飞书发送验证码。")
TEST = ("【测试 · P520 聚联提醒】这是一次 Hermes 飞书通知测试，当前无需操作。"
        "今后收到登录失效提醒时，请在 P520 的 Zotero 内完成聚联验证，任务会自动继续。"
        "请勿在飞书发送验证码。")


def send(hermes, message):
    try:
        result = subprocess.run([str(hermes), "send", "--to", "feishu", "--json", message],
                                capture_output=True, text=True, timeout=60, check=True)
        data = json.loads(result.stdout)
        return (isinstance(data, dict) and data.get("success") is True
                and not data.get("error") and not data.get("skipped"))
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def read(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}


def save(path, data):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(data), encoding="utf-8")
    temp.replace(path)


def check(signal, directory, deliver, now):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (directory / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        event = read(signal)
        incident, updated = event.get("incident"), event.get("updatedAt")
        if (event.get("version") != 1 or type(incident) is not int or type(updated) is not int
                or not 0 < incident <= updated or not 0 <= now - updated <= 40 * 60_000):
            return "idle"
        path = directory / "delivery.json"
        state = read(path)
        if state.get("incident") == incident:
            if state.get("sent"):
                return "duplicate"
            if now < state["next"]:
                return "waiting"
        else:
            state = {"incident": incident, "attempts": 0}
        state["next"] = now + min(30, 2 ** min(state["attempts"], 5)) * 60_000
        state["attempts"] += 1
        save(path, state)
        if read(signal).get("incident") != incident:
            return "resolved"
        if not deliver(REMINDER):
            return "failed"
        state["sent"] = True
        save(path, state)
        return "sent"


def check_extras(heartbeat, directory, deliver, now):
    """Opt-in local aggregate notifications. Never interpolate document or user text."""
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (directory / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        beat = read(heartbeat)
        data = beat.get("alerts")
        path = directory / "summary-delivery.json"
        if not isinstance(data, dict) or data.get("paused") is not False:
            if path.exists():
                saved = read(path)
                if saved.pop("modelSince", None) is not None:
                    save(path, saved)
            return "idle"
        stamp, active = beat.get("at"), data.get("active")
        if type(stamp) is not int or not 0 < stamp <= now or not isinstance(active, list):
            return "idle"
        saved = read(path)
        before = dict(saved)
        local = time.localtime(now / 1000)
        today = time.strftime("%Y-%m-%d", local)
        def count(key):
            n = data.get(key)
            return n if type(n) is int and 0 <= n <= 1000000 else 0

        messages = {}
        age = now - stamp
        if age >= 30 * 60_000:
            messages["alertOffline"] = "执行端已超过 30 分钟未更新，请检查 Zotero 是否运行。"
        if age < 60_000:
            if count("quota"):
                messages["alertQuota"] = f"有 {count('quota')} 篇等待聚联额度。任务已保留，请勿重复提交。"
            if count("repairs"):
                messages["alertRepair"] = (f"有 {count('repairs')} 篇 PDF 自动修复未成功。"
                                           "原任务已保留，请在执行端「全文与 PDF → PDF 健康检查」核对。")
            if count("delayed"):
                messages["alertDelayed"] = f"有 {count('delayed')} 篇文献超过 24 小时未变化，请查看统一任务中心。"
            if data.get("model") is True and "alertModel" in active:
                if now - saved.setdefault("modelSince", now) >= 15 * 60_000:
                    messages["alertModel"] = "模型服务持续异常，请检查连接。原有阅读任务已保留。"
            else:
                saved.pop("modelSince", None)
            if local.tm_hour == 20:
                messages["alertDaily"] = (f"今日未归档的任务中，{count('done')} 篇有阶段完成，"
                                           f"{count('failed')} 篇有失败，{count('quota')} 篇等待额度。")
        else:
            saved.pop("modelSince", None)
        pending = [name for name in messages if name in active and saved.get(name) != today]
        if before != saved:
            save(path, saved)
        if not pending or now < saved.get("next", 0):
            return "idle"
        latest = read(heartbeat)
        if latest.get("account") != beat.get("account") or latest.get("alerts") != data or (
                age >= 30 * 60_000 and latest.get("at") != stamp):
            return "resolved"
        saved["next"] = now + 5 * 60_000
        save(path, saved)
        if not deliver("【P520 · Literature Flow】" + " ".join(messages[name] for name in pending)):
            return "failed"
        saved.update({name: today for name in pending})
        saved.pop("next", None)
        save(path, saved)
        return "sent"


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--hermes", default="hermes")
    parser.add_argument("--state", type=Path, default=Path.home()/".local/state/literature-flow-jlss")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--test", action="store_true")
    mode.add_argument("--signal", type=Path)
    args = parser.parse_args()
    if args.test:
        outcome = "test accepted" if send(args.hermes, TEST) else "failed"
    else:
        outcome = check(args.signal, args.state, lambda msg: send(args.hermes, msg),
                        time.time_ns() // 1_000_000)
        if outcome not in ("sent", "failed"):
            extra = check_extras(args.signal.with_name("heartbeat.json"), args.state,
                                 lambda msg: send(args.hermes, msg), time.time_ns() // 1_000_000)
            if extra in ("sent", "failed"):
                outcome = extra
    if outcome in ("sent", "test accepted", "failed"):
        print("Hermes Feishu:", outcome)
    return int(outcome == "failed")


if __name__ == "__main__":
    raise SystemExit(main())

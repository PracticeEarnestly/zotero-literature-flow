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
    if outcome in ("sent", "test accepted", "failed"):
        print("Hermes Feishu:", outcome)
    return int(outcome == "failed")


if __name__ == "__main__":
    raise SystemExit(main())

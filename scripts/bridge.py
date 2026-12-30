#!/usr/bin/env python3
"""One SSH request from the paired reader. No listening socket or shell commands."""
import fcntl
import json
import os
from pathlib import Path
import re
import sys
import time


def exchange(folder, request, wait=22):
    beat = json.loads((folder / 'heartbeat.json').read_text())
    if beat['account'] != request.get('account') or not re.fullmatch(r'user:[0-9]+', beat['account']):
        return {'error': '请核对两端 Zotero 账号'}
    if 'action' not in request and beat.get('revision') and beat['revision'] == request.get('revision'):
        return dict(unchanged=True, account=beat['account'], revision=beat['revision'],
                    at=beat['at'], busy=beat.get('busy', False))
    snapshot = json.loads((folder / 'center.json').read_text())
    if snapshot.get('revision') != beat.get('revision'):
        return {'error': '队列正在更新，请刷新重试'}
    if beat['account'] != snapshot['account']:
        return {'error': '执行端账号已改变'}
    snapshot.update(at=beat['at'], busy=beat.get('busy', False))
    if 'action' not in request:
        return snapshot
    if snapshot['busy']:
        return {'error': '执行端正在处理上一次操作，请稍后刷新'}
    now = time.time() * 1000
    if any(abs(now - stamp) > 30000 for stamp in (snapshot['at'], request['at'])):
        return {'error': 'P520 状态已过期，请确认 Zotero 正在运行'}
    tokens = request['tokens']
    if (request['action'] not in ('cancel', 'retry', 'refresh', 'revalidate', 'archive', 'restore')
            or not re.fullmatch(r'[a-f0-9-]{36}', request['id'])
            or not isinstance(tokens, list) or not 1 <= len(tokens) <= 5000
            or len(set(tokens)) != len(tokens)
            or not set(tokens) <= {r['token'] for r in snapshot['rows']}):
        return {'error': '队列已变化，请刷新后重新选择'}
    with (folder / 'control.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        inbox = folder / 'control.json'
        if inbox.exists() or (folder / 'control-claimed.json').exists():
            return {'error': '上次操作尚未确认，请核对执行端'}
        temp = folder / 'request.tmp'
        temp.write_text(json.dumps(request))
        temp.replace(inbox)
        until = time.monotonic() + wait
        while time.monotonic() < until:
            time.sleep(0.25)
            receipt = folder / 'receipt.json'
            if receipt.exists():
                reply = json.loads(receipt.read_text())
                if reply.get('id') == request['id']:
                    return reply
        if (folder / 'control-claimed.json').exists():
            return {'pending': True, 'id': request['id']}
        inbox.unlink(missing_ok=True)
        return {'error': '未及时收到回执，请刷新核对，避免重复提交'}


if __name__ == '__main__':
    os.umask(0o077)
    try:
        profile = Path(Path(__file__).with_name('profile.txt').read_text().strip())
        result = exchange(profile / 'literature-flow-v1', json.loads(sys.stdin.read(500000)))
    except BlockingIOError:
        result = {'error': '另一项操作正在执行'}
    except (OSError, ValueError, KeyError, TypeError):
        result = {'error': 'P520 未提供可用的队列状态'}
    print(json.dumps(result, ensure_ascii=False))

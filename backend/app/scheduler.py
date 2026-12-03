"""后台定时任务：周期性轻量采集性能指标 + 服务清单的完整采集 + 清理超期数据。

在 FastAPI lifespan 中以 asyncio 任务启动，间隔/开关见 config。
采集本身是阻塞 SSH，放线程池执行，不占事件循环。

完整采集（服务清单）有三种触发：
1. 到期：每台最长 SNAPSHOT_INTERVAL_SEC（默认 12 小时）重采一次，兜底；
2. 有变化：轻量采集顺带带回一个"在跑什么"的指纹，变了就重采（见 _detect_changes）；
3. 失败重试：上次完整采集失败、但轻量采集显示机器在线，SNAPSHOT_RETRY_SEC 后重试。
"""
import asyncio
import json
from datetime import datetime, timedelta

from sqlalchemy import func

from . import config
from .collector import collect_many, collect_metrics_many
from .db import Metric, Server, SessionLocal, Snapshot


def _prune_old_metrics() -> int:
    """删除超过保留期的指标点，返回删除条数。"""
    cutoff = datetime.now() - timedelta(days=config.METRICS_RETAIN_DAYS)
    db = SessionLocal()
    try:
        n = db.query(Metric).filter(Metric.collected_at < cutoff).delete()
        db.commit()
        return n
    finally:
        db.close()


# ============ 服务指纹：发现"跑的东西变了" ============
# 只放内存：重启后第一轮重新记基准，期间漏掉的变化由 12 小时到期重采兜底。
_fp_base: dict[int, str] = {}  # 已经反映在快照里的指纹（启动后第一次见到的，或上次触发重采时的）
_fp_last: dict[int, str] = {}  # 上一轮采到的指纹
_fp_triggered_at: dict[int, datetime] = {}  # 上次因变化触发重采的时间


def _detect_changes(samples: dict[int, str | None], now: datetime) -> list[int]:
    """对比本轮指纹，返回需要重采服务清单的服务器 id。

    规则：和基准不同，并且和上一轮相同（连续两轮稳定）才算变化——
    服务重启到一半时端口会短暂消失，只看一轮会把"半截状态"采进快照。
    同一台两次触发之间至少隔 SNAPSHOT_CHANGE_MIN_GAP_SEC，防止个别机器反复抖动时刷屏。
    """
    due: list[int] = []
    for sid, fp in samples.items():
        if not fp:  # 这轮没采到（离线 / 对方没有 md5sum）：不动基准
            continue
        prev = _fp_last.get(sid)
        _fp_last[sid] = fp
        base = _fp_base.get(sid)
        if base is None:
            _fp_base[sid] = fp
            continue
        if fp == base or fp != prev:
            continue
        last = _fp_triggered_at.get(sid)
        if last and (now - last).total_seconds() < config.SNAPSHOT_CHANGE_MIN_GAP_SEC:
            continue  # 基准不更新，间隔过了之后仍然不同就会触发
        _fp_base[sid] = fp
        _fp_triggered_at[sid] = now
        due.append(sid)
    return due


def _collect_round() -> None:
    """采集全部服务器一轮指标，随后清理超期数据（同步，供线程池调用）。"""
    db = SessionLocal()
    try:
        ids = [s.id for s in db.query(Server.id).all()]
    finally:
        db.close()
    if ids:
        metrics = collect_metrics_many(ids)
        if config.SNAPSHOT_ENABLED and config.SNAPSHOT_ON_CHANGE:
            samples = {m.server_id: getattr(m, "fingerprint", None) for m in metrics}
            changed = _detect_changes(samples, datetime.now())
            if changed:
                print(f"[snapshot] 服务有变化，重采 {len(changed)} 台: {changed}")
                collect_many(changed)
    _prune_old_metrics()


def _first_delay(interval: int) -> float:
    """启动后第一轮等多久：接着上一轮的节拍走，而不是固定再等一个完整间隔。

    每次发版都会重启进程，固定等一个间隔的话趋势图上每次发版都会多出一段空白。
    最少等 15 秒，让应用先启动完。
    """
    db = SessionLocal()
    try:
        last = db.query(func.max(Metric.collected_at)).scalar()
    finally:
        db.close()
    if last is None:
        return 15
    elapsed = (datetime.now() - last).total_seconds()
    return min(max(interval - elapsed, 15), interval)


async def metrics_loop() -> None:
    """周期采集循环，按固定节拍走（不把每轮采集的耗时累加进间隔）。"""
    interval = max(config.METRICS_INTERVAL_SEC, 30)
    loop = asyncio.get_running_loop()
    try:
        delay = await loop.run_in_executor(None, _first_delay, interval)
    except asyncio.CancelledError:
        return
    except Exception as e:
        print(f"[metrics] 读取上次采集时间失败，按完整间隔开始: {e}")
        delay = interval
    next_at = loop.time() + delay
    while True:
        try:
            await asyncio.sleep(max(0.0, next_at - loop.time()))
            next_at += interval
            if next_at < loop.time():  # 这一轮拖过了整整一个间隔：不补跑，从现在重新计
                next_at = loop.time() + interval
            await loop.run_in_executor(None, _collect_round)
        except asyncio.CancelledError:
            break
        except Exception as e:  # 单轮异常不终止循环
            print(f"[metrics] 采集轮次失败: {e}")


# ============ 服务清单：定时完整采集 ============

_SNAPSHOT_CHECK_SEC = 600  # 每 10 分钟检查一次有没有到期的服务器


def _reachable(db, server_id: int, now: datetime) -> bool:
    """最近一轮轻量采集是否显示这台机器在线（没有新鲜的指标点时返回 False）。"""
    m = (
        db.query(Metric.status, Metric.collected_at)
        .filter(Metric.server_id == server_id)
        .order_by(Metric.id.desc())
        .first()
    )
    fresh = timedelta(seconds=max(config.METRICS_INTERVAL_SEC, 30) * 3)
    return bool(m and m.status == "online" and now - m.collected_at < fresh)


def _prune_old_snapshots(db) -> None:
    """按保留期清理快照，但每台最近一份成功的快照永远保留。

    长期离线的机器，卡片和服务清单靠的就是那一份；按日期一刀切会把它删掉。
    """
    if config.SNAPSHOT_RETAIN_DAYS <= 0:
        return
    old = datetime.now() - timedelta(days=config.SNAPSHOT_RETAIN_DAYS)
    keep = [
        row[0] for row in
        db.query(func.max(Snapshot.id)).filter(Snapshot.status == "online").group_by(Snapshot.server_id)
    ]
    q = db.query(Snapshot).filter(Snapshot.collected_at < old)
    if keep:
        q = q.filter(Snapshot.id.notin_(keep))
    q.delete(synchronize_session=False)
    db.commit()


def _snapshot_round() -> int:
    """对快照已到期（或还没有服务清单、或上次失败该重试）的服务器做一次完整采集，返回采集台数。"""
    now = datetime.now()
    cutoff = now - timedelta(seconds=max(config.SNAPSHOT_INTERVAL_SEC, 600))
    retry_cutoff = now - timedelta(seconds=max(config.SNAPSHOT_RETRY_SEC, 600))
    due: list[int] = []
    db = SessionLocal()
    try:
        for (sid,) in db.query(Server.id).all():
            last = (
                db.query(Snapshot.collected_at, Snapshot.status, Snapshot.summary_json)
                .filter(Snapshot.server_id == sid)
                .order_by(Snapshot.collected_at.desc())
                .first()
            )
            if last is None or last.collected_at < cutoff:
                due.append(sid)
            elif last.status == "online":
                if "services" not in json.loads(last.summary_json or "{}"):
                    due.append(sid)  # 升级前的老快照，没有服务清单
            elif last.collected_at < retry_cutoff and _reachable(db, sid, now):
                # 上次完整采集失败，但轻量采集说机器在线：多半是偶发超时，不必等满 12 小时。
                # 机器确实离线时不重试——轻量采集已经在盯着了，重试只会堆失败记录
                due.append(sid)
        _prune_old_snapshots(db)
    finally:
        db.close()
    if due:
        collect_many(due)
    return len(due)


async def snapshot_loop() -> None:
    """周期完整采集循环。启动 1 分钟后跑首轮，之后每 10 分钟检查到期的服务器。"""
    delay = 60
    while True:
        try:
            await asyncio.sleep(delay)
            delay = _SNAPSHOT_CHECK_SEC
            loop = asyncio.get_running_loop()
            await loop.run_in_executor(None, _snapshot_round)
        except asyncio.CancelledError:
            break
        except Exception as e:  # 单轮异常不终止循环
            print(f"[snapshot] 采集轮次失败: {e}")

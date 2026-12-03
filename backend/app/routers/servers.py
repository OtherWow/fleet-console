"""服务器 CRUD / 采集 / 快照 / 备注。"""
import json
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import service_ops
from ..auth import enforce_endpoint
from ..collector import collect_many, collect_one
from ..crypto import encrypt
from ..db import Metric, Server, ServiceOpLog, Snapshot, User, get_db
from ..models import (
    MetricPoint, NoteUpdate, ServerCreate, ServerResp, ServerUpdate,
    ServiceActionReq, ServiceLogsReq, ServiceOpLogResp, SnapshotDetailResp, SnapshotResp,
)

# 趋势时间范围 → 小时数
_RANGE_HOURS = {"1h": 1, "6h": 6, "24h": 24, "7d": 24 * 7}

router = APIRouter(
    prefix="/api/servers", tags=["servers"],
    dependencies=[Depends(enforce_endpoint)],
)


def _use_last_online_summary(db: Session, resp: ServerResp) -> None:
    """最近一次采集失败时，摘要改用上一份成功快照的。

    失败的快照摘要是空的；一次偶发的 SSH 超时不该让卡片上的系统信息和服务清单
    消失到下次采集（定时采集 12 小时一轮）。状态和采集时间仍然反映最近这一次。
    """
    row = (
        db.query(Snapshot.summary_json, Snapshot.collected_at)
        .filter(Snapshot.server_id == resp.id, Snapshot.status == "online")
        .order_by(Snapshot.collected_at.desc())
        .first()
    )
    if row:
        resp.last_summary = json.loads(row.summary_json or "{}")
        resp.last_summary_at = row.collected_at


def _to_resp(db: Session, server: Server) -> ServerResp:
    resp = ServerResp.model_validate(server)
    last = (
        db.query(Snapshot)
        .filter(Snapshot.server_id == server.id)
        .order_by(Snapshot.collected_at.desc())
        .first()
    )
    if last:
        resp.last_status = last.status
        resp.last_collected_at = last.collected_at
        resp.last_summary = json.loads(last.summary_json or "{}")
        resp.last_summary_at = last.collected_at
        if last.status != "online":
            _use_last_online_summary(db, resp)
    latest_metric = (
        db.query(Metric)
        .filter(Metric.server_id == server.id)
        .order_by(Metric.collected_at.desc())
        .first()
    )
    if latest_metric:
        resp.last_metric = MetricPoint.model_validate(latest_metric)
    return resp


def _list_resp(db: Session) -> list[ServerResp]:
    """服务器列表：固定 3 条 SQL 取全部服务器 + 各自最新快照摘要 + 最新时序点。

    不能用 _to_resp 逐台查（每台 2 条 SQL，且会把几十 KB 的 raw_json 一起读出来），
    数据库不在本机时往返延迟会被放大成几秒。
    """
    servers = db.query(Server).order_by(Server.id).all()
    if not servers:
        return []

    last_snap_ids = db.query(func.max(Snapshot.id)).group_by(Snapshot.server_id)
    snaps = {
        row.server_id: row
        for row in db.query(
            Snapshot.server_id, Snapshot.status, Snapshot.collected_at, Snapshot.summary_json,
        ).filter(Snapshot.id.in_(last_snap_ids))
    }
    last_metric_ids = db.query(func.max(Metric.id)).group_by(Metric.server_id)
    metrics = {m.server_id: m for m in db.query(Metric).filter(Metric.id.in_(last_metric_ids))}

    out = []
    for server in servers:
        resp = ServerResp.model_validate(server)
        snap = snaps.get(server.id)
        if snap:
            resp.last_status = snap.status
            resp.last_collected_at = snap.collected_at
            resp.last_summary = json.loads(snap.summary_json or "{}")
            resp.last_summary_at = snap.collected_at
            if snap.status != "online":
                _use_last_online_summary(db, resp)
        metric = metrics.get(server.id)
        if metric:
            resp.last_metric = MetricPoint.model_validate(metric)
        out.append(resp)
    return out


def _snap_resp(snap: Snapshot, with_raw: bool = False):
    data = dict(
        id=snap.id, server_id=snap.server_id, collected_at=snap.collected_at,
        status=snap.status, summary=json.loads(snap.summary_json or "{}"),
        error=snap.error or "",
    )
    if with_raw:
        data["raw"] = json.loads(snap.raw_json or "{}")
        return SnapshotDetailResp(**data)
    return SnapshotResp(**data)


# ---------- 查看（viewer 及以上） ----------
@router.get("", response_model=list[ServerResp])
def list_servers(db: Session = Depends(get_db)):
    return _list_resp(db)


@router.get("/{server_id}", response_model=ServerResp)
def get_server(server_id: int, db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "服务器不存在")
    return _to_resp(db, server)


@router.get("/{server_id}/metrics", response_model=list[MetricPoint])
def list_metrics(server_id: int, range: str = "24h", db: Session = Depends(get_db)):
    """按时间范围返回性能趋势点（升序，供前端画折线）。"""
    hours = _RANGE_HOURS.get(range, 24)
    since = datetime.now() - timedelta(hours=hours)
    return (
        db.query(Metric)
        .filter(Metric.server_id == server_id, Metric.collected_at >= since)
        .order_by(Metric.collected_at.asc())
        .all()
    )


@router.get("/{server_id}/snapshots", response_model=list[SnapshotResp])
def list_snapshots(server_id: int, limit: int = 30, db: Session = Depends(get_db)):
    snaps = (
        db.query(Snapshot)
        .filter(Snapshot.server_id == server_id)
        .order_by(Snapshot.collected_at.desc())
        .limit(min(limit, 200))
        .all()
    )
    return [_snap_resp(s) for s in snaps]


@router.get("/{server_id}/snapshots/{snap_id}", response_model=SnapshotDetailResp)
def get_snapshot(server_id: int, snap_id: int, db: Session = Depends(get_db)):
    snap = db.get(Snapshot, snap_id)
    if snap is None or snap.server_id != server_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "快照不存在")
    return _snap_resp(snap, with_raw=True)


# ---------- 采集 / 备注（operator 及以上） ----------
@router.post("/{server_id}/collect", response_model=SnapshotResp)
def collect(server_id: int, db: Session = Depends(get_db)):
    if db.get(Server, server_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "服务器不存在")
    return _snap_resp(collect_one(server_id))


@router.post("/collect-all", response_model=list[SnapshotResp])
def collect_all(db: Session = Depends(get_db)):
    ids = [s.id for s in db.query(Server.id).all()]
    if not ids:
        return []
    return [_snap_resp(s) for s in collect_many(ids)]


@router.put("/{server_id}/note", response_model=ServerResp)
def update_note(server_id: int, req: NoteUpdate, db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "服务器不存在")
    if req.note is not None:
        server.note = req.note
    if req.tags is not None:
        server.tags = req.tags
    db.add(server)
    db.commit()
    db.refresh(server)
    return _to_resp(db, server)


# ---------- 服务运维：日志 / 重启 / 停止 / 启动（见 service_ops.py） ----------
def _resolve_service(db: Session, server_id: int, kind: str, name: str, unit: str) -> tuple[Server, dict]:
    server = db.get(Server, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "服务器不存在")
    try:
        svc = service_ops.find_service(db, server_id, kind, name, unit)
        service_ops.target_of(svc)  # 提前校验运行方式和名称
    except service_ops.ServiceOpError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e))
    return server, svc


@router.post("/{server_id}/services/logs")
def service_logs(server_id: int, req: ServiceLogsReq, db: Session = Depends(get_db)):
    server, svc = _resolve_service(db, server_id, req.kind, req.name, req.unit)
    try:
        return {"output": service_ops.fetch_logs(server, svc, req.lines)}
    except Exception as e:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"读取日志失败: {e}")


@router.post("/{server_id}/services/action")
def service_action(
    server_id: int, req: ServiceActionReq,
    db: Session = Depends(get_db), user: User = Depends(enforce_endpoint),
):
    if req.action not in service_ops.ACTIONS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "不支持的操作")
    server, svc = _resolve_service(db, server_id, req.kind, req.name, req.unit)
    try:
        result = service_ops.do_action(server, svc, req.action)
    except Exception as e:  # 连不上、超时：也记一笔，方便事后对账
        result = {"ok": False, "exit_code": -1, "state": "", "output": f"执行失败: {e}"}
    db.add(ServiceOpLog(
        server_id=server.id, server_name=server.name, username=user.username,
        kind=svc["kind"], service=svc.get("unit") or svc["name"], action=req.action,
        ok=result["ok"], state=result["state"][:64], output=result["output"][-4000:],
    ))
    db.commit()
    return result


@router.get("/{server_id}/services/ops", response_model=list[ServiceOpLogResp])
def service_op_logs(server_id: int, limit: int = 50, db: Session = Depends(get_db)):
    return (
        db.query(ServiceOpLog)
        .filter(ServiceOpLog.server_id == server_id)
        .order_by(ServiceOpLog.id.desc())
        .limit(min(limit, 200))
        .all()
    )


# ---------- 增删改（仅 admin） ----------
@router.post("", response_model=ServerResp)
def create_server(req: ServerCreate, db: Session = Depends(get_db)):
    server = Server(
        name=req.name, host=req.host, port=req.port,
        provider=req.provider, region=req.region,
        username=req.username, auth_type=req.auth_type,
        secret_enc=encrypt(req.secret),
        tags=req.tags, note=req.note,
    )
    db.add(server)
    db.commit()
    db.refresh(server)
    return _to_resp(db, server)


@router.put("/{server_id}", response_model=ServerResp)
def update_server(server_id: int, req: ServerUpdate, db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "服务器不存在")
    for field in ("name", "host", "provider", "region", "port", "username", "auth_type", "tags", "note"):
        value = getattr(req, field)
        if value is not None:
            setattr(server, field, value)
    if req.secret:
        server.secret_enc = encrypt(req.secret)
    db.add(server)
    db.commit()
    db.refresh(server)
    return _to_resp(db, server)


@router.delete("/{server_id}")
def delete_server(server_id: int, db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if server is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "服务器不存在")
    db.query(Snapshot).filter(Snapshot.server_id == server_id).delete()
    db.delete(server)
    db.commit()
    return {"ok": True}

"""服务识别：从采集原文推断"这台机器上跑着什么"。

输入是 collector 的 raw（各命令输出原文），输出结构化服务清单，写进快照 summary，
供总览卡片 / 服务分布页直接展示，替代手写备注。

识别来源（互相去重）：
- docker 容器（含 compose 项目名/目录）
- 监听端口的进程（ss），配合 procs 段拿到工作目录 / git 仓库 / 所属 systemd 单元
- 不监听端口的应用：非系统自带的 systemd 单元、解释器类进程（python/node/java…）、pm2 应用

老快照没有 procs 段，退化为只按进程名 + 端口识别。
"""
import json
import re

# systemd 单元：系统自带/云厂商代理，不算"部署的服务"
_BASE_UNIT_RE = re.compile(
    r"^(ssh|sshd|cron|crond|dbus|dbus-broker|rsyslog|chrony|chronyd|ntpsec|ntp|acpid|iscsid|"
    r"polkit|udisks2|upower|fwupd|ModemManager|multipathd|networkd-dispatcher|"
    r"unattended-upgrades|tat_agent|containerd|docker|snapd|irqbalance|atd|"
    r"qemu-guest-agent|amazon-ssm-agent|packagekit|accounts-daemon|thermald|"
    r"NetworkManager|wpa_supplicant|auditd|tuned|firewalld|ufw|fail2ban|rpcbind|"
    r"exim4|postfix|lvm2-.*|cloud-.*|snap\..*|systemd-.*|getty@.*|serial-getty@.*|"
    r"user@.*|YDService|YDLive|barad_agent|sgagent|hibinit-agent|osqueryd)\.service$"
)

# 监听进程：系统自带，不展示
_BASE_COMM = {
    "sshd", "systemd", "systemd-resolve", "systemd-resolved", "containerd", "dockerd",
    "docker-proxy", "chronyd", "rpcbind", "exim4", "master", "cupsd", "dnsmasq",
    "tat_agent", "ntpd", "rpc.statd", "avahi-daemon",
}

# 通用解释器/运行时：进程名没有信息量，要用目录/仓库/脚本名来命名
_GENERIC_COMM_RE = re.compile(
    r"^(python[\d.]*|node|nodejs|java|bun|deno|ruby|php[\d.]*|php-fpm[\d.]*|gunicorn|"
    r"uvicorn|celery|dotnet|sh|bash|perl|main|app|server)$"
)

# 常见基础设施：进程名 → 展示名
_INFRA = {
    "redis-server": "Redis", "redis-sentinel": "Redis Sentinel",
    "mysqld": "MySQL", "mariadbd": "MariaDB", "postgres": "PostgreSQL",
    "mongod": "MongoDB", "nginx": "Nginx", "caddy": "Caddy", "haproxy": "HAProxy",
    "apache2": "Apache", "httpd": "Apache", "clickhouse-serv": "ClickHouse",
    "node_exporter": "node_exporter", "redis_exporter": "redis_exporter",
    "prometheus": "Prometheus", "grafana": "Grafana", "grafana-server": "Grafana",
    "loki": "Loki", "promtail": "Promtail", "etcd": "etcd", "memcached": "Memcached",
    "rabbitmq-server": "RabbitMQ", "beam.smp": "RabbitMQ", "minio": "MinIO",
    "x-ui": "x-ui", "xray": "Xray", "xray-linux-amd6": "Xray", "v2ray": "V2Ray",
    "tinyproxy": "tinyproxy", "microsocks": "microsocks", "squid": "Squid",
    "frps": "frps", "frpc": "frpc", "sing-box": "sing-box",
    "netdata": "netdata", "otel-plugin": "netdata",
}

# docker 镜像名（去掉仓库前缀和 tag 后）命中这些就算基础设施
_INFRA_IMAGE_RE = re.compile(
    r"^(redis|mysql|mariadb|postgres|mongo|nginx|caddy|traefik|haproxy|grafana|loki|"
    r"promtail|prometheus|node-exporter|cadvisor|memcached|rabbitmq|minio|etcd|"
    r"clickhouse-server|elasticsearch|kibana|portainer|watchtower)$"
)

_SECRET_ARG_RE = re.compile(
    r"((?:pass(?:word|wd)?|secret|token|api[-_]?key|private[-_]?key|requirepass|masterauth|auth)"
    r"[=:\s]+)\S+", re.I,
)
_URL_CRED_RE = re.compile(r"(://)[^/@\s]+@")


def _redact(text: str) -> str:
    """命令行/地址里的口令打码，避免凭据进摘要。"""
    text = _URL_CRED_RE.sub(r"\1***@", text)
    return _SECRET_ARG_RE.sub(r"\1***", text)


def _repo_name(url: str) -> str:
    """git 远端地址 → owner/repo（展示用，去掉凭据和 .git）。"""
    url = _URL_CRED_RE.sub(r"\1", url.strip())
    url = re.sub(r"\.git$", "", url)
    m = re.search(r"[:/]([^/:]+/[^/]+)$", url)
    return m.group(1) if m else url


def _parse_listen(ports_text: str) -> dict[int, dict]:
    """ss -tlnp 原文 → {pid: {comm, ports:set, public:bool}}。"""
    by_pid: dict[int, dict] = {}
    for line in ports_text.splitlines():
        if not line.startswith("LISTEN"):
            continue
        cols = line.split()
        if len(cols) < 5:
            continue
        local = cols[3]
        addr, _, port = local.rpartition(":")
        if not port.isdigit():
            continue
        # [::ffff:127.0.0.1]（Java 等双栈监听本机时的写法）也是回环地址
        host = addr.strip("[]").lower()
        if host.startswith("::ffff:"):
            host = host[len("::ffff:"):]
        public = not (host.startswith("127.") or host.split("%")[0] == "::1")
        # 同端口多进程（nginx master/worker）归到 pid 最小的那个（通常是 master）
        users = re.findall(r'\("([^"]+)",pid=(\d+)', line)
        if not users:
            continue
        comm, pid = min(((c, int(p)) for c, p in users), key=lambda x: x[1])
        ent = by_pid.setdefault(pid, {"comm": comm, "ports": set(), "public": False})
        ent["ports"].add(int(port))
        ent["public"] = ent["public"] or public
    return by_pid


def _parse_procs(procs_text: str) -> dict[int, dict]:
    """procs 段：pid|comm|unit|incontainer|cwd|repo|cmdline。"""
    out: dict[int, dict] = {}
    for line in procs_text.splitlines():
        parts = line.split("|", 6)
        if len(parts) < 7 or not parts[0].isdigit():
            continue
        out[int(parts[0])] = {
            "comm": parts[1], "unit": parts[2], "in_container": parts[3] not in ("", "0"),
            "cwd": parts[4], "repo": parts[5], "cmd": parts[6].strip(),
        }
    return out


def _parse_docker(docker_text: str) -> list[dict]:
    """docker ps 原文 → 容器服务。列：名称 镜像 状态 端口 [compose项目] [compose目录]。"""
    out = []
    if "__NO_DOCKER__" in docker_text:
        return out
    for line in docker_text.splitlines():
        cols = line.split("\t")
        if len(cols) < 3 or not cols[0].strip():
            continue
        name, image, status = cols[0].strip(), cols[1].strip(), cols[2].strip()
        ports_col = cols[3] if len(cols) > 3 else ""
        project = cols[4].strip() if len(cols) > 4 else ""
        workdir = cols[5].strip() if len(cols) > 5 else ""
        # 端口可能是一段（0.0.0.0:8000-8010->8000-8010/tcp），取起始端口
        host_ports = sorted({int(p) for p in re.findall(r":(\d+)(?:-\d+)?->", ports_col)})
        public = bool(re.search(r"(0\.0\.0\.0|\[::\]|:::)\s*:\d+(?:-\d+)?->", ports_col))
        base = image.rsplit("/", 1)[-1].split(":")[0].split("@")[0]
        out.append({
            "name": name,
            "kind": "docker",
            "role": "infra" if _INFRA_IMAGE_RE.match(base) else "app",
            "ports": host_ports,
            "public": public,
            "running": status.startswith("Up"),
            "status": status,
            "detail": image,
            "project": project,
            "dir": workdir,
        })
    return out


# 不能当项目名的目录
_GENERIC_DIRS = {"", "root", "home", "tmp", "usr", "opt", "var", "bin", "sbin", "lib", "local",
                 "src", "dist", "build", "app", "server", "www", "srv", "etc", "node_modules", ".bin"}


def _script_hint(cmd: str) -> str:
    """从命令行里找一个能当名字的脚本/模块。

    /root/buzz_scheduler/scheduler_main.py → buzz_scheduler（脚本所在的项目目录）；
    bot.py → bot；app.main:app → app.main:app。
    """
    for tok in cmd.split()[1:]:
        if tok.startswith("-"):
            continue
        if re.search(r"\.(py|js|mjs|cjs|ts|jar|php|rb|sh)$", tok):
            parts = tok.split("/")
            if tok.startswith("/") and "node_modules" not in parts:
                for d in reversed(parts[:-1]):
                    if d not in _GENERIC_DIRS and not (len(parts) > 2 and parts[1] == "home" and d == parts[2]):
                        return d
            return re.sub(r"\.(py|js|mjs|cjs|ts|jar|php|rb|sh)$", "", parts[-1])
        if ":" in tok and "/" not in tok:
            return tok
    return ""


def _name_process(comm: str, info: dict | None, pm2_name: str = "") -> tuple[str, str]:
    """给进程起名，返回 (名称, 角色 infra|app)。"""
    if comm in _INFRA:
        return _INFRA[comm], "infra"
    if pm2_name:
        return pm2_name, "app"
    if info:
        unit = info["unit"]
        generic = bool(_GENERIC_COMM_RE.match(comm))
        # 单元名比仓库名更具体（同一仓库可能起多个单元，如 web + collector）
        if unit and not unit.startswith("user@") and not _BASE_UNIT_RE.match(unit):
            return unit[:-len(".service")], "app"
        if info["repo"]:
            return _repo_name(info["repo"]).rsplit("/", 1)[-1], "app"
        cwd = info["cwd"].rstrip("/")
        base = cwd.rsplit("/", 1)[-1]
        # /home/<user> 本身不算项目目录
        if generic and base not in _GENERIC_DIRS and not re.fullmatch(r"/home/[^/]+", cwd):
            return base, "app"
        if generic:
            hint = _script_hint(info["cmd"])
            if hint:
                return hint, "app"
    return comm, "app"


def _parse_pm2(text: str) -> dict[int, dict]:
    """pm2 jlist → {pid: {name, cwd, status}}。没装 pm2 / 输出不是 JSON 时返回空。"""
    start = text.find("[")
    if start < 0:
        return {}
    try:
        items = json.loads(text[start:])
    except Exception:
        return {}
    out = {}
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict):
            continue
        env = it.get("pm2_env") or {}
        out[int(it.get("pid") or 0) or -len(out) - 1] = {
            "name": str(it.get("name") or ""),
            "cwd": str(env.get("pm_cwd") or ""),
            "status": str(env.get("status") or ""),
        }
    return out


def sanitize_pm2(text: str) -> str:
    """pm2 jlist 原文带着每个应用的完整环境变量（可能含密钥），落库前只留必要字段。"""
    items = [
        {"name": v["name"], "pid": pid if pid > 0 else 0,
         "pm2_env": {"pm_cwd": v["cwd"], "status": v["status"]}}
        for pid, v in _parse_pm2(text).items()
    ]
    return json.dumps(items, ensure_ascii=False) if items else ""


def _parse_domains(sites_text: str) -> list[str]:
    """nginx -T / Caddyfile 里的站点域名。"""
    out: list[str] = []
    for line in sites_text.splitlines():
        line = line.strip().rstrip(";{").strip()
        toks = line.split()
        if not toks:
            continue
        if toks[0] == "server_name":
            cands = toks[1:]
        else:  # Caddyfile 站点行：a.com, b.com
            cands = [t.strip(",") for t in toks]
        for c in cands:
            c = re.sub(r"^https?://", "", c).split(":")[0]
            if re.fullmatch(r"(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}", c, re.I) and c not in out:
                out.append(c)
    return out[:30]


def discover(raw: dict) -> dict:
    """返回 {"services": [...], "domains": [...]}。"""
    listen = _parse_listen(raw.get("ports", ""))
    procs = _parse_procs(raw.get("procs", ""))
    pm2 = _parse_pm2(raw.get("pm2", ""))
    services: list[dict] = _parse_docker(raw.get("docker", ""))

    # ---- 宿主机进程（监听端口的 + procs 段里额外抓到的解释器/单元主进程）----
    merged: dict[tuple, dict] = {}
    seen_units: set[str] = set()
    for pid in list(listen) + [p for p in procs if p not in listen]:
        info = procs.get(pid)
        lst = listen.get(pid)
        comm = (lst or info)["comm"]
        if info and info["unit"]:
            seen_units.add(info["unit"])
        if comm in _BASE_COMM or (info and info["in_container"]):
            continue
        unit = info["unit"] if info else ""
        if unit and _BASE_UNIT_RE.match(unit) and not lst:
            continue  # 系统单元的主进程，且不监听端口
        if not lst and not info:
            continue
        pm = pm2.get(pid)
        if unit.startswith("pm2-") and not pm and not lst:
            continue  # pm2 守护进程本身（pm2-<user>.service），它管理的应用在 pm2 清单里
        name, role = _name_process(comm, info, pm["name"] if pm else "")
        if not lst and role == "app" and name == comm and not unit:
            # 不监听、没单元、也起不出名字的杂进程，丢弃
            if not _GENERIC_COMM_RE.match(comm):
                continue
        if pm:
            kind = "pm2"
        elif unit and not unit.startswith("user@"):
            kind = "systemd"
        else:
            kind = "process"
        cwd = info["cwd"] if info else ""
        key = (name, kind, unit, cwd)
        svc = merged.get(key)
        if svc is None:
            svc = merged[key] = {
                "name": name, "kind": kind, "role": role,
                "ports": set(), "public": False, "running": True,
                "detail": _redact(info["cmd"])[:160] if info and info["cmd"] else comm,
                "dir": cwd if cwd not in ("", "/") else "",
                "repo": _repo_name(info["repo"]) if info and info["repo"] else "",
                "unit": unit if kind == "systemd" else "",
            }
        if lst:
            svc["ports"] |= lst["ports"]
            svc["public"] = svc["public"] or lst["public"]

    for svc in merged.values():
        svc["ports"] = sorted(svc["ports"])
        services.append(svc)

    # ---- pm2 里停掉的 / 没被上面覆盖到的应用 ----
    have = {(s["name"], s["kind"]) for s in services}
    for pm in pm2.values():
        if pm["name"] and (pm["name"], "pm2") not in have:
            services.append({
                "name": pm["name"], "kind": "pm2", "role": "app", "ports": [],
                "public": False, "running": pm["status"] == "online",
                "status": pm["status"], "detail": "", "dir": pm["cwd"],
            })
            have.add((pm["name"], "pm2"))  # cluster 多实例同名，只列一次

    # ---- 运行中的非系统 systemd 单元，但上面没对应到进程（老快照/无 procs 段）----
    named_units = {s.get("unit") for s in services}
    lower_names = {s["name"].lower() for s in services}
    lower_comms = {v["comm"].lower() for v in listen.values()}
    for line in raw.get("services", "").splitlines():
        cols = line.split()
        if not cols:
            continue
        unit = cols[0] if cols[0].endswith(".service") else (cols[1] if len(cols) > 1 else "")
        if not unit.endswith(".service") or _BASE_UNIT_RE.match(unit):
            continue
        if unit in named_units or unit in seen_units:
            continue
        stem = unit[:-len(".service")]
        # redis_6388.service ↔ redis-server、mysql.service ↔ mysqld 这类已由端口识别
        if stem.lower().startswith("pm2-"):
            continue  # pm2 守护进程
        # 前缀太短（n8n → n）会和 nginx / node 撞上，至少 3 个字符才拿来比
        key = re.split(r"[-_@.\d]", stem.lower())[0]
        if len(key) >= 3 and (any(c.startswith(key) for c in lower_comms)
                              or any(n.startswith(key) for n in lower_names)):
            continue
        services.append({
            "name": stem, "kind": "systemd", "role": "infra" if stem in _INFRA else "app",
            "ports": [], "public": False, "running": True, "detail": "", "dir": "", "unit": unit,
        })

    # 清理空字段、排序：应用在前，其次按名称
    for s in services:
        for k in [k for k, v in s.items() if v == "" or v is None]:
            del s[k]
    services.sort(key=lambda s: (s["role"] != "app", s["name"].lower()))
    return {"services": services, "domains": _parse_domains(raw.get("sites", ""))}

"""应用配置：从 backend/.env 读取，环境变量优先。"""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent  # backend/
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)

load_dotenv(BASE_DIR / ".env")

DB_HOST = os.getenv("DB_HOST", "127.0.0.1")
DB_PORT = int(os.getenv("DB_PORT", "3306"))
DB_USER = os.getenv("DB_USER", "root")
DB_PASSWORD = os.getenv("DB_PASSWORD", "")
DB_NAME = os.getenv("DB_NAME", "fleet_console")

APP_HOST = os.getenv("APP_HOST", "127.0.0.1")
APP_PORT = int(os.getenv("APP_PORT", "8600"))

TOKEN_EXPIRE_HOURS = int(os.getenv("TOKEN_EXPIRE_HOURS", "12"))

SECRET_KEY_FILE = DATA_DIR / "secret.key"

# SSH 采集超时（秒）
SSH_CONNECT_TIMEOUT = 15
SSH_COMMAND_TIMEOUT = 30
SSH_RETRY_DELAY = 2  # 连接失败后隔几秒重连一次（只重试一次，凭据错误不重试）

# 性能趋势：定时轻量采集（CPU/内存/磁盘/网络）
METRICS_ENABLED = os.getenv("METRICS_ENABLED", "1") == "1"  # 关闭定时采集设为 0
METRICS_INTERVAL_SEC = int(os.getenv("METRICS_INTERVAL_SEC", "300"))  # 采集间隔，默认 5 分钟
METRICS_RETAIN_DAYS = int(os.getenv("METRICS_RETAIN_DAYS", "90"))  # 保留天数，超期自动清理
METRICS_SAMPLE_GAP = 1  # 单次采集内两次采样的间隔（秒），用于差分算 CPU%/网速

# 服务清单：定时完整采集（端口/容器/进程/站点），保证"服务器上跑着什么"不过时
SNAPSHOT_ENABLED = os.getenv("SNAPSHOT_ENABLED", "1") == "1"  # 关闭定时完整采集设为 0
SNAPSHOT_INTERVAL_SEC = int(os.getenv("SNAPSHOT_INTERVAL_SEC", str(12 * 3600)))  # 每台最长多久重采一次
SNAPSHOT_RETAIN_DAYS = int(os.getenv("SNAPSHOT_RETAIN_DAYS", "0"))  # 快照保留天数，0 = 不清理
# 服务有变化就重采：每轮轻量采集顺带算一个"在跑什么"的指纹（监听端口 + 容器 + 运行中的单元），
# 连续两轮都和上次不同才触发完整采集（避免抓到重启到一半的状态）
SNAPSHOT_ON_CHANGE = os.getenv("SNAPSHOT_ON_CHANGE", "1") == "1"
SNAPSHOT_CHANGE_MIN_GAP_SEC = int(os.getenv("SNAPSHOT_CHANGE_MIN_GAP_SEC", "1800"))  # 同一台两次变化重采的最短间隔
SNAPSHOT_RETRY_SEC = int(os.getenv("SNAPSHOT_RETRY_SEC", "1800"))  # 完整采集失败但机器在线时，多久后重试

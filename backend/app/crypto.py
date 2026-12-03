"""SSH 凭据加解密 + JWT 签名密钥。

secret.key 文件包含两段密钥（Fernet 密钥 + JWT 密钥），首次启动自动生成。
该文件已 gitignore，泄露即等于泄露全部凭据，部署时注意文件权限。
"""
import secrets

from cryptography.fernet import Fernet

from .config import SECRET_KEY_FILE


def _load_keys() -> tuple[bytes, str]:
    if SECRET_KEY_FILE.exists():
        lines = SECRET_KEY_FILE.read_text().strip().splitlines()
        return lines[0].encode(), lines[1]
    fernet_key = Fernet.generate_key()
    jwt_key = secrets.token_urlsafe(48)
    SECRET_KEY_FILE.write_text(fernet_key.decode() + "\n" + jwt_key + "\n")
    return fernet_key, jwt_key


_FERNET_KEY, JWT_SECRET = _load_keys()
_fernet = Fernet(_FERNET_KEY)


def encrypt(plain: str) -> str:
    return _fernet.encrypt(plain.encode()).decode()


def decrypt(token: str) -> str:
    return _fernet.decrypt(token.encode()).decode()

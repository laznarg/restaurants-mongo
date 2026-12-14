"""Inicio de sesión del administrador y protección de los endpoints de administración.

Las credenciales se guardan en el .env:
    ADMIN_USERNAME=admin
    ADMIN_PASSWORD_HASH=pbkdf2_sha256$<iteraciones>$<sal>$<hash>
    SECRET_KEY=<clave aleatoria para firmar los tokens>

La contraseña nunca se guarda en claro: sólo su hash PBKDF2-SHA256 con sal.
Para crear o cambiar el administrador:

    uv run python auth.py

Al iniciar sesión (POST /auth/login) se devuelve un token firmado con HMAC que
caduca a las ADMIN_TOKEN_HOURS horas (8 por defecto). Las peticiones de
administración lo envían en la cabecera  Authorization: Bearer <token>.
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

ENV_PATH = Path(__file__).with_name(".env")
# override=True: el .env manda aunque la terminal ya tenga estas variables cargadas
# (VS Code puede inyectar el .env al abrir la terminal y quedarse con valores antiguos)
load_dotenv(ENV_PATH, override=True)

PBKDF2_ITERATIONS = 390_000
bearer = HTTPBearer(auto_error=False, description="Token obtenido en POST /auth/login")
router = APIRouter(prefix="/auth", tags=["Administración"])


# --- Contraseñas --------------------------------------------------------------
def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations, salt, expected = stored.split("$")
    except ValueError:
        return False
    if algorithm != "pbkdf2_sha256":
        return False
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), int(iterations))
    return hmac.compare_digest(digest.hex(), expected)


# --- Tokens -------------------------------------------------------------------
def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _secret() -> bytes:
    key = os.getenv("SECRET_KEY")
    if not key:
        raise HTTPException(503, "SECRET_KEY is not configured. Run: uv run python auth.py")
    return key.encode()


def create_token(username: str) -> tuple[str, int]:
    ttl = int(float(os.getenv("ADMIN_TOKEN_HOURS", "8")) * 3600)
    payload = _b64(json.dumps({"sub": username, "exp": int(time.time()) + ttl}).encode())
    signature = _b64(hmac.new(_secret(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{signature}", ttl


def read_token(token: str) -> dict | None:
    try:
        payload, signature = token.split(".")
    except ValueError:
        return None
    expected = _b64(hmac.new(_secret(), payload.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(signature, expected):
        return None
    data = json.loads(_unb64(payload))
    if data.get("exp", 0) < time.time():
        return None
    return data


def require_admin(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> str:
    """Dependencia que exige un token de administrador válido."""
    if credentials is None:
        raise HTTPException(401, "Admin login required", headers={"WWW-Authenticate": "Bearer"})
    data = read_token(credentials.credentials)
    if data is None or data.get("sub") != os.getenv("ADMIN_USERNAME"):
        raise HTTPException(401, "Invalid or expired token. Log in again.", headers={"WWW-Authenticate": "Bearer"})
    return data["sub"]


# --- Endpoints ----------------------------------------------------------------
class LoginRequest(BaseModel):
    username: str
    password: str


@router.post("/login")
def login(body: LoginRequest):
    """Devuelve un token de administrador si el usuario y la contraseña son correctos."""
    username = os.getenv("ADMIN_USERNAME")
    password_hash = os.getenv("ADMIN_PASSWORD_HASH")
    if not username or not password_hash:
        raise HTTPException(503, "No admin user is configured. Run: uv run python auth.py")
    valid_user = hmac.compare_digest(body.username, username)
    valid_password = verify_password(body.password, password_hash)
    if not (valid_user and valid_password):
        time.sleep(1)  # frena los intentos por fuerza bruta
        raise HTTPException(401, "Incorrect username or password")
    token, ttl = create_token(username)
    return {"access_token": token, "token_type": "bearer", "expires_in": ttl, "username": username}


@router.get("/me")
def me(admin: str = Depends(require_admin)):
    """Comprueba que el token sigue siendo válido."""
    return {"username": admin, "role": "admin"}


# --- Configuración desde la terminal ---------------------------------------------
def _set_env_values(values: dict[str, str]) -> None:
    """Añade o sustituye claves en el .env conservando el resto de líneas."""
    lines = ENV_PATH.read_text(encoding="utf-8").splitlines() if ENV_PATH.exists() else []
    pending = dict(values)
    for i, line in enumerate(lines):
        key = line.split("=", 1)[0].strip()
        if key in pending:
            lines[i] = f"{key}={pending.pop(key)}"
    lines += [f"{k}={v}" for k, v in pending.items()]
    ENV_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    import getpass

    print("Configurar el usuario administrador de la web")
    user = input(f"Usuario [{os.getenv('ADMIN_USERNAME') or 'admin'}]: ").strip() or os.getenv("ADMIN_USERNAME") or "admin"
    while True:
        pwd = getpass.getpass("Contraseña nueva (mínimo 10 caracteres): ")
        if len(pwd) < 10:
            print("Demasiado corta.")
        elif pwd != getpass.getpass("Repítela: "):
            print("No coinciden.")
        else:
            break
    values = {"ADMIN_USERNAME": user, "ADMIN_PASSWORD_HASH": hash_password(pwd)}
    if not os.getenv("SECRET_KEY"):
        values["SECRET_KEY"] = secrets.token_urlsafe(48)
    _set_env_values(values)
    print("Guardado en .env. Reinicia la API (Ctrl+C y uv run uvicorn restaurantes:app --reload).")

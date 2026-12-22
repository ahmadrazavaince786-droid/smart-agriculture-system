import secrets
from pathlib import Path
import os
import dj_database_url

BASE_DIR = Path(__file__).resolve().parent
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or secrets.token_urlsafe(48)
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"]
if os.getenv("RENDER_EXTERNAL_HOSTNAME"):
    ALLOWED_HOSTS.append(os.environ["RENDER_EXTERNAL_HOSTNAME"])
ALLOWED_HOSTS.extend(x for x in os.getenv("ALLOWED_HOSTS","").split(",") if x)
ROOT_URLCONF = "farm_web"
MIDDLEWARE = ["django.contrib.sessions.middleware.SessionMiddleware","django.middleware.csrf.CsrfViewMiddleware"]
if os.getenv("RENDER") and not os.getenv("DATABASE_URL"):
    raise RuntimeError("Set DATABASE_URL for the hosted farm database.")
if os.getenv("DATABASE_URL"):
    SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
    SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = True
    MIDDLEWARE.insert(0, "django.middleware.security.SecurityMiddleware")
    MIDDLEWARE.append("django.middleware.clickjacking.XFrameOptionsMiddleware")
MIDDLEWARE.append("farm_access.PrivateFarm")
SESSION_ENGINE = "django.contrib.sessions.backends.db" if os.getenv("DATABASE_URL") else "django.contrib.sessions.backends.cache"
SESSION_COOKIE_NAME = "agrismart_session"
SESSION_EXPIRE_AT_BROWSER_CLOSE = False
SESSION_COOKIE_AGE = 60 * 60 * 24 * 14
TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates",
              "DIRS": [BASE_DIR / "templates"], "APP_DIRS": True}]
INSTALLED_APPS = ["django.contrib.sessions"] if os.getenv("DATABASE_URL") else []
USE_I18N = False
DATABASES = {"default":dj_database_url.parse(os.environ["DATABASE_URL"],conn_max_age=600,ssl_require=True)} if os.getenv("DATABASE_URL") else {}
if DATABASES:
    from django.db.backends.signals import connection_created

    def use_private_schema(sender, connection, **kwargs):
        with connection.cursor() as cursor:
            cursor.execute("SET search_path TO agrismart")

    connection_created.connect(use_private_schema)
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
CSRF_TRUSTED_ORIGINS = [origin for origin in os.getenv("CSRF_TRUSTED_ORIGINS","").split(",") if origin]

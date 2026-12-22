"""Run the private farmer portal behind an outbound HTTPS tunnel."""
import getpass
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

import ngrok
from waitress import create_server
from django.conf import settings
from django.core.wsgi import get_wsgi_application


def open_tunnel(port):
    token = os.getenv("NGROK_AUTHTOKEN", "").strip()
    while True:
        if not token:
            token = getpass.getpass("Paste only the new ngrok authtoken (hidden), then press Enter: ").strip()
        if not token:
            raise SystemExit("No token entered. Tunnel stopped.")
        if any(c.isspace() for c in token) or token.startswith(("$", "<", "http")) or token.upper()=="YOUR_AUTHTOKEN":
            print("Copy the token value alone from the ngrok dashboard.")
        else:
            try:
                return ngrok.forward(port, authtoken=token)
            except ValueError as exc:
                code = next((v for v in exc.args if isinstance(v,str) and re.fullmatch(r"ERR_NGROK_\d+",v)),None)
                if code not in {"ERR_NGROK_105","ERR_NGROK_107"}:
                    raise SystemExit(f"Tunnel connection failed ({code or 'connection error'}).") from None
                print(f"ngrok rejected the token ({code}). Try a fresh token.")
        token = ""


def main():
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "farm_settings")
    settings.SESSION_COOKIE_SECURE = True
    settings.CSRF_COOKIE_SECURE = True
    settings.MIDDLEWARE = ["django.middleware.security.SecurityMiddleware", *settings.MIDDLEWARE]
    app = get_wsgi_application()
    host = None

    def portal(environ, start_response):
        if environ.get("HTTP_HOST") != host:
            start_response("404 Not Found", [("Content-Type", "text/plain")])
            return [b"Page unavailable"]
        return app(environ, start_response)

    server = create_server(portal, host="127.0.0.1", port=0, url_scheme="https", max_request_body_size=1024*1024)
    try:
        listener = open_tunnel(int(server.effective_port))
        url = listener.url().rstrip("/")
        address = urlsplit(url)
        if address.scheme != "https" or not address.hostname:
            raise RuntimeError("HTTPS endpoint required.")
        host = address.hostname
        settings.ALLOWED_HOSTS = [host]
        settings.CSRF_TRUSTED_ORIGINS = [url]
        print(f"Farmer sign-in: {url}/login/\nRegister a farmer: {url}/signup/\nExisting account setup: {url}/setup/", flush=True)
        if os.getenv("AGRISMART_LINK_FILE"):
            Path(os.environ["AGRISMART_LINK_FILE"]).write_text(url + "/signup/\n", encoding="utf-8")
        server.run()
    finally:
        server.close()
        ngrok.kill()


if __name__ == "__main__":
    main()

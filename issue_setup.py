"""Issue a local setup slip for an existing farmer who has no usable password."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import os
from pathlib import Path
import secrets
import time

os.environ.setdefault("DJANGO_SETTINGS_MODULE","farm_settings")
from django.contrib.auth.hashers import is_password_usable
from farm_access import Login, add_login, code_digest
from ledger_store import initialize, connect


def issue(db, farmer, username, output):
    slug=Login.base_fields["username"].clean(username).lower()
    name=db.execute("SELECT name FROM farmers WHERE id=?",(farmer,)).fetchone()
    if not name:
        raise ValueError("Unknown farmer.")
    login=db.execute("SELECT username,password FROM logins WHERE farmer=?",(farmer,)).fetchone()
    if login:
        if login["username"]!=slug or is_password_usable(login["password"]):
            raise ValueError("This account already has different credentials.")
    else:
        add_login(db,farmer,slug,None)
    code=secrets.token_urlsafe(24)
    expires=int(time.time())+7*86400
    db.execute("""INSERT INTO password_setups VALUES(?,?,?) ON CONFLICT(farmer)
                  DO UPDATE SET digest=excluded.digest, expires=excluded.expires""",(farmer,code_digest(code),expires))
    with output.open("x",encoding="utf-8") as slip:
        slip.write(f"Private setup for {name['name']}\nUsername: {slug}\nOne-time code: {code}\n"
                   f"Expires: {datetime.fromtimestamp(expires,timezone.utc):%Y-%m-%d %H:%M UTC}\n"
                   "On the farm computer open http://127.0.0.1:8520/setup/ to choose your password.\n")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("farmer",type=int)
    parser.add_argument("username")
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    initialize()
    with closing(connect()) as db,db:
        if not os.getenv("DATABASE_URL"):
            db.execute("BEGIN IMMEDIATE")
        issue(db,args.farmer,args.username,args.output)

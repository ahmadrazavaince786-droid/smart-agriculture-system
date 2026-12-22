"""Local administrator utility for linking an existing registration to a login."""
import argparse
import getpass
import os
from contextlib import closing
import sqlite3

os.environ.setdefault("DJANGO_SETTINGS_MODULE","farm_settings")
from farm_access import Login, add_login
from ledger_store import connect, initialize


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("farmer_id",type=int)
    parser.add_argument("username")
    args=parser.parse_args()
    initialize()
    with closing(connect()) as db, db:
        farmer=db.execute("SELECT name,village FROM farmers WHERE id=?",(args.farmer_id,)).fetchone()
        if not farmer:
            parser.error("Unknown farmer ID.")
        print("Activating:",farmer["name"],farmer["village"])
        password=getpass.getpass("New password (12 or more characters): ")
        if len(password)<12 or password!=getpass.getpass("Confirm password: "):
            parser.error("Check the password length and confirmation.")
        form=Login({"username":args.username,"password":password})
        if not form.is_valid():
            parser.error("Invalid username or password format.")
        try:
            add_login(db,args.farmer_id,args.username,password)
        except sqlite3.IntegrityError:
            parser.error("Farmer already activated or username unavailable.")
    print("Account activated.")


if __name__=="__main__":
    import django
    django.setup()
    main()

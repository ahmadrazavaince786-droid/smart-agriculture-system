"""Create a private, one-time invitation for a hosted farmer account."""
import argparse
import hashlib
import secrets
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from ledger_store import connect


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("https_origin")
    args=parser.parse_args()
    origin=args.https_origin.rstrip("/")
    if urlsplit(origin).scheme!="https" or not urlsplit(origin).hostname:
        parser.error("Provide the hosted HTTPS origin.")
    token=secrets.token_urlsafe(32)
    digest=hashlib.sha256(token.encode()).hexdigest()
    with closing(connect()) as db,db:
        db.execute("INSERT INTO farmer_invites(digest,expires) VALUES(?,?)",(digest,int(time.time())+86400))
    output=Path("farmer-invitation.txt")
    with output.open("x",encoding="utf-8") as file:
        file.write(origin+"/signup/?"+urlencode({"invite":token})+"\n")
    print("Private one-time invite saved to farmer-invitation.txt.")


if __name__=="__main__":
    main()

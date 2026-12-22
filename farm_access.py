import secrets
import hashlib
import time
import os
from contextlib import closing
import sqlite3
import psycopg

from django import forms
from django.contrib.auth.hashers import check_password, make_password
from django.middleware.csrf import rotate_token
from django.shortcuts import render, redirect
from django.views.decorators.http import require_POST
from django.utils.cache import add_never_cache_headers
from ledger_store import connect, records


class PrivateFarm:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path not in ("/login/", "/signup/", "/logout/", "/setup/"):
            rows = records("SELECT farmer FROM logins WHERE identity=?", (request.session.get("identity"),))
            if not rows:
                return redirect("/login/")
            request.farmer = rows[0]["farmer"]
        response = self.get_response(request)
        add_never_cache_headers(response)
        return response


class Login(forms.Form):
    username = forms.SlugField(max_length=80)
    password = forms.CharField(widget=forms.PasswordInput, strip=False, max_length=256)


class Signup(Login):
    name = forms.CharField(label="Farmer name", max_length=100)
    village = forms.CharField(required=False, max_length=120)
    acres = forms.DecimalField(required=False, label="Total farm acres",min_value=0.01,max_digits=10,decimal_places=2)
    password = forms.CharField(label="Choose a password (at least 12 characters)",widget=forms.PasswordInput,strip=False,min_length=12,max_length=256)
    field_order = ["name","village","acres","username","password"]


class Setup(Login):
    code = forms.CharField(label="One-time setup code",widget=forms.PasswordInput,max_length=128)
    password = forms.CharField(label="Choose a password (12 or more characters)",widget=forms.PasswordInput,
                               strip=False,min_length=12,max_length=256)
    confirm = forms.CharField(label="Confirm password",widget=forms.PasswordInput,strip=False,max_length=256)
    field_order = ["username","code","password","confirm"]

    def clean(self):
        data=super().clean()
        if data.get("password") != data.get("confirm"):
            self.add_error("confirm","Enter the same password in both fields.")
        return data


def code_digest(code):
    return hashlib.sha256(code.encode()).hexdigest()


def setup(request):
    form=Setup(request.POST if request.method=="POST" else None)
    if form.is_valid():
        d=form.cleaned_data
        with closing(connect()) as db, db:
            if not os.getenv("DATABASE_URL"):
                db.execute("BEGIN IMMEDIATE")
            row=db.execute("""SELECT s.farmer FROM password_setups s JOIN logins l ON l.farmer=s.farmer
                              WHERE s.digest=? AND l.username=? AND s.expires>?""",
                           (code_digest(d["code"]),d["username"].lower(),int(time.time()))).fetchone()
            if row and db.execute("DELETE FROM password_setups WHERE farmer=? AND digest=?", (row["farmer"],code_digest(d["code"]))).rowcount:
                db.execute("UPDATE logins SET password=? WHERE farmer=?",(make_password(d["password"]),row["farmer"]))
                return redirect("/login/")
        form.add_error("code","Check the username and code, or request a fresh code from the administrator.")
    return render(request,"access.html",dict(form=form,setup=True))


def add_login(db, farmer, username, password):
    identity = secrets.token_urlsafe(32)
    db.execute("INSERT INTO logins VALUES(?,?,?,?)",
               (farmer,username.lower(),make_password(password),identity))
    return identity


def account(request, new=False):
    form=(Signup if new else Login)(request.POST if request.method=="POST" else None)
    if form.is_valid():
        d=form.cleaned_data
        identity=None
        if new:
            try:
                with closing(connect()) as db, db:
                    if not os.getenv("DATABASE_URL"):
                        db.execute("BEGIN IMMEDIATE")
                    norm=lambda s: " ".join(s.casefold().split())
                    target=(norm(d["name"]),norm(d["village"]))
                    if any(tuple(norm(row[k]) for k in ("name","village"))==target for row in db.execute("SELECT name,village FROM farmers")):
                        form.add_error(None,"Unable to create this registration. For an existing farm, contact the local administrator.")
                        return render(request,"access.html",dict(form=form,new=True))
                    if os.getenv("DATABASE_URL"):
                        pk=db.execute("INSERT INTO farmers(name,village,acres) VALUES(?,?,?) RETURNING id",
                                      (d["name"],d["village"],str(d["acres"]) if d["acres"] else None)).fetchone()["id"]
                    else:
                        pk=db.execute("INSERT INTO farmers(name,village,acres) VALUES(?,?,?)",
                                      (d["name"],d["village"],str(d["acres"]) if d["acres"] else None)).lastrowid
                    identity=add_login(db,pk,d["username"],d["password"])
            except (sqlite3.IntegrityError, psycopg.IntegrityError):
                form.add_error("username","Choose a different username.")
        else:
            rows=records("SELECT identity,password FROM logins WHERE username=?", (d["username"].lower(),))
            if rows and check_password(d["password"],rows[0]["password"]):
                identity=rows[0]["identity"]
            else:
                form.add_error(None,"Check your username and password.")
        if identity:
            request.session.flush()
            request.session["identity"]=identity
            rotate_token(request)
            return redirect("/dashboard/")
    return render(request,"access.html",dict(form=form,new=new))


@require_POST
def logout(request):
    request.session.flush()
    return redirect("/login/")

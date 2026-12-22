from contextlib import closing
from datetime import date
from decimal import Decimal
import sqlite3
import os
from collections import Counter, defaultdict
from urllib.parse import urlencode
from django.views.decorators.http import require_http_methods

from django import forms
from django.http import Http404, HttpResponse
from django.shortcuts import redirect, render
from django.urls import path
from farm_access import account, logout, setup
from evaluation import evaluate, estimate_expense
from ledger_store import COSTS, cents, connect, initialize, money, records

initialize()


def options(values):
    return [(v,v) for v in values]


class Farmer(forms.Form):
    name = forms.CharField(label="Farmer name", max_length=100)
    village = forms.CharField(label="Farm or village", required=False, max_length=120)
    acres = forms.DecimalField(label="Total farm area (acres)", required=False, decimal_places=2,
                               max_digits=10, min_value=Decimal("0.01"))


class Planting(forms.Form):
    farmer = forms.ChoiceField()
    crop = forms.CharField(label="Crop name", max_length=80,
                          widget=forms.TextInput(attrs={"placeholder":"Enter your crop name"}))

    def clean_crop(self):
        name = " ".join(self.cleaned_data["crop"].split())
        existing = records("SELECT DISTINCT crop FROM plantings WHERE farmer=?", (self.owner,))
        return next((r["crop"] for r in existing if r["crop"].casefold()==name.casefold()),name)
    field = forms.CharField(label="Field name", max_length=100)
    planted_acres = forms.DecimalField(label="Acres planted with this crop", min_value=Decimal("0.01"),max_digits=10,decimal_places=2)
    start = forms.DateField(label="Planting date", widget=forms.DateInput(attrs={"type":"date"}))
    finish = forms.DateField(label="Harvest date (optional)", required=False, widget=forms.DateInput(attrs={"type":"date"}))

    def clean(self):
        d = super().clean()
        if d.get("start") and d.get("finish") and d["finish"] < d["start"]:
            self.add_error("finish","Harvest must be on or after planting.")
        return d


class Harvest(forms.Form):
    planting = forms.ChoiceField()
    finish = forms.DateField(label="Harvest date", widget=forms.DateInput(attrs={"type":"date"}))


class Transaction(forms.Form):
    planting = forms.ChoiceField()
    category = forms.ChoiceField(choices=[("Crop sale","Crop sale (income)"), *options(COSTS)], initial="Labour")
    amount = forms.DecimalField(decimal_places=2,max_digits=14,min_value=Decimal(".01"))
    day = forms.DateField(label="Transaction date", initial=date.today, widget=forms.DateInput(attrs={"type":"date"}))
    note = forms.CharField(label="Note (optional)", required=False,max_length=200)


class Bill(forms.Form):
    farmer = forms.ChoiceField()
    month = forms.DateField(input_formats=["%Y-%m"], widget=forms.DateInput(attrs={"type":"month"},format="%Y-%m"))
    units = forms.DecimalField(label="Units consumed", decimal_places=2,max_digits=9,min_value=0)
    rate = forms.DecimalField(label="Rate per unit",decimal_places=2,max_digits=9,min_value=Decimal(".01"))


PAGES = {"dashboard":"Dashboard","directory":"Farmers","ledger":"Crop entries","billing":"Electricity bills","models":"Model results","advisor":"AI expense planner"}

# Table and column identifiers come exclusively from this application mapping.
RECORDS = {
    Farmer: ("farmers", "directory", "farmer"),
    Planting: ("plantings", "ledger", "planting"),
    Transaction: ("entries", "ledger", "transaction"),
    Bill: ("bills", "billing", "electricity bill"),
}


def record_values(cls, data):
    values = data.copy()
    if cls is Planting:
        values["planted_acres"]=str(values["planted_acres"])
    if cls is Farmer and data["acres"] is not None:
        values["acres"] = str(data["acres"])
    if cls is Transaction:
        values.update(kind="Sale" if values["category"]=="Crop sale" else "Expense",
                      amount=cents(values["amount"]))
    elif cls is Bill:
        values.update(month=data["month"].strftime("%Y-%m"), units=cents(data["units"]),
                      rate=cents(data["rate"]), total=cents(data["units"]*data["rate"]))
    return values


def farmer_names(farmers):
    names = {f["id"]: f["name"] + (" · "+f["village"] if f["village"] else "") for f in farmers}
    counts = Counter(names.values())
    return {pk: label if counts[label]==1 else f"{label} (account {pk})" for pk,label in names.items()}


def guard_duplicate(db, cls, values, pk=0):
    if cls is Farmer:
        db.execute("BEGIN IMMEDIATE")
        normalize = lambda s: " ".join(s.casefold().split())
        target = tuple(normalize(values[k]) for k in ("name","village"))
        for row in db.execute("SELECT name,village FROM farmers WHERE id<>?", (pk,)):
            if tuple(normalize(s) for s in row)==target:
                raise sqlite3.IntegrityError("Duplicate farmer")


def set_choices(form, farmers, lots):
    names = farmer_names(farmers)
    if isinstance(form,Planting):
        form.owner=farmers[0]["id"]
    if "farmer" in form.fields:
        form.fields["farmer"].choices = list(names.items())
    if "planting" in form.fields:
        form.fields["planting"].choices = [(p["id"],f'{names[p["farmer"]]} / {p["crop"]} / {p["field"]} / {p["start"]}') for p in lots if not isinstance(form,Harvest) or not p["finish"]]


@require_http_methods(["GET","POST"])
def change_record(request, kind, pk, action):
    cls = next((form for form,(table,_,_) in RECORDS.items() if table==kind),None)
    if not cls or action not in ("edit","delete"):
        raise Http404
    table, section, label = RECORDS[cls]
    scope = {"farmers":"id=?", "plantings":"farmer=?", "entries":"planting IN (SELECT id FROM plantings WHERE farmer=?)",
             "bills":"farmer=?"}[table]
    rows = records(f"SELECT * FROM {table} WHERE id=? AND {scope}", (pk,request.farmer))
    if not rows:
        raise Http404
    initial = dict(rows[0])
    for key in ("amount","units","rate"):
        if key in initial:
            initial[key] = Decimal(initial[key])/100
    form = cls(request.POST if request.method=="POST" and action=="edit" else None, initial=initial)
    set_choices(form,*owned_choices(request.farmer))
    error = ""
    if request.method=="POST" and (action=="delete" or form.is_valid()):
        try:
            with closing(connect()) as db, db:
                if action=="delete":
                    changed = db.execute(f"DELETE FROM {table} WHERE id=? AND {scope}", (pk,request.farmer))
                else:
                    values = record_values(cls,form.cleaned_data)
                    fields = ", ".join(f"{key}=?" for key in values)
                    changed = db.execute(f"UPDATE {table} SET {fields} WHERE id=? AND {scope}", (*values.values(),pk,request.farmer))
                if not changed.rowcount:
                    raise Http404
            params = filter_params(request)
            params["deleted" if action=="delete" else "saved"]="1"
            return redirect(f"/{section}/?{urlencode(params)}")
        except Exception as exc:
            if os.getenv("DATABASE_URL") and exc.__class__.__module__.startswith("psycopg"):
                from psycopg import IntegrityError
                if not isinstance(exc,IntegrityError):
                    raise
            elif not isinstance(exc,sqlite3.IntegrityError):
                raise
            error = ("This record has linked entries. Move or delete those entries first."
                     if action=="delete" else "Check the linked account and planting. A matching record may already exist.")
    return render(request,"office.html",dict(changing=True,title=f"{action.title()} {label}",pages=PAGES,
                  section=section,action=action,form=form,pk=pk,error=error,query=urlencode(filter_params(request))))


def filter_params(request):
    return {k:request.GET[k].strip() for k in ("farmer","crop","month","q") if request.GET.get(k,"").strip()}


class Planner(forms.Form):
    crop = forms.ChoiceField()
    days = forms.IntegerField(label="Expected growing days",min_value=1,max_value=3650)


def owned_choices(owner):
    return (records("SELECT * FROM farmers WHERE id=?", (owner,)),
            records("SELECT p.*,f.name FROM plantings p JOIN farmers f ON f.id=p.farmer WHERE f.id=? ORDER BY p.id DESC",(owner,)))


def office(request, section="dashboard"):
    if section not in PAGES:
        raise Http404
    farmers,lots = owned_choices(request.farmer)
    actions = {"directory":[], "ledger":[("Record transaction",Transaction),
               ("Add planting",Planting),("Record harvest",Harvest)],"billing":[("Issue bill",Bill)],"models":[]}
    forms_list = []
    for title, cls in actions.get(section, []):
        active = request.method=="POST" and request.POST.get("action")==title
        form = cls(request.POST if active else None, auto_id=cls.__name__+"_%s")
        set_choices(form,farmers,lots)
        if active and form.is_valid():
            d = form.cleaned_data
            if cls==Harvest:
                sql,args="UPDATE plantings SET finish=? WHERE id=? AND start<=? AND finish IS NULL AND farmer=?",(d["finish"],d["planting"],d["finish"],request.farmer)
            else:
                values = record_values(cls,d)
                sql=f"INSERT INTO {RECORDS[cls][0]}({','.join(values)}) VALUES({','.join('?' for _ in values)})"
                args=tuple(values.values())
            try:
                with closing(connect()) as db, db:
                    if cls is Farmer:
                        guard_duplicate(db,cls,values)
                    changed=db.execute(sql,args).rowcount
                if changed:
                    return redirect(f"/{section}/?saved=1")
                form.add_error(None,"Check the harvest date and planting.")
            except Exception as exc:
                if os.getenv("DATABASE_URL") and exc.__class__.__module__.startswith("psycopg"):
                    from psycopg import IntegrityError
                    if not isinstance(exc,IntegrityError):
                        raise
                elif not isinstance(exc,sqlite3.IntegrityError):
                    raise
                form.add_error(None,"A matching record already exists.")
        forms_list.append((title,form))
    crops=sorted({p["crop"] for p in lots})
    filters=filter_params(request)
    farmer,crop,month,q=[filters.get(k,"") for k in ("farmer","crop","month","q")]
    q=q.casefold()
    history=records("""SELECT e.*,f.name,p.field,p.crop,p.farmer FROM entries e
                       JOIN plantings p ON p.id=e.planting JOIN farmers f ON f.id=p.farmer
                       WHERE f.id=? ORDER BY e.day DESC,e.id DESC""",(request.farmer,)) if section in ("dashboard","ledger") else []
    if farmer and farmer!=str(request.farmer):
        history=[]
        lots=[]
    history=[r for r in history if (not farmer or str(r["farmer"])==farmer)
             and (not crop or r["crop"]==crop) and (not month or r["day"][:7]==month)
             and any(q in r[k].casefold() for k in ("name","field","crop","category","kind","note","day"))]
    sums=defaultdict(lambda: {"expenses":0,"sales":0})
    for r in history:
        sums[r["planting"]]["sales" if r["kind"]=="Sale" else "expenses"]+=r["amount"]
    if section=="ledger":
        lots=[p for p in lots if (not farmer or str(p["farmer"])==farmer) and (not crop or p["crop"]==crop)
              and (not (q or month) or p["id"] in sums)]
    table=[]
    crop_totals={}
    if section=="directory":
        farmers=[f for f in farmers if q in (f["name"]+" "+f["village"]).casefold()]
        headers=["Farmer","Village","Total acres"]
        table=[[f["name"],f["village"] or "—",f["acres"] if f["acres"] is not None else "—"] for f in farmers]
    elif section=="ledger":
        headers=["Farmer / field","Crop","Planted","Harvest","Days","Planted acres","Expenses","Sales","Profit / loss",
                 "Expense / acre","Sales / acre","Profit or loss / acre"]
        for p in lots:
            b=sums[p["id"]]
            days=(date.fromisoformat(p["finish"] or date.today().isoformat())-date.fromisoformat(p["start"])).days
            area=p["planted_acres"]
            amounts=[b["expenses"],b["sales"],b["sales"]-b["expenses"]]
            group=crop_totals.setdefault(p["crop"],dict(area=Decimal(0),expense=0,sale=0,missing=False))
            group["area"]+=Decimal(str(area or 0))
            group["missing"] |= not bool(area)
            group["expense"]+=amounts[0]
            group["sale"]+=amounts[1]
            rates=[f"{Decimal(v)/100/Decimal(str(area)):,.2f}" if area else "—" for v in amounts]
            table.append([p["name"]+" / "+p["field"],p["crop"],p["start"],p["finish"] or "Growing",max(days,0),area or "—",
                          *[money(v) for v in amounts],*rates])
    else:
        headers=["Farmer","Month","Units","Rate","Total"]
    bills=records("SELECT b.*,f.name FROM bills b JOIN farmers f ON f.id=b.farmer WHERE f.id=? ORDER BY month DESC,b.id DESC",(request.farmer,)) if section=="billing" else []
    if farmer and farmer!=str(request.farmer):
        bills=[]
    bills=[r for r in bills if (not farmer or str(r["farmer"])==farmer) and (not month or r["month"]==month)
           and q in (r["name"]+" "+r["month"]).casefold()]
    expenses=sum(r["expenses"] for r in sums.values())
    sales=sum(r["sales"] for r in sums.values())
    planner=Planner(request.GET if section=="advisor" and request.GET else None)
    planner.fields["crop"].choices=options(crops)
    prediction=estimate_expense(request.farmer,**planner.cleaned_data) if section=="advisor" and planner.is_valid() else None
    if section=="dashboard":
        history=history[:8]
    return render(request,"office.html",dict(section=section,title=PAGES[section],pages=PAGES,forms=forms_list,
        expenses=money(expenses),sales=money(sales),net=money(sales-expenses),
        filter_crops=crops,filters=filters,query=urlencode(filters),
        farmer_options=[(str(pk),name) for pk,name in farmer_names(farmers).items()],
        registered=[f for f in farmers if not farmer or str(f["id"])==farmer],
        planner=planner,prediction=prediction,crop_rates=[
            [name,"—" if g["missing"] else g["area"],*[
                "—" if g["missing"] else f"{Decimal(v)/100/g['area']:,.2f}"
                for v in (g["expense"],g["sale"],g["sale"]-g["expense"])]]
            for name,g in sorted(crop_totals.items())],
        history=[(r["id"],[r["day"],r["name"],r["crop"]+" / "+r["field"],r["category"],r["note"] or "—",money(r["amount"])]) for r in history],
        deleted=request.GET.get("deleted")=="1",kind="farmers" if section=="directory" else "plantings",
        headers=headers,table=list(zip([r["id"] for r in (farmers if section=="directory" else lots)],table)),bills=[(r['id'],[r['name'],r['month'],money(r['units']),money(r['rate']),money(r['total'])]) for r in bills],
        farmers=len(farmers),plantings=len(lots),saved=request.GET.get("saved")=="1",
        ml=evaluate(request.farmer) if section=="models" else None))


def receipt(request, pk):
    rows=records("SELECT b.*,f.name FROM bills b JOIN farmers f ON f.id=b.farmer WHERE b.id=? AND f.id=?",(pk,request.farmer))
    if not rows:
        raise Http404
    b=rows[0]
    return HttpResponse(f'AgriSmart | Bill #{pk}\n{b["name"]} · F{b["farmer"]:04}\n{b["month"]}\nUnits: {money(b["units"])}\nRate: {money(b["rate"])}\nTotal: {money(b["total"])}',content_type="text/plain; charset=utf-8",headers={"Content-Disposition":f'attachment; filename="bill-{pk}.txt"'})


urlpatterns=[path("setup/",setup),path("login/",account),path("signup/",account,{"new":True}),path("logout/",logout),
             path("",office),path("records/<slug:kind>/<int:pk>/<slug:action>/",change_record),
             path("bills/<int:pk>/download/",receipt),path("<slug:section>/",office)]

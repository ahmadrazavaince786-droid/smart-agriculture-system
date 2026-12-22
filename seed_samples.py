"""Add the labeled demonstration ledger once, preserving existing accounts."""
from contextlib import closing
from datetime import date, timedelta
from random import Random

from ledger_store import CROPS, connect, initialize


def seed():
    initialize()
    rng = Random(19)
    with closing(connect()) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS sample_imports (batch TEXT PRIMARY KEY)")
        if not db.execute("INSERT OR IGNORE INTO sample_imports VALUES ('five-crops-v1')").rowcount:
            return
        for idx, name in enumerate(["Amina", "Bilal", "Farah", "Imran", "Sana", "Zain"]):
            farmer = db.execute("INSERT INTO farmers(name,village) VALUES (?,?)",
                                (f"{name} (sample)", "Demo village")).lastrowid
            for c, crop in enumerate(CROPS):
                start = date(2024, [10,3,6,11,4][c], idx+1)
                end = start + timedelta(days=[100,115,140,135,175][c]+rng.randint(-14,14))
                lot = db.execute("INSERT INTO plantings(farmer,crop,field,start,finish) VALUES(?,?,?,?,?)",
                                 (farmer,crop,f"Plot {c+1}",start,end)).lastrowid
                costs = []
                for category, base in zip(["Seed","Labour","Spray","Fertilizer","Transport"],
                                          [4000,9000,2600,5500,1800]):
                    amount = round(base*(1+c*.1)*rng.uniform(.65,1.45))*100
                    costs.append(amount)
                    day = start if category=="Seed" else end if category=="Transport" else start+timedelta(days=30)
                    db.execute("INSERT INTO entries(planting,kind,category,day,amount,note) VALUES(?,?,?,?,?,?)",
                               (lot,"Expense",category,day,amount,"Sample entry"))
                sale = round(sum(costs)*(.82 if (idx+c)%4==0 else rng.uniform(1.1,1.55)))
                db.execute("INSERT INTO entries(planting,kind,category,day,amount,note) VALUES(?,?,?,?,?,?)",
                           (lot,"Sale","Crop sale",end,sale,"Sample harvest sale"))
            db.execute("INSERT INTO bills(farmer,month,units,rate,total) VALUES(?,?,?,?,?)",
                       (farmer,"2024-12",(90+idx*9)*100,1800,(90+idx*9)*1800))


if __name__ == "__main__":
    seed()

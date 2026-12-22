import os
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, recall_score, mean_absolute_error, mean_squared_error
from sklearn.model_selection import StratifiedKFold, cross_val_predict
from sklearn.naive_bayes import GaussianNB
from sklearn.neighbors import KNeighborsClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ledger_store import COSTS, records


DAYS = "p.finish::date - p.start::date" if os.getenv("DATABASE_URL") else "julianday(p.finish)-julianday(p.start)"
TODAY = "CURRENT_DATE::text" if os.getenv("DATABASE_URL") else "date('now','localtime')"


def estimate_expense(farmer,crop, days):
    rows=records(f"""SELECT {DAYS} AS days,CAST(sum(e.amount) AS DOUBLE PRECISION)/100.0 AS total
                    FROM plantings p JOIN entries e ON p.id=e.planting AND e.kind='Expense'
                    WHERE p.farmer=? AND p.crop=? AND p.finish<={TODAY} GROUP BY p.id""",(farmer,crop))
    if len(rows)<2:
        return {"message":"Record expenses for at least two harvested plantings of this crop to get an estimate."}
    frame=pd.DataFrame(map(dict,rows))
    model=RandomForestRegressor(random_state=42).fit(frame[["days"]],frame.total)
    return {"amount":f"{model.predict(pd.DataFrame({'days':[days]}))[0]:,.2f}","count":len(rows),
            "low":int(frame.days.min()),"high":int(frame.days.max())}


def evaluate(farmer):
    rows = records(f"""SELECT p.id,p.crop,{DAYS} AS days,
                      e.category,CAST(sum(e.amount) AS DOUBLE PRECISION)/100.0 AS cost FROM plantings p
                      JOIN entries e ON e.planting=p.id AND e.kind='Expense'
                      WHERE p.farmer=? AND p.finish IS NOT NULL AND p.finish<={TODAY}
                      GROUP BY p.id,e.category""",(farmer,))
    result = {"count": len({r["id"] for r in rows}), "reports": [], "counts": {}}
    if not rows:
        return result
    data = pd.DataFrame(map(dict, rows))
    costs = data.pivot(index="id", columns="category", values="cost").fillna(0)
    plants = data.drop_duplicates("id").set_index("id").loc[costs.index]
    labels = sorted(plants.crop.unique())
    result.update(labels=labels, counts=plants.crop.value_counts().to_dict())
    folds = min(5, min(result["counts"].values()))
    if len(labels) < 2 or folds < 2:
        return result
    split = list(StratifiedKFold(folds, shuffle=True, random_state=42).split(costs, plants.crop))
    features = costs.reindex(columns=COSTS, fill_value=0).assign(days=plants.days)
    neighbors = min(5, min(len(train) for train, test in split))
    for name, model in [
        ("K-nearest neighbors", make_pipeline(StandardScaler(), KNeighborsClassifier(neighbors))),
        ("Gaussian Naive Bayes", make_pipeline(StandardScaler(), GaussianNB(var_smoothing=1e-8))),
        ("Random forest", RandomForestClassifier(random_state=42)),
    ]:
        prediction = cross_val_predict(model, features, plants.crop, cv=split)
        scores = [accuracy_score(plants.crop, prediction),
                  recall_score(plants.crop, prediction, average="macro", zero_division=0),
                  f1_score(plants.crop, prediction, average="macro", zero_division=0)]
        matrix = confusion_matrix(plants.crop, prediction, labels=labels)
        result["reports"].append(dict(name=name, scores=[f"{v:.1%}" for v in scores], matrix=list(zip(labels,matrix.tolist()))))
    inputs = pd.get_dummies(plants[["crop","days"]])
    total = costs.sum(axis=1)
    predicted = cross_val_predict(RandomForestRegressor(random_state=42), inputs, total, cv=split)
    result.update(folds=folds, mae=mean_absolute_error(total,predicted), rmse=np.sqrt(mean_squared_error(total,predicted)))
    return result

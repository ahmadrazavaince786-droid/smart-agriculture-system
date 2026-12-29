# AgriSmart Farm Office

## Phone dashboard on Netlify and Supabase

The Netlify app lives in `portal/`. Supabase Auth handles email sign-in and PostgreSQL row policies separate each farmer’s ledger. The Django app below is a separate local version with its own accounts and machine learning tools.

1. Run `supabase/migrations/001_farm_portal.sql` once on a new project, then run `supabase/migrations/002_varieties_bills.sql`. Existing installations with the four farm tables need only the second script. Confirm that all four tables have row level security enabled.
2. Enable email and password authentication in Supabase. In Netlify import this GitHub repository. The root netlify.toml sets the base to portal, runs npm run build and publishes dist.
3. Before deploying, set two Netlify build variables. Use the Supabase project URL without a trailing slash for `VITE_SUPABASE_URL` and the publishable key beginning with `sb_publishable_` for `VITE_SUPABASE_PUBLISHABLE_KEY`. Browser variables are public. Keep all server keys and database passwords out of this frontend.
4. Set the final Netlify HTTPS URL as the Site URL and allowed callback in Supabase Authentication → URL Configuration. Share the root URL with farmers. They register with email, confirm it, then sign in from a phone.
5. For existing farmers, verify ownership before linking or importing historical records. The new ledger starts empty. The local SQLite database stays on the original computer.

### Crop accounts in the portal

After migrations 001 and 002, apply `supabase/migrations/003_farm_acres.sql` in Supabase SQL Editor. Registration collects total farm acres and the portal initializes the profile on first sign-in. Existing farmers can use Edit farm acres on the dashboard. The limit covers overlapping plantings through harvest day. A blank harvest date keeps the land occupied. The first limit can flag older overages without deleting plantings.

Enter a planting for each variety and its own acres. Blank varieties appear as Unspecified. Each monthly electricity bill defaults to a split by acres among plantings overlapping that month, including older bills. The split is recalculated when acreage or dates change. Assign the full bill to a planting for a fixed allocation, or choose Keep separate for expenses already entered manually. A bill with no eligible planting remains unassigned. Avoid entering the same cost twice.

Net equals sales less recorded expenses including allocated electricity. The Model tab estimates whole-season net for a growing planting with KNN regression. It averages net per acre from the three closest earlier sold harvests with expenses for the same crop, then multiplies by current acres. Distance uses the log acreage ratio and a one-point penalty for a different variety. This estimate is separate from recorded totals.

## Separate Django deployment

This is a Django/Python application. Netlify does not run this persistent Django/Gunicorn service directly. Use Render for the Python web service and Supabase for PostgreSQL.

1. Create a Supabase project and save its database password privately. In **Connect**, select **Session pooler** and copy its PostgreSQL connection URI. Replace the password placeholder locally and keep SSL enabled.
2. Create a private GitHub repository and push the project. Exclude `.venv`, SQLite databases, invitation files and credentials.
3. In Render, connect that private repository as a Python web service. Set the build command to `pip install -r requirements.txt`. Set the start command to `python manage.py migrate --noinput && gunicorn farm_wsgi:application --bind 0.0.0.0:$PORT --workers 2 --timeout 120`.
4. In Render environment settings, set `DATABASE_URL` to the Supabase session-pooler URI, `DJANGO_SECRET_KEY` to a fresh random secret, and `CSRF_TRUSTED_ORIGINS` and `ALLOWED_HOSTS` to the deployed Render HTTPS origin and hostname.
5. Deploy. The hosted database starts empty. Local SQLite farmer registrations and entries are not copied automatically. Keep that file until a verified backup and private import are complete.
6. Farmers register their own accounts at /signup/. Existing accounts use /login/ after migration. Use /setup/ for existing accounts with an administrator-issued setup code. Keep the agrismart schema private and outside the Supabase Data API.

Do not commit database URLs, passwords, tokens, or invitation codes.

## Farmer access and planted area

New farmers can register a private account at `/signup/`. For an existing farmer, a trusted local administrator must first verify ownership and run `python activate_farmer.py FARMER_ID USERNAME` from this folder. The command prompts privately for a password. Existing registrations are never claimed through public signup. Use `python -c "from ledger_store import records; print([tuple(r) for r in records('select id,name,village from farmers')])"` locally to identify the intended registration.

Sign in at `/login/`. The local single-process server clears sessions on restart. Keep the project folder, its SQLite database, and backups accessible only to the administrator. Each planting has its own planted area. Add acreage to older plantings using Edit. The crop summary divides matching expenses, sales, and net income by combined planted acres across the matching plantings.

Register a farmer, open **Crop ledger**, and add a planting with a crop, field, and planting date. Log labour, spray, seed, machinery, transport, and other expenses as they occur. Record sales in the same ledger. Net profit or loss equals recorded sales minus all recorded crop expenses. Growing days count elapsed days from planting through harvest or today.

Use **Monthly unit bills** to issue and download one bill per farmer per calendar month. The total equals units consumed multiplied by the rate per unit, rounded to two decimal places. These bills use their own register. Enter all monetary amounts in the same currency.

The application saves farmer records to `farm-ledger.sqlite3` beside `app.py`. With the app closed, copy this file to back up your records.

## Run

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python manage.py runserver 127.0.0.1:8000
```

Open http://127.0.0.1:8000/ for the Django interface. **Model results** evaluates KNN, Gaussian Naive Bayes and Random Forest on actual harvested plantings with recorded expenses. Each represented crop needs at least two eligible plantings, and at least two crops must be represented. Scores use held-out predictions from stratified cross-validation. Monthly bills are stored separately.

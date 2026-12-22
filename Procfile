web: python -c "from ledger_store import initialize; initialize()" && python manage.py migrate --noinput && gunicorn farm_wsgi:application --bind 0.0.0.0:$PORT --workers 2 --timeout 120

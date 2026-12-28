#!/usr/bin/env bash
# One-time setup of the payments server. Run on the server as root; safe to run again.
# Node, nginx, certbot, PostgreSQL and user `elora` already exist there from the site and the cabinet.
set -euo pipefail

ENV_FILE=/etc/elora-pay.env
DATABASE=elora_pay
ROLE=elora_pay
SOURCE=/tmp/elora-pay-deploy

mkdir -p /srv/elora-pay /etc/elora-pay
chown -R elora:elora /srv/elora-pay

if [ ! -f "$ENV_FILE" ]; then
  umask 077
  cat > "$ENV_FILE" <<ENV
PUBLIC_URL=https://pay.elora-entertainment.ru
# Receipts (54-FZ): 1 when the shops send receipts through YooKassa. The player is then asked for an email before paying.
YOOKASSA_RECEIPT=0
# 1 = without VAT. Other codes and the optional YOOKASSA_TAX_SYSTEM_CODE: see the YooKassa receipt reference.
YOOKASSA_VAT_CODE=1
YOOKASSA_PAYMENT_SUBJECT=service
# Sign-in to /admin from the cabinet's admin: the same value as ELORA_PAY_SSO_SECRET in /etc/elora-lk.env
ADMIN_SSO_SECRET=
# Encrypts the secret keys of the games' shops in the database. Losing it means typing those keys in the admin again.
SHOP_KEYS_SECRET=$(openssl rand -hex 32)
CABINET_ADMIN_URL=https://developer.elora-entertainment.ru/admin
ENV
fi
chmod 600 "$ENV_FILE"

if grep -q '^DATABASE_URL=' "$ENV_FILE"; then
  echo "DATABASE_URL is already in $ENV_FILE: role and password left as they are"
else
  PASSWORD=$(openssl rand -hex 24)
  # The statement goes through stdin, so the password is not in the process list
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q >/dev/null <<SQL
do \$\$
begin
  if not exists (select from pg_roles where rolname = '$ROLE') then
    create role $ROLE login password '$PASSWORD';
  else
    alter role $ROLE with login password '$PASSWORD';
  end if;
end
\$\$;
SQL
  if ! sudo -u postgres psql -tAc "select 1 from pg_database where datname = '$DATABASE'" | grep -q 1; then
    sudo -u postgres createdb -O "$ROLE" "$DATABASE"
  fi
  echo "DATABASE_URL=postgres://$ROLE:$PASSWORD@127.0.0.1:5432/$DATABASE" >> "$ENV_FILE"
fi

if [ ! -f /etc/elora-pay/games.json ]; then
  echo '{ "games": {} }' > /etc/elora-pay/games.json
fi
# Shop keys of single games may be in this file: the service user reads it, nobody else
chown root:elora /etc/elora-pay/games.json
chmod 640 /etc/elora-pay/games.json

install -m 644 "$SOURCE/elora-pay.service" /etc/systemd/system/elora-pay.service
if [ ! -f /etc/nginx/sites-available/elora-pay ]; then
  install -m 644 "$SOURCE/nginx-elora-pay.conf" /etc/nginx/sites-available/elora-pay
  ln -sf /etc/nginx/sites-available/elora-pay /etc/nginx/sites-enabled/elora-pay
fi
if ! nginx -t; then
  # Never leave a config on disk that the next nginx reload would choke on
  rm -f /etc/nginx/sites-enabled/elora-pay
  echo "nginx refused the config: the site is switched off again, nothing was reloaded" >&2
  exit 1
fi
systemctl daemon-reload
systemctl enable elora-pay
systemctl reload nginx
echo "Next: fill in ADMIN_SSO_SECRET in $ENV_FILE, add games and their YooKassa shops at /admin,"
echo "run certbot --nginx -d pay.elora-entertainment.ru and set the webhook of every shop in YooKassa to https://pay.elora-entertainment.ru/v1/yookassa/webhook"

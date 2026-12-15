#!/usr/bin/env bash
# ARRHON -> VPS (arrhon.xyz). Bundle arrhon-deploy.tgz is packed by pack.sh (serve.mjs server cli/lib web web-launched contracts/out data/research.json).
# One service: arrhon (site + API on 127.0.0.1:5500; it spawns the anvil fork :5501 and the read-only mainnet proxy :5502).
#   VPS=root@<host> ./deploy-vps.sh          full deploy (nginx site + certbot)
#   VPS=root@<host> ./deploy-vps.sh --code   code only, keeps nginx + cert
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")"
: "${VPS:?set VPS=root@<host> (refusing to guess a server)}"
DOMAIN="arrhon.xyz"
PORT=5500
APP=/opt/arrhon
SSHV="ssh -o ConnectTimeout=20 -o BatchMode=yes $VPS"

echo "-> upload"
$SSHV "set -e
  id arrhon >/dev/null 2>&1 || useradd --system --home-dir $APP --shell /usr/sbin/nologin arrhon
  systemctl stop arrhon 2>/dev/null || true
  mkdir -p $APP/data
  rm -rf $APP/web $APP/web-launched $APP/server $APP/cli $APP/contracts"
$SSHV "tar -xzf - -C $APP" < arrhon-deploy.tgz
# admin credentials: only on the first deploy, never overwritten afterwards
if ! $SSHV "test -f $APP/.env"; then
  $SSHV "cat > $APP/.env && chmod 600 $APP/.env" < .env.prod
fi
# anvil wrapper: the fork must prune history or its state grows until the disk is full (see CLAPPER 9 Dec)
$SSHV "set -e
  cd $APP
  printf '#!/bin/sh\nexec /usr/local/bin/anvil --prune-history \"\$@\"\n' > anvil-wrap.sh && chmod 755 anvil-wrap.sh
  printf '{\"name\":\"arrhon\",\"private\":true,\"type\":\"module\",\"dependencies\":{\"viem\":\"^2.21.0\"}}\n' > package.json
  [ -d node_modules/viem ] || { npm install --omit=dev --no-audit --no-fund --loglevel=error && rm -rf $APP/.npm; }
  chown -R arrhon:arrhon $APP"

$SSHV "cat > /etc/systemd/system/arrhon.service" <<UNIT
[Unit]
Description=ARRHON dev bonds site + API on 127.0.0.1:$PORT (anvil fork :5501, read-only proxy :5502)
After=network.target
[Service]
User=arrhon
WorkingDirectory=$APP
Environment=HOME=$APP
Environment=PORT=$PORT
Environment=ALLOWED_HOSTS=$DOMAIN,www.$DOMAIN
Environment=ANVIL=$APP/anvil-wrap.sh
Environment=NODE_OPTIONS=--max-old-space-size=128
ExecStart=/usr/local/bin/node serve.mjs
Restart=always
RestartSec=10
MemoryMax=360M
[Install]
WantedBy=multi-user.target
UNIT
$SSHV "set -e; systemctl daemon-reload; systemctl enable arrhon >/dev/null 2>&1; systemctl restart arrhon"

if [ "${1:-}" = "--code" ]; then
  sleep 20
  $SSHV "systemctl is-active arrhon; journalctl -u arrhon -n 3 --no-pager | tail -3"
  curl -s -o /dev/null -w "  https://$DOMAIN %{http_code}\n" "https://$DOMAIN/" || true
  exit 0
fi

$SSHV "cat > /etc/nginx/sites-available/arrhon" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN www.$DOMAIN;
    client_max_body_size 1m;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_read_timeout 120s;
    }
}
EOF
$SSHV "set -e; ln -sfn /etc/nginx/sites-available/arrhon /etc/nginx/sites-enabled/arrhon; nginx -t 2>&1 | tail -1; systemctl reload nginx"
$SSHV "certbot --nginx -n --agree-tos --register-unsafely-without-email --keep-until-expiring --redirect -d $DOMAIN -d www.$DOMAIN && systemctl reload nginx" \
  || echo "!! certbot failed (DNS for $DOMAIN not pointing here yet?) - rerun: certbot --nginx -d $DOMAIN -d www.$DOMAIN"

echo "-> checks"
sleep 20
$SSHV "systemctl is-active arrhon; journalctl -u arrhon -n 5 --no-pager | tail -5; free -m | sed -n 2p"
curl -s -o /dev/null -w "  https://$DOMAIN %{http_code}\n" "https://$DOMAIN/" || true

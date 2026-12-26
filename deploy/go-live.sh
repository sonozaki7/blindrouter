#!/bin/bash
# go-live.sh: once the web address points to this server, gets its certificate (free, Let's Encrypt) and opens the show to the public.
set -euo pipefail
H=blindrouter.qolso.com; cd "$(dirname "$0")"
[ "$(curl -s -m 10 http://$H/.well-known/acme-challenge/probe)" = ok-blindrouter ] || { echo "$H does not point here yet"; exit 1; }
sudo -n certbot certonly --webroot -w /var/www/blindrouter-acme -d $H --non-interactive --keep-until-expiring | tail -3
sudo -n cp nginx.conf /etc/nginx/sites-available/$H
sudo -n nginx -t && sudo -n systemctl reload nginx && curl -s -m 15 -o /dev/null -w "https://$H/ answers %{http_code}\n" https://$H/

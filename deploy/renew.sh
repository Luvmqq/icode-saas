#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
cd /opt/icode-saas/release
ip=$(cat public-ip)
base=/opt/icode-saas
source_dir=$base/letsencrypt/certificates
# lego v5 uses 'run' for both initial issuance and renewal. Its ACME
# account and keys stay inside a 0700 directory. Nginx must be able to
# read the public HTTP-01 challenge in the separate webroot.
chmod 700 "$base/letsencrypt"
(
    umask 022
    "$base/bin/lego" run --accept-tos --account-id icode-demo \
        --path "$base/letsencrypt" --domains "$ip" --http \
        --http.webroot "$base/acme" --profile shortlived --no-random-sleep
)
openssl x509 -in "$source_dir/$ip.crt" -checkend 86400 -noout
install -m 600 "$source_dir/$ip.crt" tls/fullchain.pem.new
install -m 600 "$source_dir/$ip.key" tls/privkey.pem.new
mv -f tls/fullchain.pem.new tls/fullchain.pem
mv -f tls/privkey.pem.new tls/privkey.pem
if [[ ${1:-} != --initial ]]; then
    docker compose -p icode exec -T web nginx -t
    docker compose -p icode exec -T web nginx -s reload
fi

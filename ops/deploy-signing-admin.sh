#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! "$1" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Usage: ops/deploy-signing-admin.sh <reviewed-exact-commit-sha>' >&2
  exit 2
fi
expected_sha=$1
repo_root=$(git rev-parse --show-toplevel)
cd "$repo_root"
if [[ $(git rev-parse HEAD) != "$expected_sha" || -n $(git status --porcelain) ]]; then
  echo 'Checkout must be clean at the reviewed exact commit' >&2
  exit 3
fi
if [[ ! -s /etc/letsencrypt/live/sign.modula.digital/fullchain.pem || ! -s /etc/letsencrypt/live/sign.modula.digital/privkey.pem ]]; then
  echo 'A valid sign.modula.digital TLS certificate is required' >&2
  exit 4
fi

npm ci
npm run typecheck
npm run check:web
npm test
VITE_SIGNING_SITE=true npm run build
grep -q 'data-signing-home' apps/web/build/index.html

site_root=/var/www/sign.modula.digital
release_dir="$site_root/releases/$expected_sha"
install -d -m 0755 "$site_root/releases" "$site_root/acme/.well-known/acme-challenge" "$release_dir"
rsync -a --delete apps/web/build/ "$release_dir/"
# rsync -a preserves the build tree's umask (often 0700/0600 for root).
# This tree contains only public static assets and must be readable by Nginx.
chmod -R a+rX "$release_dir"
for page in index.html guide.html accounts.html sign-in.html 200.html; do
  runuser -u www-data -- test -r "$release_dir/$page"
done

maintenance_config=/etc/nginx/conf.d/sign.modula.digital-acme.conf
live_config=/etc/nginx/conf.d/sign.modula.digital.conf
if [[ -e "$maintenance_config" && -e "$live_config" ]]; then
  echo 'Duplicate sign.modula.digital Nginx configurations must be reconciled before deployment' >&2
  exit 5
fi
if [[ -e "$maintenance_config" ]]; then
  config_path=$maintenance_config
else
  config_path=$live_config
fi
config_new=$(mktemp "$config_path.XXXXXX")
python3 - "$repo_root" "$config_new" <<'PY'
from base64 import b64encode
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path
import sys

class InlineScripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.capture = False
        self.scripts = []
    def handle_starttag(self, tag, attrs):
        if tag == 'script' and not dict(attrs).get('src'):
            self.capture = True
    def handle_endtag(self, tag):
        if tag == 'script':
            self.capture = False
    def handle_data(self, data):
        if self.capture and data.strip():
            self.scripts.append(data)

root, output = map(Path, sys.argv[1:])
hashes = set()
for page in (root / 'apps/web/build').rglob('*.html'):
    parser = InlineScripts()
    parser.feed(page.read_text())
    hashes.update("'sha256-" + b64encode(sha256(script.encode()).digest()).decode() + "'" for script in parser.scripts)
if not hashes:
    raise SystemExit('No static bootstrap scripts found for CSP')
template = (root / 'ops/nginx/sign.modula.digital.conf.template').read_text()
output.write_text(template.replace('__CSP_SCRIPT_HASHES__', ' '.join(sorted(hashes))))
PY

previous_config=$(mktemp /tmp/modula-signing-nginx-previous.XXXXXX)
if [[ -f "$config_path" ]]; then cp "$config_path" "$previous_config"; else : > "$previous_config"; fi
previous_target=$(readlink "$site_root/current" || true)
rollback() {
  if [[ -s "$previous_config" ]]; then cp "$previous_config" "$config_path"; else rm -f "$config_path"; fi
  if [[ -n "$previous_target" ]]; then ln -sfn "$previous_target" "$site_root/current"; else rm -f "$site_root/current"; fi
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx || true
  fi
}
trap 'rollback' ERR
install -m 0644 "$config_new" "$config_path"
nginx_check=$(nginx -t 2>&1)
printf '%s\n' "$nginx_check"
if [[ "$nginx_check" == *'conflicting server name "sign.modula.digital"'* ]]; then
  echo 'Nginx would ignore the signing site because another server block owns its host name' >&2
  false
fi
ln -sfn "$release_dir" "$site_root/current.next"
mv -Tf "$site_root/current.next" "$site_root/current"
systemctl reload nginx
for page in '' guide accounts sign-in; do
  # A redirect or the SPA fallback would also pass curl --fail. Check the actual release.
  for attempt in {1..5}; do
    if curl --noproxy '*' --fail --silent --show-error --max-time 10 \
      --resolve sign.modula.digital:443:87.106.40.136 "https://sign.modula.digital/$page" \
      | cmp -s - "$release_dir/${page:-index}.html"; then break; fi
    if (( attempt == 5 )); then echo "Page /$page failed release verification" >&2; false; fi
    sleep 2
  done
done
trap - ERR
rm -f "$config_new" "$previous_config"
echo "sign.modula.digital deployed at $expected_sha"

#!/usr/bin/python3
# send-host-code.py <ssh name>: makes the code in the variable HOST_CODE (from the password vault) the one the online show accepts,
# and writes the private link into HOST-LINK.txt next to the project (never in git). Prints nothing secret.
import os, subprocess, sys, urllib.parse
code = os.environ.get('HOST_CODE', '').strip()
if len(code) < 16 or "'" in code or not code.isprintable(): sys.exit('the code is missing, too short, or holds a quote')
f = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'HOST-LINK.txt')
r = subprocess.run(['/usr/bin/ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', sys.argv[1],
    'umask 077; cd /srv/apps/blindrouter/deploy && cat > .env && docker compose up -d --force-recreate 2>&1 | tail -1'], input="HOST_CODE='" + code + "'\n", text=True, capture_output=True)
print(r.stdout.strip(), r.stderr.strip()[-200:])
if r.returncode: sys.exit(1)
with open(os.open(f, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as h:
    h.write('Open this on the computer that drives the online show (keep it private: whoever has it can press the buttons):\nhttps://blindrouter.qolso.com/?host=' + urllib.parse.quote(code, safe='') + '\n')
print('HOST-LINK.txt written')

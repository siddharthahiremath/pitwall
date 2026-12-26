# Compiles every shader in the list of shaders.bat, three at a time. Shaders whose source has not changed come from a cache.
import hashlib, os, re, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

here = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(here, '..', 'shaders')
out = os.path.join(os.environ.get('OUT') or os.path.join(here, '..', 'bin'), 'data')
cache = os.path.join(here, '..', 'build', 'shcache')
os.makedirs(out, exist_ok=True)
os.makedirs(cache, exist_ok=True)


def text(name, seen=()):
    t = open(os.path.join(src, name), encoding='utf8').read().replace('\r\n', '\n')
    return re.sub(r'^#include "([^"]+)"', lambda m: '' if m[1] in seen else text(m[1], seen + (m[1],)), t, flags=re.M)


jobs = re.findall(r'(\w+):(\w+):(vs|ps|cs)\b', open(os.path.join(here, 'shaders.bat')).read())
srcs = {f: text(f + '.hlsl') for f in {j[0] for j in jobs}}


def one(job):
    f, entry, kind = job
    key = hashlib.sha256('|'.join((srcs[f], 'O3', entry, kind)).encode()).hexdigest()[:40]
    hit = os.path.join(cache, key + '.cso')
    if not os.path.exists(hit):
        tmp = f'{hit}.{os.getpid()}'
        r = subprocess.run(['fxc', '/nologo', '/O3', '/T', kind + '_5_0', '/E', entry, '/Fo', tmp, f + '.hlsl'],
                           cwd=src, capture_output=True, text=True)
        if r.returncode:
            print('FAIL', entry, r.stdout, r.stderr, flush=True)
            return 1
        os.replace(tmp, hit)
    shutil.copyfile(hit, os.path.join(out, entry + '.cso'))
    return 0


with ThreadPoolExecutor(3) as pool:
    sys.exit(1 if sum(pool.map(one, jobs)) else 0)

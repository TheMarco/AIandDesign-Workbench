"""Validate a packaged coordinator with an empty HOME, system PATH and a fresh library.

The optional --kokoro-source is a local pinned model already licensed by the
tester. It exercises discovery, isolated runtime provisioning and a real output.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import urllib.request
from contextlib import contextmanager


@contextmanager
def coordinator(bundle, home):
    resources = bundle.resolve() / 'Contents/Resources/workbench'
    env = dict(HOME=str(home), PATH='/usr/bin:/bin:/usr/sbin:/sbin', LANG='en_US.UTF-8',
               WB_DATA_DIR=str(home / 'Data'), WB_RESOURCES=str(resources), TMPDIR=str(home))
    process = subprocess.Popen([resources / 'node', resources / 'service.cjs', '--desktop'],
                               cwd=home, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        conn = json.loads(process.stdout.readline())

        def api(route, body=None):
            req = urllib.request.Request(conn['endpoint'] + '/api/v1' + route,
                data=json.dumps(body).encode() if body is not None else None,
                headers={'Authorization': 'Bearer ' + conn['token'], 'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=60) as response:
                return json.load(response)
        yield api
    finally:
        process.stdin.close()
        process.wait(timeout=30)
        assert process.returncode == 0


def verify(bundle, source, scratch):
    with tempfile.TemporaryDirectory(prefix='workbench-first-launch-', dir=scratch, ignore_cleanup_errors=True) as temp:
        home = Path(temp).resolve()
        with coordinator(bundle, home) as api:
            setup = api('/task-setup')
            assert setup['directory'].startswith(str(home) + '/'), 'Test home was not isolated'
            assert setup['memoryBytes'] > 0 and setup['freeBytes'] > 0 and setup.get('chip')
            assert all(not t['ready'] for t in setup['tasks'])
            print(setup['chip'], setup['memoryBytes'] // 2**30, 'GiB,', len(setup['tasks']), 'setup tasks', flush=True)
            volume = home / 'Library on external drive'
            volume.mkdir()
            api('/task-setup/directory', {'directory': str(volume)})
            if source:
                task = 'audio.kokoro-82m'
                review = api('/task-setup/import-directory', {'directory':str(source.resolve())})
                selected = next(t for t in review['tasks'] if t['id']==task)
                assert sum(c['reusable'] for c in selected['components']) == selected['bytes']
                api('/task-setup/batch', {'directory':str(volume), 'tasks':[task], 'accepted':True,
                                          'verify':True, 'reuse':True})
                last = None
                for _ in range(900):
                    progress = api('/task-setup/batch')
                    phase = progress['install']['phase']
                    if phase != last:
                        print(phase, flush=True)
                        last = phase
                    if progress['batch']['state'] != 'installing':
                        break
                    time.sleep(1)
                item = progress['batch']['items'][0]
                assert item['state']=='ready' and item['check']['state']=='passed', item
                print('Local copy, automatic runtime download, registration and speech generation passed.')
        with coordinator(bundle, home) as api:
            setup = api('/task-setup')
            assert setup['directory']==str(volume)
            if source:
                assert next(t for t in setup['tasks'] if t['id']==task)['ready']
            print('Library survived restart.')
        subprocess.run(['/usr/bin/codesign','--verify','--deep','--strict',str(bundle)],check=True)
        print('Installed bundle signature is intact after use.')


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('bundle',type=Path)
    parser.add_argument('--kokoro-source',type=Path)
    parser.add_argument('--scratch',type=Path)
    args=parser.parse_args()
    verify(args.bundle,args.kokoro_source,args.scratch)

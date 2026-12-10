"""Exercise sleep admission and model-volume discovery against a built Mac bundle."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid


def verify(bundle):
    resources = bundle.resolve() / 'Contents/Resources/workbench'
    with tempfile.TemporaryDirectory() as temporary:
        process = subprocess.Popen(
            [resources / 'node', resources / 'service.cjs', '--desktop'],
            env={**os.environ, 'WB_RESOURCES': str(resources), 'WB_DATA_DIR': temporary},
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        )
        try:
            connection = json.loads(process.stdout.readline())

            def api(route, body=None):
                request = urllib.request.Request(
                    connection['endpoint'] + '/api/v1' + route,
                    data=json.dumps(body).encode() if body is not None else None,
                    headers={'Authorization': 'Bearer ' + connection['token'],
                             'Content-Type': 'application/json'},
                )
                with urllib.request.urlopen(request, timeout=45) as response:
                    return json.load(response)

            volume = Path(temporary) / 'test-models'
            volume.mkdir()
            filename = 'volume-check.gguf'
            # Discovery only. No inference job references these fixture bytes.
            (volume / filename).write_bytes(b'GGUF')
            api('/settings', {**api('/settings'), 'modelRoots': [str(volume)]})

            def discovered():
                return any(model['name'] == filename for model in api('/models'))

            assert discovered()
            offline = volume.rename(volume.with_name('offline'))
            api('/runtimes/inspect', {})
            assert not discovered()
            offline.rename(volume)
            api('/runtimes/inspect', {})
            assert discovered()

            process.stdin.write('sleep\n')
            process.stdin.flush()
            job = api('/jobs', {'operation': 'audio.synthesize', 'prompt': 'Local speech.',
                                'idempotencyKey': str(uuid.uuid4())})
            time.sleep(1)
            route = '/jobs/' + job['id']
            assert api(route)['state'] == 'queued'
            process.stdin.write('wake\n')
            process.stdin.flush()
            for _ in range(135):
                job = api(route)
                if job['state'] in ('completed', 'failed', 'interrupted', 'cancelled'):
                    break
                time.sleep(.3)
            assert job['state'] == 'completed', job['error']
            print('Volume rediscovery, sleep admission and wake synthesis passed.')
        finally:
            process.stdin.close()
            process.wait(timeout=18)
        assert not (Path(temporary) / 'connection.json').exists()


if __name__ == '__main__':
    bundle = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / 'Applications/Local AI Workbench.app'
    verify(bundle)

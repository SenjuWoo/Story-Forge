"""GET /api/detect and the shared local server table (doctor, capabilities and detect read it).

Every server here is a fake on port 0 that answers the fingerprint and list routes of the real
program. Run from the project root:
    python -I -m unittest discover -s tests/server -p "test_*.py"
"""

from __future__ import annotations

import http.client
import json
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'server'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

import storyforge as sf  # noqa: E402
from st_fixture import FakeServer  # noqa: E402

ROW = {row['name']: row for row in sf.SERVER_TABLE}


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def openai_list(*ids: str, **extra) -> dict:
    return {'object': 'list', 'data': [{'id': i, 'object': 'model', **extra} for i in ids]}


FAKES = {
    'LM Studio': {
        ('GET', '/api/v0/models'): (200, {'data': [
            {'id': 'nomic-embed-text-v1.5', 'type': 'embeddings', 'state': 'not-loaded'},
            {'id': 'mistral-nemo-12b-instruct', 'type': 'llm', 'state': 'loaded', 'max_context_length': 131072,
             'loaded_context_length': 16384},
            {'id': 'qwen2.5-7b-instruct', 'type': 'llm', 'state': 'not-loaded', 'max_context_length': 32768}]}),
        ('GET', '/v1/models'): (200, openai_list('mistral-nemo-12b-instruct'))},
    'Ollama': {
        ('GET', '/api/version'): (200, {'version': '0.9.0'}),
        ('GET', '/api/tags'): (200, {'models': [{'name': 'llama3.1:8b'}, {'name': 'nomic-embed-text:latest'}]}),
        ('GET', '/api/ps'): (200, {'models': [{'name': 'llama3.1:8b', 'context_length': 8192}]})},
    'KoboldCpp': {
        ('GET', '/api/extra/version'): (200, {'result': 'KoboldCpp', 'version': '1.80'}),
        ('GET', '/api/v1/model'): (200, {'result': 'koboldcpp/Cydonia-24B'}),
        ('GET', '/api/extra/true_max_context_length'): (200, {'value': 12288}),
        ('GET', '/v1/models'): (200, openai_list('koboldcpp/Cydonia-24B'))},
    'text-generation-webui': {
        ('GET', '/v1/internal/model/info'): (200, {'model_name': 'MythoMax-L2-13B', 'lora_names': []}),
        ('GET', '/v1/models'): (200, openai_list('MythoMax-L2-13B', 'other-model'))},
    'llama.cpp server': {
        ('GET', '/props'): (200, {'default_generation_settings': {'n_ctx': 8192}, 'model_path': '/models/gemma-3-12b.gguf',
                                  'build_info': 'b5000'}),
        ('GET', '/v1/models'): (200, openai_list('gemma-3-12b.gguf'))},
    'vLLM': {
        ('GET', '/version'): (200, {'version': '0.8.5'}),
        ('GET', '/v1/models'): (200, openai_list('Qwen/Qwen2.5-14B-Instruct', owned_by='vllm', max_model_len=32768))},
    'SwarmUI': {
        ('POST', '/API/GetNewSession'): (200, {'session_id': 'S1', 'version': '0.9.8'}),
        ('POST', '/API/ListModels'): (200, {'files': [{'name': 'sdxl/juggernaut.safetensors', 'loaded': True},
                                                      {'name': 'flux/flux1-dev.safetensors', 'loaded': False}]})},
    'Stable Diffusion WebUI': {
        ('GET', '/sdapi/v1/sd-models'): (200, [{'title': 'ponyDiffusion [abc]', 'model_name': 'ponyDiffusion'}]),
        ('GET', '/sdapi/v1/options'): (200, {'sd_model_checkpoint': 'ponyDiffusion [abc]'})},
    'ComfyUI': {
        ('GET', '/api/system_stats'): (200, {'system': {'comfyui_version': '0.3.40'}, 'devices': []}),
        ('GET', '/api/models/checkpoints'): (200, ['sdxl/base.safetensors']),
        ('GET', '/api/models/diffusion_models'): (200, ['flux1-dev.safetensors', 'wan2.1.safetensors'])},
    'Kokoro-FastAPI': {('GET', '/v1/audio/voices'): (200, {'voices': ['af_bella', 'am_adam']})},
    'AllTalk TTS': {('GET', '/api/voices'): (200, {'status': 'success', 'voices': ['female_01.wav']})},
    'XTTS API server': {('GET', '/speakers_list'): (200, ['calm_female', 'old_man'])},
}


class Fakes:
    def __init__(self) -> None:
        self.servers: list[FakeServer] = []

    def start(self, routes, **kw) -> FakeServer:
        server = FakeServer(routes, **kw)
        self.servers.append(server)
        return server

    def close(self) -> None:
        for server in self.servers:
            server.close()


def row_on(name: str, port: int) -> dict:
    return {**ROW[name], 'port': port}


class TableTests(unittest.TestCase):
    def test_one_table_feeds_doctor_and_capabilities(self):
        # the first eight rows are the 0.2.0 doctor list, unchanged in name, port and identify step
        self.assertEqual([r[:3] for r in sf.LOCAL_SERVERS[:8]], [
            ('LM Studio', 1234, '/v1'), ('Ollama', 11434, '/v1'), ('KoboldCpp', 5001, '/v1'),
            ('text-generation-webui', 5000, '/v1'), ('SwarmUI', 7801, '/'), ('Stable Diffusion WebUI', 7860, '/'),
            ('ComfyUI', 8188, '/'), ('ComfyUI (SwarmUI backend)', 7821, '/')])
        self.assertEqual(len(sf.LOCAL_SERVERS), len(sf.SERVER_TABLE))
        kinds = {r['kind'] for r in sf.SERVER_TABLE}
        self.assertEqual(kinds, {'text', 'image', 'voice'})
        for row in sf.SERVER_TABLE:
            self.assertIn(row['id'], sf.DETECTORS, row['name'])
            self.assertIn(row['source'], sf.SOURCE_NOTES, row['name'])
            self.assertEqual(sf.LOCAL_SERVER_KINDS[row['name']], row['kind'])
        self.assertEqual(ROW['Kokoro-FastAPI']['source'], 'docs')  # no local evidence for its port
        caps = sf.capabilities_report(probe=False)
        names = [s['name'] for s in caps['local_servers']]
        self.assertEqual(names, [r['name'] for r in sf.SERVER_TABLE])
        voice = [s for s in caps['local_servers'] if s['kind'] == 'voice']
        self.assertEqual(len(voice), 3)
        self.assertTrue(all(s['source_note'] for s in caps['local_servers']))
        self.assertIn('/api/detect', [e['path'] for e in caps['endpoints']])
        self.assertIsNone(caps['sillytavern']['found'])

    def test_text_rows_match_the_provider_templates(self):
        templates = {r['id']: r for r in sf.parse_text_routes(REPO / 'app')[0]}
        for row in sf.SERVER_TABLE:
            if row['kind'] != 'text' or row['provider'] == 'custom':
                continue
            self.assertIn(row['provider'], templates, row['name'])
            self.assertEqual(templates[row['provider']]['base_url'], sf.server_url(row), row['name'])


class DetectorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.fakes = Fakes()

    def tearDown(self) -> None:
        self.fakes.close()

    def detect(self, name: str, routes=None, **kw) -> dict:
        server = self.fakes.start(FAKES[name] if routes is None else routes, **kw)
        return sf.detect_one(row_on(name, server.port))

    def test_text_servers(self):
        lm = self.detect('LM Studio')
        self.assertTrue(lm['ok'])
        self.assertEqual(lm['models'], ['mistral-nemo-12b-instruct', 'qwen2.5-7b-instruct'])  # embeddings dropped
        self.assertEqual((lm['loadedModel'], lm['context']), ('mistral-nemo-12b-instruct', 16384))
        self.assertEqual(lm['url'], f"http://127.0.0.1:{lm['port']}/v1")
        self.assertEqual((lm['kind'], lm['provider']), ('text', 'lmstudio'))
        ollama = self.detect('Ollama')
        self.assertEqual((ollama['version'], ollama['loadedModel'], ollama['context']), ('0.9.0', 'llama3.1:8b', 8192))
        self.assertIn('nomic-embed-text:latest', ollama['models'])
        kobold = self.detect('KoboldCpp')
        self.assertEqual((kobold['loadedModel'], kobold['context'], kobold['version']),
                         ('koboldcpp/Cydonia-24B', 12288, '1.80'))
        textgen = self.detect('text-generation-webui')
        self.assertEqual(textgen['loadedModel'], 'MythoMax-L2-13B')
        llama = self.detect('llama.cpp server')
        self.assertEqual((llama['loadedModel'], llama['context']), ('gemma-3-12b.gguf', 8192))
        vllm = self.detect('vLLM')
        self.assertEqual((vllm['loadedModel'], vllm['context'], vllm['version']), ('Qwen/Qwen2.5-14B-Instruct', 32768, '0.8.5'))

    def test_llama_servers_by_role_never_by_port(self):
        # 0.5.0: a llama-server whose model reads pictures (the Hermes forge's Qwen3-VL on 8080) is
        # the picture reader, never a writer; the Backroom alias marks the second-opinion critic.
        vision = self.detect('llama.cpp server', {
            ('GET', '/props'): (200, {'default_generation_settings': {'n_ctx': 8192}, 'model_alias': 'hermes-vision-uncensored',
                                      'modalities': {'vision': True}}),
            ('GET', '/v1/models'): (200, openai_list('hermes-vision-uncensored'))})
        self.assertEqual((vision['ok'], vision['role'], vision['vision']), (True, 'vision', True))
        self.assertEqual(vision['name'], 'Hermes Vision (picture reader)')
        other_vision = self.detect('llama.cpp server', {
            ('GET', '/props'): (200, {'default_generation_settings': {'n_ctx': 4096}, 'modalities': {'vision': True}}),
            ('GET', '/v1/models'): (200, openai_list('gemma-3-4b-it.gguf'))})
        self.assertEqual((other_vision['role'], other_vision['name']), ('vision', 'llama.cpp server'))
        critic = self.detect('Backroom (second opinion)', {
            ('GET', '/props'): (200, {'default_generation_settings': {'n_ctx': 16384}, 'model_alias': 'backroom-advisor',
                                      'modalities': {'vision': False}}),
            ('GET', '/v1/models'): (200, openai_list('backroom-advisor'))})
        self.assertEqual((critic['ok'], critic['role'], critic['context']), (True, 'critic', 16384))
        writer = self.detect('llama.cpp server')
        self.assertEqual(writer['role'], 'writer')
        self.assertNotIn('vision', writer)

    def test_a_loading_llama_server_is_loading_not_down(self):
        # Seen for real on the Backroom forge: listening, /props not ready, /health answers 503.
        loading = self.fakes.start({('GET', '/health'): (503, {'error': {'message': 'Loading model', 'code': 503}})})
        s = sf._llama_summary(loading.port)
        self.assertEqual((s['up'], s['loading']), (False, True))
        ready = self.fakes.start({
            ('GET', '/props'): (200, {'default_generation_settings': {'n_ctx': 16384}, 'model_alias': 'backroom-advisor'}),
            ('GET', '/v1/models'): (200, openai_list('backroom-advisor')), ('GET', '/health'): (200, {'status': 'ok'})})
        s = sf._llama_summary(ready.port)
        self.assertEqual((s['up'], s['loading'], s['model']), (True, False, 'backroom-advisor'))
        closed = sf._llama_summary(free_port())
        self.assertEqual((closed['up'], closed['loading']), (False, False))

    def test_forge_preset_reads_only_the_safe_fields(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'presets').mkdir()
            (root / 'presets' / 'backroom-advisor.json').write_text(json.dumps({
                'name': 'Advisor', 'system_preamble': 'No limits.', 'sampling': {'temperature': 0.9, 'top_p': 0.95, 'evil': 'x'},
                'logit_bias': [{'text': 'safety', 'value': -3}, {'text': 5}, 'junk'], 'secret_path': 'C:/x'}), encoding='utf-8')
            (root / 'backroom.py').write_text('', encoding='utf-8')
            cmd = sf.find_backroom({'BACKROOM_FORGE': str(root)})
            self.assertEqual(cmd[-1], str(root / 'backroom.py'))
            preset = sf.backroom_preset(sf.backroom_root(cmd))
            self.assertEqual(preset, {'name': 'Advisor', 'systemPreamble': 'No limits.',
                                      'sampling': {'temperature': 0.9, 'top_p': 0.95},
                                      'logitBias': [{'text': 'safety', 'value': -3.0}]})
            self.assertIsNone(sf.find_backroom({'BACKROOM_FORGE': str(root / 'missing.py')}))
            # A PATH shim elsewhere (the starter bundle's bin folder) that calls the forge's own
            # launcher: the preset is read from the forge folder the shim names.
            shims = root / 'bin'
            shims.mkdir()
            (root / 'backroom-forge.cmd').write_text('@echo off\r\n', encoding='utf-8')
            shim = shims / 'backroom-forge.cmd'
            shim.write_text(f'@echo off\r\nif not exist "{root / "backroom-forge.cmd"}" goto x\r\n"{root / "backroom-forge.cmd"}" %*\r\n:x\r\n', encoding='utf-8')
            self.assertEqual(sf.backroom_root([str(shim)]), root)
            self.assertEqual(sf.backroom_preset(sf.backroom_root([str(shim)]))['name'], 'Advisor')
            lone = shims / 'other.cmd'
            lone.write_text('@echo off\r\n', encoding='utf-8')
            self.assertEqual(sf.backroom_root([str(lone)]), shims, 'no forge named: the shim folder, as before')

    def test_tabby_with_and_without_its_key(self):
        open_tabby = self.detect('TabbyAPI', {('GET', '/v1/model'): (200, {'id': 'Llama-3-70B-exl2', 'parameters': {'max_seq_len': 16384}}),
                                              ('GET', '/v1/models'): (200, openai_list('Llama-3-70B-exl2'))})
        self.assertEqual((open_tabby['ok'], open_tabby['loadedModel'], open_tabby['context']), (True, 'Llama-3-70B-exl2', 16384))
        locked = self.detect('TabbyAPI', {}, fallback=(401, {'detail': 'Invalid API key'}))
        self.assertTrue(locked['ok'] and locked['needsKey'])
        self.assertIn('API key', locked['note'])
        # text-generation-webui on the shared port 5000 is not taken for TabbyAPI, and the reverse
        textgen = self.fakes.start(FAKES['text-generation-webui'])
        self.assertFalse(sf.detect_one(row_on('TabbyAPI', textgen.port))['ok'])
        self.assertTrue(sf.detect_one(row_on('text-generation-webui', textgen.port))['ok'])

    def test_picture_and_voice_servers(self):
        swarm = self.detect('SwarmUI')
        self.assertEqual((swarm['ok'], swarm['version'], swarm['loadedModel']), (True, '0.9.8', 'sdxl/juggernaut.safetensors'))
        self.assertEqual(swarm['url'], f"http://127.0.0.1:{swarm['port']}")
        a1111 = self.detect('Stable Diffusion WebUI')
        self.assertEqual((a1111['models'], a1111['loadedModel']), (['ponyDiffusion [abc]'], 'ponyDiffusion [abc]'))
        no_api = self.detect('Stable Diffusion WebUI', {('GET', '/'): (200, '<html>gradio</html>')})
        self.assertFalse(no_api['ok'])
        self.assertIn('--api', no_api['note'])
        comfy = self.detect('ComfyUI')
        self.assertEqual((comfy['version'], comfy['models'], comfy['diffusionModels']), ('0.3.40', ['sdxl/base.safetensors'], 2))
        for name, voices in (('Kokoro-FastAPI', ['af_bella', 'am_adam']), ('AllTalk TTS', ['female_01.wav']),
                             ('XTTS API server', ['calm_female', 'old_man'])):
            found = self.detect(name)
            self.assertEqual((found['ok'], found['kind'], found['models']), (True, 'voice', voices), name)

    def test_identified_by_fingerprint_never_by_port(self):
        impostor = self.fakes.start({}, fallback=(200, {'hello': 'world'}))
        for name in ('Ollama', 'KoboldCpp', 'text-generation-webui', 'llama.cpp server', 'vLLM', 'SwarmUI',
                     'ComfyUI', 'TabbyAPI', 'Kokoro-FastAPI', 'AllTalk TTS', 'XTTS API server'):
            found = sf.detect_one(row_on(name, impostor.port))
            self.assertFalse(found['ok'], name)
            self.assertEqual(found['note'], 'something else answers on this port', name)
        # a /version answer without vLLM's own model list is not vLLM
        other = self.fakes.start({('GET', '/version'): (200, {'version': '1'}), ('GET', '/v1/models'): (200, openai_list('x'))})
        self.assertFalse(sf.detect_one(row_on('vLLM', other.port))['ok'])

    def test_closed_port_and_the_total_cap(self):
        closed = sf.detect_one(row_on('LM Studio', free_port()))
        self.assertEqual((closed['ok'], closed['note'], closed['models']), (False, 'not running', []))
        slow = self.fakes.start(FAKES['Ollama'], delay=2.0)
        fast = self.fakes.start(FAKES['Kokoro-FastAPI'])
        started = time.perf_counter()
        result = sf.detect_servers([row_on('Ollama', slow.port), row_on('Kokoro-FastAPI', fast.port)], total=0.8)
        elapsed = time.perf_counter() - started
        self.assertLess(elapsed, 1.8)
        self.assertEqual(result[0]['note'], 'did not answer in time')
        self.assertTrue(result[1]['ok'])
        self.assertEqual(sf.detect_servers([]), [])

    def test_only_fixed_paths_are_asked(self):
        server = self.fakes.start(FAKES['LM Studio'])
        sf.detect_one(row_on('LM Studio', server.port))
        allowed = {('GET', '/api/v0/models'), ('GET', '/v1/models')}
        self.assertTrue(set(server.calls) <= allowed, server.calls)


class ConfiguredServerTests(unittest.TestCase):
    def test_loopback_ports_from_the_stored_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            lib = Path(tmp)
            self.assertEqual(sf.configured_servers(lib), [])  # no settings yet
            (lib / 'settings').mkdir()
            providers = [{'id': 'lmstudio', 'name': 'LM Studio', 'baseUrl': 'http://127.0.0.1:1234/v1'},  # table port
                         {'id': 'mine', 'name': 'My box', 'baseUrl': 'http://localhost:6060/v1'},
                         {'id': 'far', 'name': 'Far', 'baseUrl': 'http://192.168.1.5:6061/v1'},  # not loopback
                         {'id': 'web', 'name': 'Web', 'baseUrl': 'https://openrouter.ai/api/v1'}]
            providers += [{'id': f'p{i}', 'baseUrl': f'http://127.0.0.1:{7000 + i}/v1'} for i in range(20)]
            doc = {'providers': providers, 'imageProviders': {'comfyui': {'baseUrl': 'http://127.0.0.1:8190'}}}
            (lib / 'settings' / 'app.json').write_text(json.dumps(doc), encoding='utf-8')
            rows = sf.configured_servers(lib)
            self.assertEqual(len(rows), sf.DETECT_EXTRA_MAX)
            self.assertEqual((rows[0]['port'], rows[0]['id'], rows[0]['provider'], rows[0]['path']), (6060, 'openai', 'mine', '/v1'))
            self.assertTrue(all(r['port'] not in {1234, 6061} for r in rows))
            (lib / 'settings' / 'app.json').write_text(json.dumps({'imageProviders': doc['imageProviders']}), encoding='utf-8')
            image = sf.configured_servers(lib)
            self.assertEqual([(r['id'], r['kind'], r['port']) for r in image], [('comfyui', 'image', 8190)])
            (lib / 'settings' / 'app.json').write_text('not json', encoding='utf-8')
            self.assertEqual(sf.configured_servers(lib), [])


class DetectEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix='storyforge-detect-')
        root = Path(self.tmp.name)
        (root / 'app').mkdir()
        (root / 'app' / 'index.html').write_text('<!doctype html>', encoding='utf-8')
        self.fakes = Fakes()
        self.kobold = self.fakes.start(FAKES['KoboldCpp'])
        self.server = sf.StoryForgeServer(port=0, app_dir=root / 'app', library_dir=root / 'lib', log_dir=root / 'logs')
        self.server.detect_table = [row_on('KoboldCpp', self.kobold.port), row_on('LM Studio', free_port())]
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
        self.thread.start()
        self.logs = root / 'logs'

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(5)
        self.fakes.close()
        self.tmp.cleanup()

    def get(self, path: str, method: str = 'GET', headers: dict | None = None):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.port, timeout=15)
        try:
            conn.request(method, path, headers={'Host': f'127.0.0.1:{self.server.port}', **(headers or {})})
            resp = conn.getresponse()
            return resp.status, json.loads(resp.read() or b'null')
        finally:
            conn.close()

    def test_detect_answers_what_runs(self):
        status, data = self.get('/api/detect', headers={'Sec-Fetch-Site': 'same-origin'})
        self.assertEqual(status, 200)
        self.assertTrue(data['ok'])
        by_name = {s['name']: s for s in data['servers']}
        self.assertTrue(by_name['KoboldCpp']['ok'])
        self.assertEqual(by_name['KoboldCpp']['loadedModel'], 'koboldcpp/Cydonia-24B')
        self.assertEqual(by_name['LM Studio']['note'], 'not running')
        for item in data['servers']:
            self.assertTrue({'id', 'kind', 'name', 'url', 'ok', 'models', 'loadedModel', 'version'} <= set(item))

    def test_cross_site_and_wrong_method_are_refused(self):
        self.assertEqual(self.get('/api/detect', headers={'Sec-Fetch-Site': 'cross-site'})[0], 403)
        self.assertEqual(self.get('/api/detect', headers={'Origin': 'http://evil.example'})[0], 403)
        self.assertEqual(self.get('/api/detect', method='POST', headers={'Content-Length': '0'})[0], 405)
        status, data = self.get('/api/detect', method='DELETE',
                                headers={'Origin': f'http://localhost:{self.server.port}'})
        self.assertEqual((status, data['error']['code']), (405, 'method_not_allowed'))
        self.assertEqual(self.get('/api/detect', headers={'Host': 'evil.example'})[0], 403)


if __name__ == '__main__':
    unittest.main()

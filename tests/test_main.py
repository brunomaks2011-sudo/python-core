"""Проверки локального сервера: python -m unittest tests.test_main"""
import json
import threading
import time
import unittest
import urllib.error
import urllib.request

from main import Relay, make_server


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = make_server("127.0.0.1", 0)
        cls.url = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def get(self, path):
        with urllib.request.urlopen(self.url + path, timeout=5) as r:
            return r.status, r.headers, r.read()

    def post(self, path, body):
        request = urllib.request.Request(self.url + path, data=body, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as error:
            with error:
                return error.code, json.loads(error.read())

    def test_static_types(self):
        for path, kind in (("/", "text/html"), ("/js/main.js", "text/javascript"), ("/css/game.css", "text/css"), ("/data/map.json", "application/json")):
            status, headers, body = self.get(path)
            self.assertEqual(status, 200, path)
            self.assertTrue(headers["Content-Type"].startswith(kind), path)
            self.assertGreater(len(body), 100)

    def test_outside_files_are_closed(self):
        for path in ("/../main.py", "/%2e%2e/main.py", "/../.git/config"):
            with self.assertRaises(urllib.error.HTTPError) as caught:
                self.get(path)
            self.assertEqual(caught.exception.code, 404)
            caught.exception.close()

    def test_relay_delivers_to_the_other_player_only(self):
        start = json.loads(self.get("/api/relay/ABCDE?at=-1&me=one")[2])
        self.assertEqual(start["m"], [])
        got = {}
        reader = threading.Thread(target=lambda: got.update(json.loads(self.get(f"/api/relay/ABCDE?at={start['at']}&me=one")[2])))
        reader.start()
        time.sleep(0.15)
        self.assertEqual(self.post("/api/relay/ABCDE?me=two", b'[{"t":"hi"},{"t":"cmd","n":2}]'), (200, {"ok": 1}))
        reader.join(5)
        self.assertEqual([m["t"] for m in got["m"]], ["hi", "cmd"])
        mine = Relay()
        mine.WAIT = 0
        mine.post("ABCDE", "one", [1])
        self.assertEqual(mine.poll("ABCDE", "one", 0)["m"], [])

    def test_bad_requests(self):
        self.assertEqual(self.post("/api/relay/ABCDE?me=two", b"{}")[0], 400)
        self.assertEqual(self.post("/api/relay/ABCDE?me=two", b"not json")[0], 400)
        self.assertEqual(self.post("/api/relay/abc", b"[]")[0], 400)


if __name__ == "__main__":
    unittest.main()

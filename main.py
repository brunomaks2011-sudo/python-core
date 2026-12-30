"""AIR DEFENSE COMMAND: локальный запуск игры.

    python main.py                 открыть игру в браузере на этом компьютере
    python main.py --lan           разрешить подключение соперника из локальной сети
    python main.py --port 9000     другой порт

Нужен только Python 3.8+, сторонние библиотеки не требуются.
"""
from __future__ import annotations

import argparse
import json
import re
import socket
import threading
import time
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

GAME = Path(__file__).resolve().parent / "game"


class Relay:
    """Пересылает команды двух игроков. Партию считают браузеры, сервер хранит только хвост сообщений."""

    KEEP = 400            # сообщений в хвосте комнаты
    IDLE = 30 * 60        # секунд до удаления пустующей комнаты
    MAX_ROOMS = 64
    WAIT = 20             # длительность долгого запроса, с

    def __init__(self) -> None:
        self.rooms: dict[str, dict] = {}
        self.cond = threading.Condition()

    def _room(self, code: str) -> dict | None:
        now = time.monotonic()
        for key in [k for k, r in self.rooms.items() if now - r["used"] > self.IDLE]:
            del self.rooms[key]
        room = self.rooms.get(code)
        if room is None:
            if len(self.rooms) >= self.MAX_ROOMS:
                return None
            room = self.rooms[code] = {"n": 0, "log": [], "used": now}
        room["used"] = now
        return room

    def post(self, code: str, sender: str, messages: list) -> bool:
        with self.cond:
            room = self._room(code)
            if room is None:
                return False
            for message in messages:
                room["n"] += 1
                room["log"].append((room["n"], sender, message))
            del room["log"][: -self.KEEP]
            self.cond.notify_all()
            return True

    def poll(self, code: str, reader: str, at: int) -> dict | None:
        """Ждёт сообщения соперника. at = -1 означает «с текущего места»."""
        end = time.monotonic() + self.WAIT
        with self.cond:
            while True:
                room = self._room(code)
                if room is None:
                    return None
                if at < 0:
                    return {"at": room["n"], "m": []}
                fresh = [m for n, who, m in room["log"] if n > at and who != reader]
                left = end - time.monotonic()
                if fresh or left <= 0:
                    return {"at": room["n"], "m": fresh}
                self.cond.wait(left)


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    # явные типы: в Windows реестр может отдать .js как text/plain, и модули не загрузятся
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".css": "text/css",
        ".html": "text/html; charset=utf-8",
        ".webp": "image/webp",
        ".woff2": "font/woff2",
    }
    PATH = re.compile(r"^/api/relay(?:/([A-Z]{4,6}))?$")
    MAX_BODY = 512 * 1024

    def __init__(self, *args, relay: Relay, **kw) -> None:
        self.relay = relay
        super().__init__(*args, **kw)

    def log_message(self, *args) -> None:   # тихий режим
        pass

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def _json(self, data, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _relay(self):
        url = urlsplit(self.path)
        match = self.PATH.match(url.path)
        if not match:
            return None
        query = parse_qs(url.query)
        me = re.sub(r"\W", "", query.get("me", [""])[0])[:16]
        try:
            at = int(query.get("at", ["-1"])[0])
        except ValueError:
            at = -1
        return match.group(1), me, at

    def do_GET(self) -> None:
        call = self._relay()
        if call is None:
            super().do_GET()
            return
        code, me, at = call
        if code is None:
            self._json({"adc": 1})
            return
        answer = self.relay.poll(code, me, at)
        self._json(answer or {"error": "слишком много партий"}, 200 if answer else 503)

    def do_POST(self) -> None:
        call = self._relay()
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            size = -1
        if call is None or call[0] is None or not 0 < size <= self.MAX_BODY:
            self.close_connection = True
            self._json({"error": "неверный запрос"}, 400)
            return
        try:
            messages = json.loads(self.rfile.read(size))
        except ValueError:
            messages = None
        if not isinstance(messages, list) or len(messages) > 64:
            self._json({"error": "ожидался список сообщений"}, 400)
            return
        self._json({"ok": 1} if self.relay.post(call[0], call[1], messages) else {"error": "слишком много партий"})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False   # иначе Windows позволит двум программам занять один порт

    def handle_error(self, request, client_address) -> None:
        pass                      # браузер закрыл вкладку посреди ответа


def make_server(host: str, port: int, tries: int = 20) -> Server:
    """Первый свободный порт, начиная с port. Порт 0 выбирает система."""
    handler = partial(Handler, directory=str(GAME), relay=Relay())
    for shift in range(tries if port else 1):
        try:
            return Server((host, port + shift), handler)
        except OSError as error:
            last = error
    raise SystemExit(f"Не удалось занять порт {port}: {last}")


def lan_address() -> str:
    """Адрес компьютера в локальной сети. Данные при этом никуда не отправляются."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            probe.connect(("192.0.2.1", 9))
            return probe.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def main() -> None:
    parser = argparse.ArgumentParser(description="AIR DEFENSE COMMAND: запуск игры в браузере")
    parser.add_argument("--port", type=int, default=8000, help="порт, по умолчанию 8000")
    parser.add_argument("--lan", action="store_true", help="открыть доступ сопернику из локальной сети")
    parser.add_argument("--no-browser", action="store_true", help="не открывать браузер")
    args = parser.parse_args()
    if not (GAME / "index.html").is_file():
        raise SystemExit(f"Не найдена папка с игрой: {GAME}")
    server = make_server("0.0.0.0" if args.lan else "127.0.0.1", args.port)
    port = server.server_address[1]
    url = f"http://127.0.0.1:{port}/"
    print(f"AIR DEFENSE COMMAND запущена: {url}")
    if args.lan:
        print(f"Адрес для соперника в локальной сети: http://{lan_address()}:{port}/")
    print("Остановить: Ctrl+C")
    if not args.no_browser:
        threading.Timer(0.4, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nИгра остановлена")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

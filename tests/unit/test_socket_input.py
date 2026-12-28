"""What a viewer sends over its live socket (real sockets, the real Handler)."""
import os
import socket
import threading
import time

os.environ.setdefault("PITWALL_NO_SANDBOX", "1")

import pytest

import server as S

MASK = b"\1\2\3\4"


@pytest.fixture
def live():
    srv = S.ThreadingHTTPServer(("127.0.0.1", 0), S.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    c = socket.create_connection(srv.server_address, timeout=0.2)
    c.sendall(b"GET /api/ws?v=4 HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: AAAA\r\n\r\n")
    yield c
    c.close()
    srv.shutdown()
    srv.server_close()


def stays_open(c, seconds=2.0):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if not c.recv(65536):
                return False
        except socket.timeout:
            pass
        except ConnectionError:
            return False
    return True


def frame(op, size, body=b""):
    n = bytes([0x80 | size]) if size < 126 else b"\xfe" + size.to_bytes(2, "big") if size < 65536 else b"\xff" + size.to_bytes(8, "big")
    return bytes([0x80 | op]) + n + MASK + bytes(b ^ MASK[i % 4] for i, b in enumerate(body))


def test_what_a_page_sends_is_fine(live):
    live.sendall(frame(1, 9, b'{"sel":1}') + frame(1, 3000, b"x" * 3000) + frame(9, 2, b"hi"))
    assert stays_open(live)


@pytest.mark.parametrize("size", (70000, 1 << 40, (1 << 64) - 1))
def test_a_message_longer_than_any_the_page_sends_ends_the_connection(live, size):
    live.sendall(frame(1, size, b"x" * 100))
    assert not stays_open(live)

"""A request's body belongs to that request, whether the server had a use for it or not, and its answer always arrives
(real sockets, the real Handlers of the Grand Prix and the rally server)."""
import os
import socket
import threading
import time

os.environ.setdefault("PITWALL_NO_SANDBOX", "1")

import pytest

import server as S

BODY = b'{"a": 1,\r\n "b": 2}\r\n\r\n'


def serve(module):
    srv = module.ThreadingHTTPServer(("127.0.0.1", 0), module.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


@pytest.fixture(scope="module")
def main_port():
    srv = serve(S)
    yield srv.server_address[1]
    srv.shutdown()
    srv.server_close()


@pytest.fixture(scope="module")
def rally_port():
    import rally.server as R
    srv = serve(R)
    yield srv.server_address[1]
    srv.shutdown()
    srv.server_close()


@pytest.fixture(params=("main", "rally"))
def each(request, main_port, rally_port):
    """(port, a path that answers a POST with an error at once, that error, a path that answers a GET with 200)"""
    return (main_port, "/api/my/livery", 401, "/api/me") if request.param == "main" \
        else (rally_port, "/api/livery/parts", 401, "/api/params")


def talk(port, raw, parts=1, more=False):
    """Send `raw` and return the status codes of every answer until the server closes (more = the client doesn't say that this was all)."""
    c = socket.create_connection(("127.0.0.1", port), timeout=20)
    out = b""
    try:
        for i in range(parts):
            c.sendall(raw[len(raw) * i // parts:len(raw) * (i + 1) // parts])
        if not more:
            c.shutdown(socket.SHUT_WR)
        while True:
            got = c.recv(65536)
            if not got:
                break
            out += got
    except ConnectionError:
        pass
    finally:
        c.close()
    return [int(x[:3]) for x in out.split(b"HTTP/1.1 ")[1:]]


def request(method, path, body=b"", *extra):
    return ("%s %s HTTP/1.1\r\n" % (method, path) + "".join(h + "\r\n" for h in ("Host: x", *extra)) + "\r\n").encode() + body


def length(body):
    return "Content-Length: %d" % len(body)


@pytest.mark.parametrize("parts", (1, 5))
def test_the_connection_goes_on_after_an_early_answer(each, parts):
    port, path, code, ok = each
    one = request("POST", path, BODY, length(BODY))
    assert talk(port, one + one + request("GET", ok), parts) == [code, code, 200]


def test_a_body_with_a_get_is_dropped_as_well(each):
    port, _, _, ok = each
    assert talk(port, request("GET", ok, BODY, length(BODY)) + request("GET", ok)) == [200, 200]


def test_the_answer_arrives_although_the_connection_closes(each):
    """A client that closes after each request (Python's urllib) and whose body comes a moment after its headers."""
    port, path, code, _ = each
    body = b"{" + b" " * 3000 + b"}"
    c = socket.create_connection(("127.0.0.1", port), timeout=5)
    c.sendall(request("POST", path, b"", length(body), "Connection: close"))
    time.sleep(0.3)
    c.sendall(body)
    time.sleep(0.1)
    c.sendall(b"")
    got = c.recv(65536)          # (raises where the connection was reset)
    c.close()
    assert got.startswith(b"HTTP/1.1 %d " % code)


@pytest.mark.parametrize("extra", (
    ("Transfer-Encoding: chunked",), ("Transfer-Encoding: chunked", "Content-Length: 4"), ("Content-Length: -1",), ("Content-Length: 1e3",),
    ("Content-Length: " + "9" * 5000,), ("Content-Length: 5", "Content-Length: 23")))
def test_a_body_whose_length_is_unclear_gets_one_answer(each, extra):
    port, path, code, ok = each
    assert talk(port, request("POST", path, BODY, *extra) + request("GET", ok), more=True) == [400]


def test_a_get_through_a_proxy_that_sends_chunks_is_answered(each):
    port, _, _, ok = each
    assert talk(port, request("GET", ok, b"0\r\n\r\n", "Transfer-Encoding: chunked"), more=True) == [200]


def test_ordinary_requests_stay_on_one_connection(each):
    port, path, code, ok = each
    empty = request("POST", path, b"", "Content-Length:")
    assert talk(port, request("GET", ok) + empty + request("OPTIONS", path) + request("GET", ok)) == [200, code, 204, 200]


def test_a_body_too_large_for_the_analytics(main_port):
    big = BODY * (S.ANL.MAX_BODY // len(BODY) + 2)
    assert talk(main_port, request("POST", "/api/t", big, length(big))) == [413]

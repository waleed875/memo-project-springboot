"""CI-only PTY driver for the real OpenSSH password prompt."""
import errno
import os
import pty
import select
import signal
import sys
import time

if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("CI") != "true":
    raise SystemExit("CI only")
password = sys.stdin.buffer.readline().rstrip(b"\r\n")
if not password:
    raise SystemExit("Missing temporary test password")
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", *sys.argv[1:], "--password"])

output = bytearray()
pending = b""
prompts = 0
deadline = time.monotonic() + 300
try:
    while time.monotonic() < deadline:
        readable, _, _ = select.select([fd], [], [], 1)
        if not readable:
            continue
        try:
            chunk = os.read(fd, 65536)
        except OSError as exc:
            if exc.errno == errno.EIO:
                break
            raise
        if not chunk:
            break
        output.extend(chunk)
        pending += chunk.lower()
        while b"password:" in pending:
            _, pending = pending.split(b"password:", 1)
            prompts += 1
            if prompts == 1:
                os.write(fd, password + b"\n")
            else:
                raise RuntimeError("Unexpected repeated authentication prompt")
        pending = pending[-128:]
    else:
        raise TimeoutError("Password upload timed out")
    _, status = os.waitpid(pid, 0)
    pid = None
    if not os.WIFEXITED(status) or os.WEXITSTATUS(status) != 0 or prompts != 1 or b"images imported and verified" not in output:
        raise RuntimeError("Password upload failed")
    print("Real SSH password prompt, single authentication and SCP import verified.")
except Exception:
    sys.stderr.buffer.write(bytes(output[-16000:]).replace(password, b"[redacted]"))
    raise
finally:
    if pid is not None:
        try:
            os.kill(pid, signal.SIGTERM)
            os.waitpid(pid, 0)
        except ProcessLookupError:
            pass
    os.close(fd)

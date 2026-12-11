#!/usr/bin/env python3
import errno
import fcntl
import os
import pty
import re
import select
import signal
import sys
import termios
import tty

SGR_MAP = {
    b"38;2;128;0;0": b"31",
    b"38;2;135;0;0": b"31",
    b"38;2;170;0;0": b"31",
    b"38;5;88": b"31",
    b"38;5;124": b"31",
    b"38;2;215;0;0": b"91",
    b"38;2;255;0;0": b"91",
    b"38;5;160": b"91",
    b"38;2;95;135;0": b"32",
    b"38;5;64": b"32",
    b"38;2;0;128;0": b"95",
    b"38;2;0;136;0": b"95",
    b"38;2;0;170;0": b"95",
    b"38;2;95;175;0": b"95",
    b"38;2;0;255;0": b"95",
    b"38;5;70": b"95",
    b"38;2;128;128;0": b"92",
    b"38;2;170;85;0": b"92",
    b"38;2;215;175;0": b"92",
    b"38;2;255;175;0": b"92",
    b"38;2;255;255;0": b"92",
    b"38;5;136": b"92",
    b"38;5;178": b"92",
    b"38;5;214": b"92",
    b"38;2;0;0;128": b"35",
    b"38;2;0;0;170": b"35",
    b"38;2;0;0;255": b"35",
    b"38;2;30;144;255": b"35",
    b"38;2;128;0;128": b"35",
    b"38;2;255;0;255": b"35",
    b"38;2;0;127;127": b"36",
    b"38;2;0;128;128": b"36",
    b"38;2;0;153;153": b"36",
    b"38;2;0;170;170": b"36",
    b"38;2;95;135;175": b"36",
    b"38;2;0;255;255": b"36",
    b"38;5;67": b"36",
    b"38;2;192;192;192": b"37",
    b"38;2;229;229;229": b"37",
    b"38;2;255;255;255": b"97",
    b"38;2;85;85;85": b"90",
    b"38;2;128;128;128": b"90",
    b"38;2;136;136;136": b"90",
    b"38;2;170;170;170": b"90",
    b"38;5;244": b"90",
    b"38;5;4": b"34",
    b"38;5;12": b"94",
}

PART_RE = re.compile(
    rb"(?:^|(?<=;))("
    + b"|".join(re.escape(k) for k in sorted(SGR_MAP, key=len, reverse=True))
    + rb")(?=$|;)"
)
ADJ_SGR_RE = re.compile(rb"\x1b\[([0-9;:]+)m(?:\x1b\[([0-9;:]+)m)+")
SINGLE_SGR_RE = re.compile(rb"\x1b\[([0-9;:]+)m")
TOKEN_RE = re.compile(
    rb"\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b\[([0-9;:]*)m"
)
TAIL_RE = re.compile(rb"\x1b(?:\[[0-9;:]*|\]8;[^\x07\x1b]{0,512}\x1b?)?\Z")


def coalesce_sgr(match: re.Match[bytes]) -> bytes:
    return b"\x1b[" + b";".join(SINGLE_SGR_RE.findall(match.group(0))) + b"m"


class StreamStyler:
    def __init__(self) -> None:
        self.in_osc8 = False
        self.in_underline = False

    def transform(self, data: bytes) -> bytes:
        if b"\x1b" not in data:
            return data
        data = ADJ_SGR_RE.sub(coalesce_sgr, data)
        return TOKEN_RE.sub(self._on_token, data)

    def _on_token(self, match: re.Match[bytes]) -> bytes:
        osc8_uri = match.group(1)
        if osc8_uri is not None:
            self.in_osc8 = len(osc8_uri) > 0
            return match.group(0)

        params = match.group(2)
        if b"38;" in params:
            params = PART_RE.sub(lambda m: SGR_MAP[m.group(1)], params)

        parts = params.split(b";") if params else [b"0"]
        out: list[bytes] = []
        i = 0
        n = len(parts)
        while i < n:
            p = parts[i]
            if p in (b"38", b"48") and i + 1 < n:
                mode = parts[i + 1]
                step = 5 if mode == b"2" else (3 if mode == b"5" else 2)
                out.extend(parts[i : i + step])
                i += step
                continue
            if p in (b"", b"0", b"24", b"4:0"):
                self.in_underline = False
            elif p == b"4" or p.startswith(b"4:"):
                self.in_underline = True
            out.append(p)
            i += 1

        if (self.in_underline or self.in_osc8) and b"34" in out:
            i = 0
            while i < len(out):
                p = out[i]
                if p in (b"38", b"48") and i + 1 < len(out):
                    mode = out[i + 1]
                    i += 5 if mode == b"2" else (3 if mode == b"5" else 2)
                    continue
                if p == b"34":
                    out[i] = b"96"
                i += 1

        new_params = b";".join(out) if params else b""
        if new_params == match.group(2):
            return match.group(0)
        return b"\x1b[" + new_params + b"m"


def write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        try:
            n = os.write(fd, view)
            view = view[n:]
        except InterruptedError:
            continue
        except BlockingIOError:
            select.select([], [fd], [])


def sync_winsize(src_fd: int, dst_fd: int) -> None:
    try:
        ws = fcntl.ioctl(src_fd, termios.TIOCGWINSZ, b"\x00" * 8)
        fcntl.ioctl(dst_fd, termios.TIOCSWINSZ, ws)
    except OSError:
        pass


def main() -> int:
    osc_set = os.environ.pop("AGY_OSC_SET", "").encode()
    osc_rst = os.environ.pop("AGY_OSC_RST", "").encode()
    orig_tty = termios.tcgetattr(0)
    master_fd, slave_fd = pty.openpty()
    sync_winsize(0, master_fd)

    pid = os.fork()
    if pid == 0:
        os.environ.pop("HERDR_AGENT", None)
        os.close(master_fd)
        os.setsid()
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
        os.dup2(slave_fd, 0)
        os.dup2(slave_fd, 1)
        os.dup2(slave_fd, 2)
        if slave_fd > 2:
            os.close(slave_fd)
        os.execvp(sys.argv[1], sys.argv[1:])

    os.close(slave_fd)
    sig_r, sig_w = os.pipe()
    os.set_blocking(sig_r, False)
    os.set_blocking(sig_w, False)
    prev_wakeup = signal.set_wakeup_fd(sig_w, warn_on_full_buffer=False)

    got_winch = False

    def on_winch(_signum: int, _frame: object) -> None:
        nonlocal got_winch
        got_winch = True

    def forward_term(signum: int, _frame: object) -> None:
        if pid > 0:
            try:
                os.kill(pid, signum)
            except OSError:
                pass

    signal.signal(signal.SIGWINCH, on_winch)
    signal.signal(signal.SIGHUP, forward_term)
    signal.signal(signal.SIGTERM, forward_term)

    styler = StreamStyler()
    pending = b""
    status = 0
    if osc_set:
        write_all(1, osc_set)
    tty.setraw(0, when=termios.TCSADRAIN)

    try:
        stdin_open = True
        while True:
            fds = [master_fd, sig_r]
            if stdin_open:
                fds.append(0)
            timeout = 0.01 if pending else None
            try:
                ready, _, _ = select.select(fds, [], [], timeout)
            except InterruptedError:
                ready = []

            if sig_r in ready:
                try:
                    while os.read(sig_r, 256):
                        pass
                except BlockingIOError:
                    pass

            if got_winch:
                got_winch = False
                sync_winsize(0, master_fd)

            if not ready and pending:
                write_all(1, styler.transform(pending))
                pending = b""

            if 0 in ready:
                try:
                    chunk = os.read(0, 16384)
                except OSError:
                    chunk = b""
                if chunk:
                    write_all(master_fd, chunk)
                else:
                    stdin_open = False

            if master_fd in ready:
                try:
                    chunk = os.read(master_fd, 65536)
                except OSError as exc:
                    if exc.errno == errno.EIO:
                        chunk = b""
                    else:
                        raise
                if not chunk:
                    if pending:
                        write_all(1, styler.transform(pending))
                        pending = b""
                    break
                buf = pending + chunk
                pending = b""
                tail_match = TAIL_RE.search(buf)
                if tail_match and (len(buf) - tail_match.start()) <= 520:
                    pending = buf[tail_match.start() :]
                    buf = buf[: tail_match.start()]
                if buf:
                    write_all(1, styler.transform(buf))

            if pid > 0:
                wpid, wstatus = os.waitpid(pid, os.WNOHANG | os.WUNTRACED)
                if wpid == pid and os.WIFSTOPPED(wstatus):
                    termios.tcsetattr(0, termios.TCSADRAIN, orig_tty)
                    if osc_rst:
                        write_all(1, osc_rst)
                    signal.signal(signal.SIGTSTP, signal.SIG_DFL)
                    os.kill(os.getpid(), signal.SIGTSTP)
                    if osc_set:
                        write_all(1, osc_set)
                    tty.setraw(0, when=termios.TCSADRAIN)
                    sync_winsize(0, master_fd)
                    os.killpg(pid, signal.SIGCONT)
                elif wpid == pid:
                    status = wstatus
                    pid = -1
    finally:
        signal.set_wakeup_fd(prev_wakeup)
        os.close(sig_r)
        os.close(sig_w)
        os.close(master_fd)
        termios.tcsetattr(0, termios.TCSADRAIN, orig_tty)
        if osc_rst:
            write_all(1, osc_rst)
        if pid > 0:
            _, status = os.waitpid(pid, 0)

    if os.WIFEXITED(status):
        return os.WEXITSTATUS(status)
    if os.WIFSIGNALED(status):
        return 128 + os.WTERMSIG(status)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

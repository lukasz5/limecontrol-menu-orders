#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Qualify the packaged plugin on a disposable LimeSurvey CE installation (local MariaDB/MySQL or PostgreSQL).

Example:
  python3 tests/integration/run.py --version 6.15.12 --engine mariadb --archive ~/Downloads/LimeSurvey-6.15.12.tar.gz
  python3 tests/integration/run.py --version 7.10.0 --engine mariadb --archive ~/Downloads/LimeSurvey-7.10.0-261109.tar.gz
  python3 tests/integration/run.py --version 7.16.0 --engine postgres --archive ~/Downloads/limesurvey7.16.0+261221.zip

The runner creates its own database (lcmo_test_<random>) and drops it afterwards unless --keep is given.
Database access: LCMO_MYSQL_DSN (default unix socket /tmp/mysql.sock) or LCMO_PG_DSN (default 127.0.0.1:5432),
LCMO_DB_USER (default: current OS user) and LCMO_DB_PASSWORD (default empty).
"""
import argparse
import base64
import contextlib
import csv
import getpass
import hashlib
import json
import os
import secrets
import shutil
import socket
import socketserver
import subprocess
import tarfile
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
NAME = "LimeControlMenuOrders"
CHECKSUMS = {
    "6.15.12": "809818bb64269691e209870c6e89feef35ef4ee9871fa9f70f4610d20a18a174",
    # GitHub archive of the tag 7.10.0+261109, the same one our Docker kit installs.
    "7.10.0": "372551db149955883c4942d492c6c252ca31e55ad53e0561e1576d6d18e7c217",
    "7.11.0": "cf2df8f0269bfdf9aab10ee4da83b7e259ca3dc854da89ba570669f3c0d9985f",
    "7.16.0": "7f256fcc37f35a406688257d2ac6a370f94c4494a00706f54a504efcfea1f261",
}
THEMES = ["fruity_twentythree", "fruity", "vanilla"]
ADMIN, PASSWORD = "lcmoadmin", "LCMOtest-Cafe-" + secrets.token_hex(6)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_package(dist):
    sums = dict(reversed(line.split("  ")) for line in (dist / "SHA256SUMS").read_text().splitlines() if line.strip())
    package, = dist.glob(f"{NAME}-*.zip")
    if sums.get(package.name) != sha256(package):
        raise ValueError("Package checksum differs from SHA256SUMS")
    with zipfile.ZipFile(package) as archive:
        if any(not member.startswith(NAME + "/") or ".." in Path(member).parts for member in archive.namelist()):
            raise ValueError("Unexpected archive member")
    return package


def extract(version, archive, work):
    if sha256(archive) != CHECKSUMS[version]:
        raise ValueError("LimeSurvey archive checksum mismatch")
    target = work / "src"
    target.mkdir()
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as package:
            package.extractall(target)
    else:
        with tarfile.open(archive) as package:
            package.extractall(target, filter="data")
    tree, = target.iterdir()
    for folder in ("tmp/runtime", "tmp/assets", "tmp/upload", "upload/plugins", "upload/surveys"):
        (tree / folder).mkdir(parents=True, exist_ok=True)
    config = tree / "application/config"
    shutil.copyfile(HERE / "config.php", config / "config.php")
    (config / "security.php").write_text("<?php return ['encryptionnonce'=>'" + secrets.token_hex(24) + "','encryptionsecretboxkey'=>'" + secrets.token_hex(32) + "'];")
    return tree


def database(engine, php):
    user = os.environ.get("LCMO_DB_USER", getpass.getuser())
    if engine == "postgres":
        server = os.environ.get("LCMO_PG_DSN", "pgsql:host=127.0.0.1;port=5432;")
        admin_dsn = server + "dbname=postgres;"
    else:
        server = os.environ.get("LCMO_MYSQL_DSN", "mysql:unix_socket=/tmp/mysql.sock;")
        admin_dsn = server
    name = "lcmo_test_" + secrets.token_hex(6)
    env = {**os.environ, "LCMO_DSN": server + "dbname=" + name + ";", "LCMO_DB_USER": user,
           "LCMO_DB_PASSWORD": os.environ.get("LCMO_DB_PASSWORD", ""), "LCMO_TABLE_PREFIX": "lcmo" + secrets.token_hex(4) + "_",
           "YII_CONSOLE_COMMANDS": str(HERE), "LCMO_ADMIN_DSN": admin_dsn}
    sql = '$p=new PDO(getenv("LCMO_ADMIN_DSN"),getenv("LCMO_DB_USER"),getenv("LCMO_DB_PASSWORD"));$p->exec($argv[2]." DATABASE ".$argv[1]);'
    subprocess.run([php, "-r", sql, name, "CREATE"], env=env, check=True)

    def drop():
        subprocess.run([php, "-r", sql, name, "DROP"], env=env, check=False)
    return env, name, drop


def fixture(tree, env, cmd, *args):
    raw = subprocess.check_output([*cmd, "lcmofixture", *args], cwd=tree, env=env, text=True)
    lines = [line for line in raw.splitlines() if line.startswith("LCMO ")]
    if not lines:
        raise RuntimeError("Fixture failed: " + raw[:1500])
    return json.loads(lines[-1][5:])


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class SmtpSink(socketserver.StreamRequestHandler):
    """Minimal SMTP receiver that stores messages for the notification check."""
    messages = []

    def reply(self, text):
        self.wfile.write((text + "\r\n").encode())

    def handle(self):
        self.reply("220 lcmo-test ESMTP")
        envelope = {"to": [], "data": ""}
        while True:
            line = self.rfile.readline().decode("utf-8", "replace")
            if not line:
                return
            verb = line.strip().split(" ")[0].upper()
            if verb in ("EHLO", "HELO"):
                self.reply("250 lcmo-test")
            elif verb == "RCPT":
                envelope["to"].append(line.split(":", 1)[1].strip().strip("<>"))
                self.reply("250 OK")
            elif verb == "DATA":
                self.reply("354 End with .")
                data = []
                while True:
                    row = self.rfile.readline().decode("utf-8", "replace")
                    if row in (".\r\n", ".\n", ""):
                        break
                    data.append(row)
                envelope["data"] = "".join(data)
                SmtpSink.messages.append(dict(envelope))
                envelope = {"to": [], "data": ""}
                self.reply("250 Queued")
            elif verb == "QUIT":
                self.reply("221 Bye")
                return
            else:
                self.reply("250 OK")


@contextlib.contextmanager
def smtp():
    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), SmtpSink)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server.server_address[1]
    finally:
        server.shutdown()


@contextlib.contextmanager
def http(tree, env, php, log_path):
    address = "127.0.0.1:" + str(free_port())
    with open(log_path, "wb") as log:
        proc = subprocess.Popen([php, "-d", "memory_limit=768M", "-d", "upload_max_filesize=8M", "-d", "post_max_size=16M",
                                 "-S", address, "-t", str(tree)], cwd=tree, env=env, stdout=log, stderr=log)
        try:
            for _ in range(100):
                try:
                    urllib.request.urlopen("http://" + address + "/index.php/admin", timeout=10).close()
                    break
                except OSError:
                    time.sleep(.2)
            yield "http://" + address
        finally:
            proc.terminate()
            proc.wait(timeout=10)


def rpc(base, method, args):
    payload = json.dumps({"method": method, "params": args, "id": 1}).encode()
    request = urllib.request.Request(base + "/index.php/admin/remotecontrol", payload, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=120) as response:
        answer = json.loads(response.read())
    if answer.get("error"):
        raise RuntimeError(f"{method}: {answer['error']}")
    return answer.get("result")


def node(script, *args, env):
    subprocess.run(["node", str(HERE / script), *map(str, args)], cwd=ROOT, env=env, check=True)


def qualify(base, tree, env, cmd, work, report):
    key = rpc(base, "get_session_key", [ADMIN, PASSWORD])
    surveys = {}
    for variant, sid in (("full", 462701), ("bare", 462702), ("noequation", 462703)):
        lss = work / f"{variant}.lss"
        args = [env.get("PHP_BINARY", "php"), str(ROOT / "scripts/example.php"), str(lss), f"--sid={sid}"] + ([] if variant == "full" else [f"--variant={variant}"])
        subprocess.run(args, check=True, stdout=subprocess.DEVNULL)
        imported = rpc(base, "import_survey", [key, base64.b64encode(lss.read_bytes()).decode(), "lss"])
        if not isinstance(imported, int):
            raise RuntimeError(f"Import failed: {imported}")
        surveys[variant] = imported
    report["surveys"] = surveys
    report["question_editor"] = question_editor(base, env, key, surveys)
    activation = rpc(base, "activate_survey", [key, surveys["full"]])
    if not isinstance(activation, dict) or activation.get("status") != "OK":
        raise RuntimeError(f"Activation of the example failed: {activation}")
    blocked = rpc(base, "activate_survey", [key, surveys["noequation"]])
    if isinstance(blocked, dict) and blocked.get("status") == "OK":
        raise RuntimeError("Activation without the validation equation was not blocked")
    report["activation_guard"] = blocked
    env = dict(env, LCMO_ROLE_RUN=secrets.token_hex(5), LCMO_ROLE_PASSWORD=secrets.token_hex(16))
    report["roles"] = fixture(tree, env, cmd, "roles", str(surveys["full"]))
    node("qualify.cjs", base, surveys["full"], surveys["bare"], work, env=env)
    report["browser"] = json.loads((work / "browser-report.json").read_text())

    responses = fixture(tree, env, cmd, "responses", str(surveys["full"]))
    submitted = [row for row in responses if row["submitted"]]
    orders = [json.loads(row["ORDER"]) for row in submitted]
    expected = report["browser"]["expectedOrders"]
    if len(orders) != len(expected):
        raise AssertionError(f"Expected {len(expected)} stored orders, found {len(orders)}: {responses}")
    for stored, want in zip(orders, expected):
        if stored.get("issues") or stored["total"] != want["total"] or stored["table"] != want["table"] or \
                [(line["item"], line.get("variant"), [x["code"] for x in line["extras"]], line["qty"], line["total"]) for line in stored["lines"]] != \
                [tuple(line) for line in want["lines"]]:
            raise AssertionError(f"Stored order differs: {stored} != {want}")
    report["stored_orders"] = orders
    with (work / "export-lines.csv").open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source))
    exported = [(row["item"], row["variant"], row["extras"], row["quantity"], row["line_total"]) for row in rows]
    want_rows = [(line[0], line[1] or "", "|".join(line[2]), str(line[3]), f"{line[4] / 100:.2f}") for order in expected for line in order["lines"]]
    if exported != want_rows:
        raise AssertionError(f"CSV export differs: {exported} != {want_rows}")
    report["csv_rows"] = len(rows)
    mails = [message for message in SmtpSink.messages if "kuchnia@example.invalid" in message["to"]]
    if len(mails) != len(expected):
        raise AssertionError(f"Expected {len(expected)} notifications, got {len(mails)}")
    report["notifications"] = len(mails)

    # The category bar must not hide under the fixed header of LimeSurvey's own survey themes.
    template = rpc(base, "get_survey_properties", [key, surveys["full"], ["template"]])["template"]
    for theme in THEMES:
        if not rpc(base, "set_survey_properties", [key, surveys["full"], {"template": theme}]).get("template"):
            raise AssertionError(f"Survey theme not set: {theme}")
        node("regression.cjs", base, "header", json.dumps({"sid": surveys["full"], "theme": theme}), env=env)
    rpc(base, "set_survey_properties", [key, surveys["full"], {"template": template}])
    report["themes"] = THEMES

    report["regressions"] = regressions(base, tree, env, cmd, work, key)

    def plugin_active():
        return fixture(tree, env, cmd, "state")["active"]
    node("toggle.cjs", base, "deactivate", env=env)
    if not plugin_active():
        raise AssertionError("Plugin was deactivated although surveys still use lcmoValid")
    before = fixture(tree, env, cmd, "responses", str(surveys["full"]))
    for variant in ("full", "bare", "noequation"):
        node("toggle.cjs", base, "detach", surveys[variant], env=env)
    node("toggle.cjs", base, "deactivate", env=env)
    if plugin_active():
        raise AssertionError("Plugin could not be deactivated after detaching all menus")
    if fixture(tree, env, cmd, "responses", str(surveys["full"])) != before:
        raise AssertionError("Responses changed after detaching and deactivating")
    report["deactivation_guard"] = "blocked while attached, allowed after detach, responses intact"
    rpc(base, "release_session_key", [key])


def question_editor(base, env, key, surveys):
    """0.1.1 broke LimeSurvey's own question editor (HTTP 500); saving a question there must keep the menu."""
    def menu(qid):
        return rpc(base, "get_question_properties", [key, qid, ["attributes"]])["attributes"].get("lcmo_menu") or ""
    for variant, attached in (("full", True), ("bare", False)):
        question, = [q for q in rpc(base, "list_questions", [key, surveys[variant]]) if q["title"] == "ORDER"]
        before = menu(int(question["qid"]))
        if bool(before) != attached:
            raise AssertionError(f"Unexpected menu in {variant}: {before[:80]!r}")
        node("question-editor.cjs", base, question["qid"], env=env)
        if menu(int(question["qid"])) != before:
            raise AssertionError(f"Saving the question changed the menu in {variant}")
    return "opens and saves with and without a menu, menu unchanged"


def forged_order():
    line = {"item": "espresso", "name": "FORGED", "extras": [], "qty": 50, "unit": 0, "total": 0}
    return json.dumps({"v": 1, "currency": "PLN", "decimals": 2, "mode": "onsite", "table": "Bar", "tableSource": "signed", "note": "FORGED",
                       "lines": [line], "count": 50, "total": 1, "sig": "0" * 32})


def regressions(base, tree, env, cmd, work, key):
    """Defects found in the 0.1.0 review: forged orders in the address, a full board, reused response numbers, encryption."""
    surveys = {}
    for variant, sid in (("twopages", 462704), ("welcome", 462705), ("encrypted", 462706)):
        lss = work / f"{variant}.lss"
        subprocess.run([env.get("PHP_BINARY", "php"), str(ROOT / "scripts/example.php"), str(lss), f"--sid={sid}", f"--variant={variant}"], check=True, stdout=subprocess.DEVNULL)
        surveys[variant] = rpc(base, "import_survey", [key, base64.b64encode(lss.read_bytes()).decode(), "lss"])
    # Tickets left by an earlier run of the same survey number must not shadow the first real orders.
    fixture(tree, env, cmd, "flood", str(surveys["twopages"]), "3", "stale")
    if fixture(tree, env, cmd, "tickets", str(surveys["twopages"]))["count"] != 3:
        raise AssertionError("Stale tickets were not prepared")
    for variant, sid in surveys.items():
        answer = rpc(base, "activate_survey", [key, sid])
        if not isinstance(answer, dict) or answer.get("status") != "OK":
            raise AssertionError(f"Activation of {variant} failed: {answer}")
    if fixture(tree, env, cmd, "tickets", str(surveys["twopages"]))["count"] != 0:
        raise AssertionError("Activation kept tickets of the previous run")

    # An order in the address must be neither stored as completed nor announced, whatever the page layout.
    for variant in ("twopages", "welcome", "encrypted"):
        sid = surveys[variant]
        names = ["ORDER"] + [f for f in rpc(base, "get_fieldmap", [key, sid]) if f != "id" and rpc_field(base, key, sid, f) == "ORDER"]
        if len(names) < 2:
            raise AssertionError(f"Field name of ORDER not found in {variant}")
        for name in names:
            opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor())
            opener.open(f"{base}/index.php/{sid}?" + urllib.parse.urlencode({name: forged_order(), "newtest": "Y", "lang": "pl"}), timeout=60).read()
            for _ in range(3):
                opener.open(f"{base}/index.php/{sid}?move=movesubmit", timeout=60).read()
        rows = fixture(tree, env, cmd, "responses", str(sid))
        if any(row["submitted"] or "FORGED" in str(row.get("ORDER") or "") for row in rows):
            raise AssertionError(f"Forged order accepted in {variant}: {rows}")
        if fixture(tree, env, cmd, "tickets", str(sid))["count"]:
            raise AssertionError(f"Forged order reached the board in {variant}")

    # The browser places a real order in each survey, then checks the board language.
    node("regression.cjs", base, "orders", json.dumps(surveys), env=env)
    for variant in surveys:
        tickets = fixture(tree, env, cmd, "tickets", str(surveys[variant]))
        if tickets["count"] != 1:
            raise AssertionError(f"Expected one ticket in {variant}, got {tickets}: {fixture(tree, env, cmd, 'responses', str(surveys[variant]))}")
        if (variant == "encrypted") != tickets["payload"].startswith("enc:") or (variant == "encrypted" and "spresso" in tickets["payload"]):
            raise AssertionError(f"Order copy in {variant} has the wrong form: {tickets['payload'][:60]}")
    node("regression.cjs", base, "languages", json.dumps({"sid": surveys["encrypted"]}), env=env)

    # More open orders than the board shows: the newest stay visible and the rest is announced.
    sid = surveys["twopages"]
    last = fixture(tree, env, cmd, "flood", str(sid), "230")["last"]
    node("regression.cjs", base, "full", json.dumps({"sid": sid, "last": last, "hidden": 31}), env=env)
    fixture(tree, env, cmd, "wipe", str(sid))
    node("regression.cjs", base, "empty", json.dumps({"sid": sid}), env=env)
    if fixture(tree, env, cmd, "tickets", str(sid))["count"]:
        raise AssertionError("Copies of deleted responses were kept")
    if not fixture(tree, env, cmd, "resend", str(sid))["ok"]:
        raise AssertionError("A changed order in a reopened response did not reach the board")
    # The retention period also applies to a deactivated survey.
    closed = surveys["encrypted"]
    fixture(tree, env, cmd, "deactivate", str(closed))
    node("regression.cjs", base, "empty", json.dumps({"sid": closed}), env=env)
    if fixture(tree, env, cmd, "tickets", str(closed))["count"] != 1:
        raise AssertionError("A recent order copy was removed after deactivation")
    fixture(tree, env, cmd, "age", str(closed))
    node("regression.cjs", base, "empty", json.dumps({"sid": closed}), env=env)
    if fixture(tree, env, cmd, "tickets", str(closed))["count"]:
        raise AssertionError("Old order copies of a deactivated survey were kept")
    rpc(base, "delete_survey", [key, surveys["welcome"]])
    if fixture(tree, env, cmd, "tickets", str(surveys["welcome"]))["count"]:
        raise AssertionError("Tickets of a deleted survey were kept")
    # Their menus are still attached and would rightly block the deactivation checked later.
    for variant in ("twopages", "encrypted"):
        rpc(base, "delete_survey", [key, surveys[variant]])
    return "address prefill rejected, stale tickets cleared, full board reports hidden orders, encrypted copies, characters lost by the database, reopened responses, counter link without a table, retention after deactivation, panel follows the user's language"


def rpc_field(base, key, sid, field):
    if not hasattr(rpc_field, "maps"):
        rpc_field.maps = {}
    if sid not in rpc_field.maps:
        rpc_field.maps[sid] = rpc(base, "get_fieldmap", [key, sid])
    entry = rpc_field.maps[sid][field]
    return entry.get("title") if isinstance(entry, dict) else None


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", required=True, choices=sorted(CHECKSUMS))
    parser.add_argument("--engine", required=True, choices=["mariadb", "postgres"])
    parser.add_argument("--archive", required=True, type=Path, help="LimeSurvey source archive (.tar.gz for 6.15.12 and 7.10.0, .zip for 7.11.0 and 7.16.0)")
    parser.add_argument("--dist", type=Path, default=ROOT / "dist")
    parser.add_argument("--php", default=os.environ.get("PHP_BINARY", "php"))
    parser.add_argument("--keep", action="store_true", help="keep the work folder and database for inspection")
    parser.add_argument("--report", type=Path)
    options = parser.parse_args()
    report = {"limesurvey": options.version, "engine": options.engine}
    work = Path(tempfile.mkdtemp(prefix="lcmo-ls-"))
    drop = None
    try:
        package = verify_package(options.dist)
        report["package"] = {"file": package.name, "sha256": sha256(package)}
        tree = extract(options.version, options.archive, work)
        env, dbname, drop = database(options.engine, options.php)
        env["LCMO_ADMIN_USER"], env["LCMO_ADMIN_PASSWORD"], env["LCMO_PACKAGE"] = ADMIN, PASSWORD, str(package)
        report["database"] = dbname
        cmd = [options.php, "-d", "memory_limit=768M", "application/commands/console.php"]
        subprocess.run([*cmd, "install", ADMIN, PASSWORD, "Synthetic Admin", "admin@example.invalid", "verbose"], cwd=tree, env=env,
                       check=True, stdout=subprocess.DEVNULL)
        with smtp() as smtp_port:
            fixture(tree, env, cmd, "mail", str(smtp_port))
            with http(tree, env, options.php, work / "php-server.log") as base:
                node("install.cjs", base, env=env)
                report["installation"] = fixture(tree, env, cmd, "state")
                if not report["installation"]["active"] or not report["installation"]["table"]:
                    raise AssertionError(f"Plugin not active after ZIP installation: {report['installation']}")
                qualify(base, tree, env, cmd, work, report)
        report["result"] = "passed"
    except Exception as error:
        report["result"] = f"failed: {error}"
        raise
    finally:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        if options.report:
            options.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        if options.keep:
            print("Kept work folder:", work)
        else:
            if drop:
                drop()
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()

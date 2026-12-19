#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Build the installable plugin ZIP reproducibly (fixed dates, sorted entries) and write SHA256SUMS."""
import argparse
import hashlib
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
NAME = 'LimeControlMenuOrders'
FOLDER = ROOT / NAME
REQUIRED = ('name', 'type', 'author', 'authorUrl', 'supportUrl', 'version', 'license', 'description', 'creationDate', 'lastUpdate')


def manifest():
    xml = ET.parse(FOLDER / 'config.xml')
    for field in REQUIRED:
        if not (xml.findtext('metadata/' + field) or '').strip():
            raise ValueError(f'config.xml: missing metadata/{field}')
    if xml.findtext('metadata/name') != NAME or xml.findtext('metadata/type') != 'plugin':
        raise ValueError('config.xml: incorrect name or type')
    if xml.findtext('metadata/license') != 'GPL-2.0-or-later':
        raise ValueError('config.xml: unexpected licence')
    versions = [node.text for node in xml.findall('compatibility/version')]
    if sorted(v.split('.')[0] for v in versions) != ['6', '7'] or any(not re.fullmatch(r'[0-9]+\.[0-9]+', v) for v in versions):
        raise ValueError('config.xml: compatibility must list one major.minor version for LimeSurvey 6 and 7')
    if not (FOLDER / f'{NAME}.php').is_file():
        raise ValueError('missing plugin entry point')
    version = xml.findtext('metadata/version')
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version or ''):
        raise ValueError('Expected a stable SemVer version')
    return version


def create_archive(target):
    files = {item.relative_to(FOLDER).as_posix(): item for item in FOLDER.rglob('*') if item.is_file()}
    for extra in ('LICENSE', 'README.md', 'README.en.md', 'CHANGELOG.md', 'SECURITY.md', 'examples/kawiarnia-zamowienia.lss'):
        files[extra] = ROOT / extra
    with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
        for relative, item in sorted(files.items()):
            if any(part.startswith('.') for part in Path(relative).parts) or item.is_symlink():
                raise ValueError(f'{item}: unexpected hidden file or symlink')
            entry = ZipInfo(f'{NAME}/{relative}', (2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.compress_type = ZIP_DEFLATED
            archive.writestr(entry, item.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'dist')
    args = parser.parse_args()
    version = manifest()
    if not re.search(r'^## \[' + re.escape(version) + r'\]', (ROOT / 'CHANGELOG.md').read_text(encoding='utf-8'), re.M):
        raise ValueError('Missing changelog entry')
    args.output.mkdir(parents=True, exist_ok=True)
    path = args.output / f'{NAME}-{version}.zip'
    create_archive(path)
    with ZipFile(path) as archive:
        names = archive.namelist()
        if archive.testzip() or any(not p.startswith(NAME + '/') or '..' in p for p in names):
            raise ValueError(f'{path}: invalid content')
        if f'{NAME}/config.xml' not in names or f'{NAME}/{NAME}.php' not in names:
            raise ValueError(f'{path}: manifest or entry point not at the archive root folder')
    line = f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n'
    (args.output / 'SHA256SUMS').write_text(line)
    print(line, end='')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        sys.exit(str(error))

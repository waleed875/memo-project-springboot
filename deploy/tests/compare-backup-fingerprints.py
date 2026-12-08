#!/usr/bin/env python3
"""Compare fingerprint rows; report object names only, never counts or hashes."""
from pathlib import Path
import base64
import os
import sys

def read(path):
    rows = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        parts = line.split("|")
        kind = parts[0]
        # The fingerprint SQL produces table and sequence keys plus these
        # explicitly typed schema rows. Keep all comparison fields unchanged.
        key_len = {"constraint": 4, "index": 3, "view": 3, "routine": 4}.get(kind, 1)
        if len(parts) <= key_len:
            raise ValueError("Unexpected fingerprint row format")
        key = tuple(parts[:key_len])
        if key in rows:
            raise ValueError("Duplicate fingerprint object key")
        rows[key] = tuple(parts[key_len:])
    if not rows:
        raise ValueError("Empty fingerprint")
    return rows

def comparable(key, value):
    if key[0] == 'constraint' and value is not None and len(value) == 2:
        return value[:1]  # second field is optional raw diagnostic text only
    return value

def compare(source, target):
    a, b = read(source), read(target)
    changes = [(key, "missing" if key not in b else "unexpected" if key not in a else "different")
               for key in sorted(a.keys() | b.keys()) if comparable(key, a.get(key)) != comparable(key, b.get(key))]
    if changes:
        print(f"Fingerprint comparison failed: {len(changes)} object(s) differ.", file=sys.stderr)
        for key, status in changes[:30]:
            # No row values, counts, definition text or digests in CI output.
            print(f"{status}: {' / '.join(key)}", file=sys.stderr)
            # Only explicitly enabled for the synthetic Actions fixture. Never emit row data.
            if (key[0] == 'constraint' and os.environ.get('GITHUB_ACTIONS') == 'true'
                    and os.environ.get('CI') == 'true' and os.environ.get('MEMO_CI_SCHEMA_DIAGNOSTICS') == '1'):
                for label, entries in [('source', a), ('restored', b)]:
                    value = entries.get(key, ())
                    if len(value) == 2 and value[1]:
                        print(f"  {label}: {base64.b64decode(value[1], validate=True).decode('utf-8')}", file=sys.stderr)
        return 1
    print("All fingerprint objects match.")
    return 0

if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: compare-backup-fingerprints.py SOURCE TARGET")
    try:
        sys.exit(compare(sys.argv[1], sys.argv[2]))
    except (OSError, UnicodeError, ValueError):
        sys.exit("Unable to compare fingerprint files safely.")

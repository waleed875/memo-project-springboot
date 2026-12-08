#!/usr/bin/env python3
"""Compare fingerprint rows; report object names only, never counts or hashes."""
from pathlib import Path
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

def compare(source, target):
    a, b = read(source), read(target)
    changes = [(key, "missing" if key not in b else "unexpected" if key not in a else "different")
               for key in sorted(a.keys() | b.keys()) if a.get(key) != b.get(key)]
    if changes:
        print(f"Fingerprint comparison failed: {len(changes)} object(s) differ.", file=sys.stderr)
        for key, status in changes[:30]:
            # No row values, counts, definition text or digests in CI output.
            print(f"{status}: {' / '.join(key)}", file=sys.stderr)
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

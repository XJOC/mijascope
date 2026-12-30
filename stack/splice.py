"""Adds the MijaScope service and its volume to LiteLLM's own compose file, as
a person would by hand: the service above the top-level `volumes:`, the volume
name under it."""
import re
import sys
from pathlib import Path

compose, block = Path(sys.argv[1]), Path(sys.argv[2])
# Older releases require a local settings file beside the compose file; the job
# passes the same settings through override.yml instead.
text = re.sub(r"\n    env_file:\n      - (?!path:)[^\n]*", "", compose.read_text())
head, marker, volumes = text.partition("\nvolumes:\n")
if not marker:
    raise SystemExit("no top-level volumes: in the compose file")
compose.write_text(head.rstrip() + "\n\n" + block.read_text().rstrip() + "\n" + marker
                   + volumes.rstrip() + "\n  mijascope_data:\n")

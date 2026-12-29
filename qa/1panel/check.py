"""Checks the app's files for the 1Panel store: every text in every language of
the panel, every variable that the compose file reads, and the version folder.

Usage: check.py <app folder>
"""

import pathlib
import re
import sys

import yaml

LANGUAGES = {
    "en", "zh", "zh-Hant", "zh-hant", "ja", "ko", "ru", "ms",
    "pt-br", "pt-BR", "tr", "es-es", "es-ES", "fa", "lo",
}
# What the panel sets by itself, next to the fields of the form.
FROM_PANEL = {"CONTAINER_NAME"}

app = pathlib.Path(sys.argv[1])
wrong = []


def languages(texts, where):
    if set(texts) != LANGUAGES or not all(str(text).strip() for text in texts.values()):
        wrong.append(f"{where}: {sorted(set(texts) ^ LANGUAGES)}")


about = yaml.safe_load((app / "data.yml").read_text())
extra = about["additionalProperties"]
languages(extra["description"], "data.yml description")
if extra["key"] != app.name:
    wrong.append(f"the key is {extra['key']} in the folder {app.name}")
versions = [folder for folder in app.iterdir() if folder.is_dir()]
for version in versions:
    fields = yaml.safe_load((version / "data.yml").read_text())["additionalProperties"]["formFields"]
    for field in fields:
        for part in ("label", "description"):
            if part in field:
                languages(field[part], f"{version.name} {field['envKey']} {part}")
    text = (version / "docker-compose.yml").read_text()
    read = set(re.findall(r"\$\{(\w+)\}", text))
    asked = {field["envKey"] for field in fields}
    if read != asked | FROM_PANEL:
        wrong.append(f"{version.name}: compose reads {sorted(read)}, the form asks {sorted(asked)}")
    image = yaml.safe_load(text)["services"][app.name]["image"]
    if image.rsplit(":", 1)[1] != "v" + version.name:
        wrong.append(f"{version.name}: the image is {image}")
    print(version.name, image, [field["envKey"] for field in fields])
for folder in (app, *versions):
    print(sorted(path.name for path in folder.iterdir()))
print("\n".join(wrong) or "every text has every language, and the fields match the compose file")
sys.exit(bool(wrong))

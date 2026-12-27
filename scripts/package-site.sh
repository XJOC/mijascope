#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
out=target/site-public
# A fresh directory prevents publishing leftover files from a previous run.
test ! -L target
mkdir -p target
mkdir "$out"
mkdir -p "$out/docs/assets" "$out/frontend/src/assets/fonts" "$out/previews"

copy_asset() {
    local src=$1 dest=$2
    test -f "$src" && test ! -L "$src" || exit 1
    git ls-files --error-unmatch -- "$src" >/dev/null
    cp "$src" "$out/$dest"
}

for file in index.html site.css site.js motion.js _headers robots.txt sitemap.xml indexnow.txt; do
    copy_asset "site/$file" "$file"
done
for file in {dashboard,mobile,data,data-mobile,question,question-mobile}{,-ar}-{dark,light}.png; do
    copy_asset "site/previews/$file" "previews/$file"
done
for src in docs/assets/logo.svg docs/assets/{dashboard,mobile}{,-ar}-{dark,light}.png \
    frontend/src/assets/fonts/{alyamama-arabic,ibm-plex-sans-arabic-latin-{400,500,600},jetbrains-mono-latin}.woff2 \
    frontend/src/assets/fonts/{Alyamama,IBMPlexSansArabic,JetBrainsMono}-OFL.txt; do
    copy_asset "$src" "$src"
done

# Build the public reader separately. Never publish an existing application dist.
test ! -L target/site-demo
(cd frontend && node demo/build.mjs)
mkdir "$out/demo"
cp -R target/site-demo/assets "$out/demo/"
cp target/site-demo/index.html "$out/demo/"
copy_asset frontend/public/favicon.svg demo/favicon.svg
copy_asset frontend/public/favicon.svg favicon.svg
grep -Fq 'src="/demo/assets/' "$out/demo/index.html"

node --check "$out/site.js"
node --check "$out/motion.js"
grep -Fq "script-src 'self'" "$out/_headers"
grep -Fq 'src="motion.js"' "$out/index.html"
printf 'Prepared %s files in %s\n' "$(find "$out" -type f | wc -l)" "$out"

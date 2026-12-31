#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
out=target/site-public
# A fresh directory prevents publishing leftover files from a previous run.
test ! -L target
mkdir -p target
mkdir "$out"
mkdir -p "$out/docs/assets" "$out/frontend/src/assets/fonts" "$out/previews" "$out/ready"

copy_asset() {
    local src=$1 dest=$2
    test -f "$src" && test ! -L "$src" || exit 1
    git ls-files --error-unmatch -- "$src" >/dev/null
    cp "$src" "$out/$dest"
}

for file in 404.html site.css site.js home.js motion.js _headers robots.txt sitemap.xml indexnow.txt; do
    copy_asset "site/$file" "$file"
done
git ls-files --error-unmatch -- site/{index,metabase,compare,dolt,litellm,glpi,snipe-it,dify}.html scripts/site-{pages,article}.mjs \
    docs/{metabase-comparison,dashboard-tools-compared,dolt,litellm,glpi,snipe-it,dify}{,.ar}.md >/dev/null
node scripts/site-pages.mjs "$out"
for file in {dashboard,mobile,data,data-mobile,question,question-mobile}{,-ar}-{dark,light}.png {card,compare,dolt,litellm,glpi,snipe-it,dify}{,-ar}.png \
    race{,-phone}{,-still}.webp ready-{litellm,glpi,snipe-it,dify}{,-phone}-{dark,light}.webp; do
    copy_asset "site/previews/$file" "previews/$file"
done
for src in docs/assets/logo.svg docs/assets/{dashboard,mobile}{,-ar}-{dark,light}.png docs/assets/{dolt,litellm,glpi,snipe-it,dify}{,-phone}-{dark,light}.png \
    frontend/src/assets/fonts/{alyamama-arabic,ibm-plex-sans-arabic-latin-{400,500,600},jetbrains-mono-latin}.woff2 \
    frontend/src/assets/fonts/{Alyamama,IBMPlexSansArabic,JetBrainsMono}-OFL.txt; do
    copy_asset "$src" "$src"
done

for name in litellm glpi snipe-it dify; do
    copy_asset "docs/ready/$name.json" "ready/$name.json"
done

# Only the site depends on the app. Dependencies, build tools and generated files
# live in a disposable snapshot, never in the installable application's tree.
stage=$(mktemp -d "$PWD/target/site-build.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
git archive HEAD frontend | tar -x -C "$stage"
mkdir "$stage/frontend/mirror" "$stage/site"
cp "$out/home.js" "$stage/site/"
cp site/demo/* "$stage/frontend/mirror/"
lock="$PWD/Cargo.lock"
(
    cd "$stage/frontend"
    npm ci --ignore-scripts --no-audit --no-fund
    bash mirror/sqlite.sh "$lock"
    node_modules/.bin/eslint mirror --max-warnings 0
    node_modules/.bin/vitest run mirror demo
    node mirror/build.mjs
    node mirror/check.mjs
)
mkdir "$out/demo"
cp -R "$stage/site-demo/assets" "$out/demo/"
cp "$stage/site-demo/index.html" "$out/demo/"
copy_asset frontend/public/favicon.svg demo/favicon.svg
copy_asset frontend/public/favicon.svg favicon.svg
grep -Fq 'src="/demo/assets/' "$out/demo/index.html"

node --check "$out/site.js"
node --check "$out/home.js"
node --check "$out/motion.js"
grep -Fq "script-src 'self'" "$out/_headers"
grep -Fq 'src="motion.js"' "$out/index.html"
for page in ar ar/{metabase,compare,dolt,litellm,glpi,snipe-it,dify}; do
    grep -Fq '<html class="no-script" lang="ar" dir="rtl"' "$out/$page/index.html"
done
printf 'Prepared %s files in %s\n' "$(find "$out" -type f | wc -l)" "$out"

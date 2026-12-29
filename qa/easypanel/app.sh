# The container Easypanel makes from the template: one image, one volume, one
# address over HTTPS, and Traefik in front. Reads what to run from schema.json.
set -eu
HOST=analytics-mijascope.easypanel.test
read_schema() { jq -r ".services[0].data$1" schema.json; }
image=$(read_schema '["source"]["image"]')
port=$(read_schema '["domains"][0]["port"]')
path=$(read_schema '["mounts"][0]["mountPath"]')
setting=$(read_schema '["env"]' | sed "s/\$(PRIMARY_DOMAIN)/$HOST/")
app() {
  docker run -d --name app --network web -v data:"$path" -e "$setting" \
    --label traefik.enable=true --label "traefik.http.routers.app.rule=Host(\`$HOST\`)" \
    --label traefik.http.routers.app.tls=true --label "traefik.http.services.app.loadbalancer.server.port=$port" "$image"
}
case "$1" in
  start)
    docker network create web
    docker run -d --name traefik --network web -p 443:443 -v /var/run/docker.sock:/var/run/docker.sock:ro traefik:v3.7 \
      --providers.docker=true --providers.docker.exposedbydefault=false --entrypoints.websecure.address=:443
    app
    echo "$setting"
    ;;
  restart) docker restart app ;;
  recreate) docker rm -f app && app ;;
esac

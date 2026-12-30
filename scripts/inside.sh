#!/bin/sh
cd /opt/druid || exit 1
echo "bin: $(ls bin | tr '\n' ' ')"
echo "extensions: $(ls extensions | tr '\n' ' ')"
echo "single-server: $(ls conf/druid/single-server | tr '\n' ' ')"
export DRUID_LOG_DIR=/tmp/log
mkdir -p /tmp/log var/tmp var/druid/segments var/druid/indexing-logs var/druid/task var/druid/segment-cache var/druid/processing
cp -r conf /tmp/conf
small=/tmp/conf/druid/single-server/nano-quickstart
common=$small/_common/common.runtime.properties
grep loadList $common
if [ "$1" = accounts ]; then
  cat >> $common <<'P'

druid.extensions.loadList=["druid-basic-security", "druid-datasketches", "druid-multi-stage-query", "druid-stats", "druid-histogram", "druid-bloom-filter"]
druid.auth.authenticatorChain=["basic"]
druid.auth.authenticator.basic.type=basic
druid.auth.authenticator.basic.initialAdminPassword=admin
druid.auth.authenticator.basic.initialInternalClientPassword=inside
druid.auth.authenticator.basic.credentialsValidator.type=metadata
druid.auth.authenticator.basic.skipOnFailure=false
druid.auth.authenticator.basic.authorizerName=basic
druid.escalator.type=basic
druid.escalator.internalClientUsername=druid_system
druid.escalator.internalClientPassword=inside
druid.escalator.authorizerName=basic
druid.auth.authorizers=["basic"]
druid.auth.authorizer.basic.type=basic
P
fi
# Runs a load as a thread of its own process, where a middle manager starts a new Java for each.
mkdir -p $small/indexer
cat > $small/indexer/runtime.properties <<'P'
druid.service=druid/indexer
druid.plaintextPort=8091
druid.worker.capacity=4
druid.server.http.numThreads=8
druid.processing.numMergeBuffers=2
druid.processing.buffer.sizeBytes=50MiB
druid.processing.numThreads=1
druid.indexer.task.baseTaskDir=var/druid/task
P
sed -e 's/^-Xms.*/-Xms1g/; s/^-Xmx.*/-Xmx1g/; s/^-XX:MaxDirectMemorySize.*/-XX:MaxDirectMemorySize=1g/' $small/broker/jvm.config > $small/indexer/jvm.config
sed -i "s/^druid.processing.numMergeBuffers=.*/druid.processing.numMergeBuffers=$2/" $small/broker/runtime.properties $small/historical/runtime.properties
grep -n "numMergeBuffers\|numThreads\|sizeBytes" $small/broker/runtime.properties $small/historical/runtime.properties
bash bin/run-zk /tmp/conf > /tmp/log/zk.out 2>&1 &
sleep 4
for service in coordinator-overlord broker router historical indexer; do
  bash bin/run-druid $service $small > /tmp/log/$service.out 2>&1 &
done
wait

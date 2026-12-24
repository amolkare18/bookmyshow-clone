#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if ! command -v kafka-storage >/dev/null; then
  echo 'Install Kafka 4 first. On macOS run brew install kafka.' >&2
  exit 1
fi

# Keep Kafka state inside this project and reuse the cluster on later runs.
export LOG_DIR=.local/kafka/logs
export KAFKA_HEAP_OPTS="-Xms256m -Xmx512m"
mkdir -p "$LOG_DIR"
config=scripts/kafka.properties
if [ ! -f .local/kafka/data/meta.properties ]; then
  kafka-storage format --standalone -t "$(kafka-storage random-uuid)" -c "$config"
fi
exec kafka-server-start "$config"

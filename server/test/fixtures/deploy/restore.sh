#!/usr/bin/env bash
# Заглушка deploy/restore.sh для server/test/deploy-script.test.ts: только записать, с какой копией позвали.
echo "restore.sh $*" >> "$STATE/calls.log"

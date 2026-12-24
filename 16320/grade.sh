#!/bin/bash
cp -r /opt/replay/16320/files/. . ; node --test tooling/lint/oxlint-plugin-garden/source-text-test-rule.test.mjs 2>&1 | tail -40; exit ${PIPESTATUS[0]}

#!/usr/bin/env bash
set -euo pipefail

# The deployment key can only request a deployment, not run arbitrary SSH commands.
if [[ ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
  exec sudo -n /usr/local/sbin/liftnotes-deploy "${BASH_REMATCH[1]}"
fi
echo 'Only deploy <40-character commit SHA> is allowed.' >&2
exit 1

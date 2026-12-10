#!/usr/bin/env bash
# Local equivalent of the "Update lists" workflow.
#
# Usage: PLACES_PASSWORD='...' [DISPATCH_TOKEN='...'] tools/rebuild.sh refresh|rebuild
#        PLACES_PASSWORD='...' ADD_LINK='<share link>' tools/rebuild.sh add
#        PLACES_PASSWORD='...' REMOVE_ID='<list id>' tools/rebuild.sh remove
#
# Readable data only ever goes to build/ (git-ignored). Writes index.html and data/lists.enc.
# Without DISPATCH_TOKEN the page is built without the "Add list" ability.
set -euo pipefail
cd "$(dirname "$0")/.."
node tools/update_lists.js "${1:?usage: tools/rebuild.sh add|remove|refresh|rebuild|edit}"

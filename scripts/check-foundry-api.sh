#!/bin/bash
# Checks that the Foundry hooks and APIs UnKenny relies on still exist in a local Foundry installation.
# Run it when Foundry updates. It only greps the client source, so it cannot prove that behaviour is unchanged.
#
# Usage: scripts/check-foundry-api.sh <foundry installation>   (e.g. ~/foundryvtt_v14)

set -u

if [ $# -ne 1 ]; then
    echo "Usage: $0 <foundry installation>" >&2
    exit 2
fi

client="$1/resources/app/client"
if [ ! -d "$client" ]; then
    echo "No Foundry client source found at $client" >&2
    exit 2
fi

missing=0

# check <description> <file relative to the client folder, or "." for all> <extended regex>
check() {
    if grep -rqE -- "$3" "$client/$2"; then
        echo "ok       $1"
    else
        echo "MISSING  $1"
        missing=$((missing + 1))
    fi
}

echo "Chat"
check "chatMessage hook (Talking Actors reads /talk here)" applications/sidebar/tabs/chat.mjs 'Hooks\.call\("chatMessage"'
check "ChatLog#processMessage accepts a speaker" applications/sidebar/tabs/chat.mjs 'async processMessage\(message, \{speaker\}'
check "preCreate<Document> hook" data/client-backend.mjs 'Hooks\.call\(`preCreate\$\{type\}`'
check "create<Document> hook" data/client-backend.mjs 'Hooks\.callAll\(`create\$\{type\}`'
check "ChatMessage.getSpeaker" documents/chat-message.mjs 'static getSpeaker\('
check "ChatMessage.applyMode" documents/chat-message.mjs 'static applyMode\('
check "Users#activeGM" documents/collections/users.mjs 'get activeGM\(\)'
check "renderChatMessageHTML hook" documents/chat-message.mjs '"renderChatMessageHTML"'
check "renderChatMessage hook (deprecated, used by UnKenny 2.x)" documents/chat-message.mjs '"renderChatMessage"'
check "getChatMessageContextOptions hook" applications/sidebar/tabs/chat.mjs 'hookName: "getChatMessageContextOptions"'
check "getChatLogEntryContext hook (used by UnKenny 2.x)" . 'getChatLogEntryContext'

echo "Applications"
check "get<Class>HeaderButtons hook (AppV1, used by UnKenny 2.x)" appv1/api/application-v1.mjs 'get\$\{className\}HeaderButtons'
check "getHeaderControls<Class> hook (AppV2)" applications/api/application.mjs 'hookName: "getHeaderControls"'
check "DocumentSheetV2" applications/api/document-sheet.mjs 'class DocumentSheetV2'
check "HandlebarsApplicationMixin" applications/api/handlebars-application.mjs 'function HandlebarsApplicationMixin'
check "DialogV2.confirm" applications/api/dialog.mjs 'static async confirm\('

echo "Data and settings"
check "_del (ForcedDeletion) global" client.mjs '_del: new foundry\.data\.operators\.ForcedDeletion'
check "ClientSettings#registerMenu" helpers/client-settings.mjs 'registerMenu\(namespace, key, data\)'
check "Client settings (the API keys) live in localStorage" helpers/client-settings.mjs 'CONST\.SETTING_SCOPES\.CLIENT, window\.localStorage'
check "WorldSettings#getSetting (the migration reads unregistered 2.x settings)" documents/collections/world-settings.mjs 'getSetting\(key, user=null\)'
check "Setting values of unregistered keys stay raw" documents/setting.mjs 'Undefined type stays as a string'

# The reason the API keys are client settings: the server sends every stored world and user setting, of every
# user, to every client. That happens in the minified server code, which is checked as a whole.
if grep -qF 'db.Setting.dump().then(e=>c.settings=e)' "$1/resources/app/dist/packages/world.mjs" 2>/dev/null; then
    echo "ok       Server sends every user's settings to every client (API keys must stay client settings)"
else
    echo "CHANGED  World data no longer sends the unfiltered Setting collection; recheck whether user-scoped API keys would now be safe"
fi

if [ "$missing" -gt 0 ]; then
    echo "$missing check(s) failed."
    exit 1
fi
echo "All checks passed."

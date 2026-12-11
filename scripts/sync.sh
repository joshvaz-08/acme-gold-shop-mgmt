#!/usr/bin/env bash
# Copies the canonical shared/ files to every place that needs them. Run after editing shared/*.
set -e; cd "$(dirname "$0")/.."
node -e "const L=require('./shared/logic');const fs=require('fs');
fs.writeFileSync('shared/acl.json',JSON.stringify({roles:L.ROLES,acl:L.ACL,readonly:L.READONLY,purities:L.PURITIES,templates:L.TPL,flow:L.FLOW,frozen:L.FROZEN,unique:L.UNIQUE,readers:L.READERS},null,1));
fs.writeFileSync('shared/seed.json',JSON.stringify(L.seed()))"
for d in api web vercel; do cp shared/logic.js $d/logic.js; done
for d in api api-python api-go; do cp shared/schema.sql shared/acl.json $d/; done
for d in api api-python api-go; do cp shared/seed.json $d/; done
mkdir -p vercel/vendor; cp web/vendor/* vercel/vendor/ 2>/dev/null || true
for f in app.js styles.css tailwind.css hero.svg logo.svg; do [ -f web/$f ] && cp web/$f vercel/$f; done
echo synced

$ErrorActionPreference = 'Stop'
if (!(Test-Path 'scripts/admin-demo.sql')) { throw 'Run from the app folder' }
$ref = 'zcvemhmzupaizenvkmlm'
$keys = npx.cmd supabase projects api-keys --remote=$ref | ConvertFrom-Json
if ($keys.target.project_ref -ne $ref) { throw 'Unexpected project' }
$env:VITE_SUPABASE_PUBLISHABLE_KEY = ($keys.keys | Where-Object type -eq 'publishable').api_key
$env:VITE_SUPABASE_URL = "https://$ref.supabase.co"
$env:DEMO_PROJECT = $ref
$env:VITE_TEST_COPY = '1'
$env:VITE_FEEDBACK_BACKEND = 'supabase'
npm.cmd run build -- --mode demo
if ($LASTEXITCODE) { throw 'Build failed' }
$site = 'supabase/testcopy/admin-demo/site'
$manifest = Get-Content "$site/manifest.webmanifest" -Raw | ConvertFrom-Json
$manifest.name = 'Stay at Par Admin Demo'
$manifest.short_name = 'Par Demo'
$manifest | ConvertTo-Json -Depth 5 | Set-Content "$site/manifest.webmanifest" -Encoding utf8
(Get-Content "$site/index.html" -Raw).Replace('<title>Stay at Par</title>', '<title>Stay at Par | Admin Demo</title>') | Set-Content "$site/index.html" -Encoding utf8
"/*`n  X-Content-Type-Options: nosniff`n  Referrer-Policy: no-referrer`n  X-Frame-Options: DENY`n  X-Robots-Tag: noindex, nofollow`n  Content-Security-Policy: connect-src 'self' https://$ref.supabase.co wss://$ref.supabase.co" | Set-Content "$site/_headers" -Encoding ascii

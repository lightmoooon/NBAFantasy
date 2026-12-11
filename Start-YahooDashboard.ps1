$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 22+ is required to start the dashboard.'
}
$nodeVersion = [version]((& node --version).TrimStart('v'))
if ($nodeVersion.Major -lt 22) {
    throw 'Node.js 22+ is required to start the dashboard.'
}
if (-not $env:YAHOO_CLIENT_ID) {
    $env:YAHOO_CLIENT_ID = (Read-Host 'Yahoo Client ID (approved for Fantasy Sports Read)').Trim()
}
$temporarySecret = -not $env:YAHOO_CLIENT_SECRET
if ($temporarySecret) {
    $credential = Read-Host 'Yahoo Client Secret (hidden)' -AsSecureString
    $credentialPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential)
    try {
        $env:YAHOO_CLIENT_SECRET = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($credentialPointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($credentialPointer)
        $credential.Dispose()
    }
}
try {
    if (-not $env:YAHOO_REDIRECT_URI) {
        $env:YAHOO_REDIRECT_URI = (Read-Host 'Exact Yahoo redirect URI, ending in /callback').Trim()
    }
    if (-not $env:YAHOO_CLIENT_ID -or -not $env:YAHOO_CLIENT_SECRET) {
        throw 'Supply the Yahoo Client ID and Client Secret from your approved app.'
    }
    $redirectUri = $null
    if (-not [uri]::TryCreate($env:YAHOO_REDIRECT_URI, [System.UriKind]::Absolute, [ref]$redirectUri) -or
        $redirectUri.AbsolutePath -ne '/callback' -or $redirectUri.Query -or $redirectUri.Fragment -or $redirectUri.UserInfo -or
        ($redirectUri.Scheme -ne 'https' -and -not ($redirectUri.Scheme -eq 'http' -and $redirectUri.IsLoopback))) {
        throw 'Use the registered HTTPS callback, or an approved HTTP loopback callback, with path /callback.'
    }
    $dashboardUrl = $redirectUri.GetLeftPart([System.UriPartial]::Authority)
    Write-Host "Open the dashboard at $dashboardUrl and select Connect Yahoo Fantasy."
    & node server.mjs
    if ($LASTEXITCODE -ne 0) {
        throw "The dashboard stopped with exit code $LASTEXITCODE."
    }
} finally {
    if ($temporarySecret) {
        Remove-Item Env:YAHOO_CLIENT_SECRET -ErrorAction SilentlyContinue
    }
}


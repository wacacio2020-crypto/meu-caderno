$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$config = Get-ChildItem -Path $root -Filter "firebase.json" -File -Recurse -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch '\\node_modules\\' } | Select-Object -First 1
if (-not $config) {
  Write-Host "Nao encontrei firebase.json dentro da pasta extraida." -ForegroundColor Red
  Read-Host "Pressione Enter para fechar"; exit 1
}
Set-Location $config.DirectoryName
Write-Host "Pasta encontrada: $($config.DirectoryName)" -ForegroundColor Cyan
Write-Host "Publicando somente Hosting; regras do Firestore nao serao alteradas." -ForegroundColor Green
firebase deploy --only hosting
if ($LASTEXITCODE -eq 0) {
  Write-Host "PUBLICACAO CONCLUIDA: https://meu-caderno-app-fb5f2.web.app" -ForegroundColor Green
} else {
  Write-Host "Falha na publicacao. Envie a mensagem acima." -ForegroundColor Red
}
Read-Host "Pressione Enter para fechar"

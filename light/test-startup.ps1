# Run with Windows PowerShell 5.1 against an unpacked .NET Framework build.
param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $Executable).Path)
$hostType = $assembly.GetType('Host', $true)
# Force the same static initialization as startup without touching a user profile.
[Runtime.CompilerServices.RuntimeHelpers]::RunClassConstructor($hostType.TypeHandle)
Write-Output 'Host static initialization passed'

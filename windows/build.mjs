import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (process.platform !== 'win32') throw new Error('Build Dayflow for Windows on Windows.')

const sdk = '1.0.4402.50'
const sha256 = 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const temp = mkdtempSync(join(tmpdir(), 'dayflow-'))
const out = join(temp, 'Dayflow')
const zip = 'Dayflow-' + version + '-win-x64.zip'
const run = (file, args, cwd) => execFileSync(file, args, { cwd, stdio: 'inherit' })

try {
  const response = await fetch('https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' +
    sdk + '/microsoft.web.webview2.' + sdk + '.nupkg')
  if (!response.ok) throw new Error('WebView2 SDK download failed: ' + response.status)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('WebView2 SDK checksum mismatch')
  }
  writeFileSync(join(temp, 'sdk.zip'), bytes)
  run('tar.exe', ['-xf', 'sdk.zip'], temp)
  cpSync('dist', join(out, 'www'), { recursive: true })
  for (const file of ['LICENSE.txt', 'NOTICE.txt']) {
    cpSync(join(temp, file), join(out, 'WebView2-' + file))
  }
  cpSync(join(temp, 'runtimes/win-x64/native/WebView2Loader.dll'), join(out, 'WebView2Loader.dll'))
  const references = ['Core', 'WinForms'].map(name => {
    const dll = 'Microsoft.Web.WebView2.' + name + '.dll'
    cpSync(join(temp, 'lib/net462', dll), join(out, dll))
    return '/reference:' + join(out, dll)
  })
  run(join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), [
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/win32icon:' + join('windows', 'Dayflow.ico'), '/win32manifest:' + join('windows', 'app.manifest'),
    '/out:' + join(out, 'Dayflow.exe'), ...references, join('windows', 'Dayflow.cs'),
  ])
  run('tar.exe', ['-acf', zip, 'Dayflow'], temp)
  mkdirSync('windows/dist', { recursive: true })
  cpSync(join(temp, zip), join('windows/dist', zip))
  console.log('Created windows/dist/' + zip)
} finally {
  rmSync(temp, { recursive: true, force: true })
}

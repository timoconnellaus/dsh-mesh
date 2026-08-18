import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  FaceModelEmitter,
  WorkspaceAnalyzer,
} from '@deepseek-ai/dsh-typert-generator'
import { typertPlugin } from '@deepseek-ai/dsh-typert-generator/tsdown'
import { defineConfig, type UserConfig } from 'tsdown'

const PACKAGE_NAME = '@timoconnellaus/dsh-session-transfer'
const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url))

const CLIENT_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-web-react',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-attachment',
  '@deepseek-ai/dsh-client-schema-form',
] as const

let descriptorsGenerated = false

/** Generate strict Host and browser Remote descriptors from the package-local Host aggregate. */
function generateDescriptors(): void {
  if (descriptorsGenerated) return
  const analysisRoot = mkdtempSync(resolve(tmpdir(), 'dsh-session-transfer-typert-'))
  try {
    prepareAnalysisWorkspace(analysisRoot)
    const workspace = new WorkspaceAnalyzer({
      root: analysisRoot,
      hostConfig: 'tsconfig.host.json',
      faces: ['host'],
      packages: [PACKAGE_NAME],
    }).analyze()
    const face = workspace.faces.find(candidate => candidate.face === 'host')
    if (face === undefined) throw new Error('session-transfer: Typert found no Host face')
    const artifact = new FaceModelEmitter(face).emit(PACKAGE_NAME)
    if (artifact.remote === undefined) throw new Error('session-transfer: Typert found no Remote methods')
    mkdirSync(resolve(PACKAGE_ROOT, 'lib'), { recursive: true })
    writeFileSync(resolve(PACKAGE_ROOT, 'lib/typert.host.js'), artifact.js)
    writeFileSync(resolve(PACKAGE_ROOT, 'lib/typert.host.d.ts'), artifact.dts)
    writeFileSync(resolve(PACKAGE_ROOT, 'lib/typert.remote-client.js'), artifact.remote.js)
    writeFileSync(resolve(PACKAGE_ROOT, 'lib/typert.remote-client.d.ts'), artifact.remote.dts)
    writeFileSync(resolve(PACKAGE_ROOT, 'lib/typert.remote-client.d.ts.map'), artifact.remote.dtsMap)
    descriptorsGenerated = true
  } finally {
    rmSync(analysisRoot, { recursive: true, force: true })
  }
}

/** Build the aggregate the published generator requires without modifying the repository root. */
function prepareAnalysisWorkspace(root: string): void {
  const pluginRoot = resolve(root, 'packages/session-transfer')
  const protocolRoot = resolve(root, 'packages/typert-protocol')
  mkdirSync(pluginRoot, { recursive: true })
  mkdirSync(resolve(protocolRoot, 'src'), { recursive: true })
  cpSync(resolve(PACKAGE_ROOT, 'src'), resolve(pluginRoot, 'src'), { recursive: true })
  cpSync(resolve(PACKAGE_ROOT, 'package.json'), resolve(pluginRoot, 'package.json'))
  writeFileSync(resolve(pluginRoot, 'tsconfig.json'), JSON.stringify({
    extends: '../../tsconfig.base.json',
    compilerOptions: { rootDir: 'src', outDir: 'lib/types' },
    include: ['src'],
  }, null, 2))
  writeFileSync(resolve(protocolRoot, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh-typert-protocol',
    type: 'module',
    exports: { '.': { types: './lib/types/index.d.ts', default: './lib/index.js' } },
  }, null, 2))
  writeFileSync(resolve(protocolRoot, 'tsconfig.json'), JSON.stringify({
    extends: '../../tsconfig.base.json',
    compilerOptions: { rootDir: 'src', outDir: 'lib/types' },
    include: ['src'],
  }, null, 2))
  writeFileSync(resolve(protocolRoot, 'src/index.ts'), [
    "import type { Context } from '@deepseek-ai/cordis'",
    'declare const LOOKUP_HOST: unique symbol',
    'declare const LOOKUP_WIRE: unique symbol',
    'declare const CONTEXT_WIRE: unique symbol',
    'export interface TypertLookup<Host, Wire> {',
    '  readonly [LOOKUP_HOST]: Host',
    '  readonly [LOOKUP_WIRE]: Wire',
    '}',
    'export interface TypertContext<Wire> { readonly [CONTEXT_WIRE]: Wire }',
    'export interface TypertLookupMap {}',
    'export interface TypertContextMap {}',
    'export class TypertRemoteService {',
    '  protected readonly ctx: Context',
    '  constructor(ctx: Context, _serviceKey: string) { this.ctx = ctx }',
    '}',
    'type RemoteMethodDecorator = <This extends object, Args extends unknown[], Result>(',
    '  method: (this: This, ...args: Args) => Result,',
    '  context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => Result>,',
    ') => void',
    'export function Remote(_name: string): RemoteMethodDecorator { return () => {} }',
    '',
  ].join('\n'))
  symlinkSync(resolve(PACKAGE_ROOT, 'node_modules'), resolve(root, 'node_modules'), 'dir')
  writeFileSync(resolve(root, 'tsconfig.base.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2023',
      lib: ['ES2023'],
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
      types: ['node'],
      typeRoots: [resolve(PACKAGE_ROOT, 'node_modules/@types')],
      baseUrl: '.',
      paths: {
        '@deepseek-ai/dsh-typert-protocol': ['packages/typert-protocol/src/index.ts'],
      },
    },
  }, null, 2))
  writeFileSync(resolve(root, 'tsconfig.host.json'), JSON.stringify({
    extends: './tsconfig.base.json',
    files: [],
    references: [
      { path: './packages/typert-protocol' },
      { path: './packages/session-transfer' },
    ],
  }, null, 2))
}

/** Official decorator lowering plus an earlier package-local descriptor emission hook. */
function descriptorPlugin(): ReturnType<typeof typertPlugin> {
  const official = typertPlugin({ mode: 'package', faces: ['host'] })
  return {
    ...official,
    name: 'dsh-session-transfer-typert',
    buildStart() {
      generateDescriptors()
    },
    writeBundle() {},
  }
}

const host: UserConfig = {
  name: PACKAGE_NAME,
  entry: {
    index: 'src/index.ts',
    'types/types': 'src/types.ts',
  },
  outDir: 'lib',
  format: 'esm',
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  plugins: [descriptorPlugin()],
}

const client: UserConfig = {
  name: `${PACKAGE_NAME}/client`,
  entry: { client: 'src/client/index.ts' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  dts: false,
  sourcemap: true,
  clean: false,
  external: [...CLIENT_EXTERNALS],
  noExternal: (id: string) => CLIENT_EXTERNALS.includes(id as (typeof CLIENT_EXTERNALS)[number])
    ? undefined
    : true,
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PACKAGE_NAME)}, factory: (require) => {`,
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    footer: 'return module.exports; } });',
  },
}

export default defineConfig([host, client])

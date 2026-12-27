import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const client = root + 'src/api/client.ts';

// The installed frontend's tsconfig intentionally excludes this entry point.
const config = ts.readConfigFile(root + 'tsconfig.json', ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const { options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram([root + 'demo/main.tsx'], options);
const diagnostics = [...errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
  throw new Error(ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => root, getCanonicalFileName: name => name, getNewLine: () => '\n',
  }));
}

// Keep the real reader and its client contracts. Bind that client to local data
// at build time only, never in the installable application.
const demo = {
  name: 'mijascope-reader',
  enforce: 'pre',
  transformIndexHtml: {
    order: 'pre',
    handler: html => html.replace('/src/main.tsx', '/demo/main.tsx'),
  },
  transform(code, id) {
    if (id === client) return "const fetch = async (input, init) => (await import('/demo/api.ts')).demoRequest(input, init);\n" + code;
  },
  resolveId(id, from) {
    if (from === root + 'src/api/session.ts' && id.endsWith('/loginUrls')) return '\0exit-demo';
    if (id === '../export/ExportPanel' || id === './useCardExport') return '\0server-exports';
  },
  load(id) {
    if (id === '\0exit-demo') return "export const loginPageUrl = () => document.documentElement.lang === 'ar' ? '/?lang=ar' : '/';";
    // File generation belongs to the installed server. Row CSV is local.
    if (id === '\0server-exports') return 'export const ExportPanel = () => null, useCardExport = () => null;';
  },
};

await build({
  root, base: '/demo/', plugins: [demo],
  build: { outDir: '../target/site-demo', emptyOutDir: true, copyPublicDir: false },
});

import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = ts.readConfigFile(root + 'tsconfig.json', ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const { options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram([root + 'mirror/start.ts', root + 'mirror/mirror.test.ts'], options);
const diagnostics = [...errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
  throw new Error(ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => root, getCanonicalFileName: name => name, getNewLine: () => '\n',
  }));
}

const app = root + 'src/App.tsx';
let routed = false;
const site = {
  name: 'mijascope-site',
  enforce: 'pre',
  config(config) {
    // The installed app groups main and its dependencies for startup. Here the
    // host must finish binding fetch and the language before main can run.
    const output = config.build?.rolldownOptions?.output;
    if (output) delete output.codeSplitting;
  },
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      if (!html.includes('/src/main.tsx')) throw Error('Review the application entry point');
      return html.replace('/src/main.tsx', '/mirror/start.ts');
    },
  },
  resolveId(id, from) {
    // Preserve the application's route tree, including future screens, under /demo/#/.
    if (from === app && id === 'react-router') return '\0site-router';
    // A self-hosted server draws a monogram from a name in the icon URL.
    // Keep every visitor's edits out of static hosting requests.
    if (from === root + 'src/features/identity/applyIdentity.ts' && id === './brand') return '\0site-icon';
    if (from === root + 'src/api/session.ts' && id.endsWith('/loginUrls')) return '\0site-exit';
    if (id === '../export/ExportPanel') return '\0server-exports';
  },
  load(id) {
    if (id === '\0site-router') {
      routed = true;
      return "export * from 'react-router'; export {createHashRouter as createBrowserRouter} from 'react-router';";
    }
    if (id === '\0site-icon') {
      return "export * from '/src/features/identity/brand.ts'; export const tabIconHref = () => '/demo/favicon.svg';";
    }
    if (id === '\0site-exit') return "export const loginPageUrl = () => document.documentElement.lang === 'ar' ? '/ar/' : '/';";
    if (id === '\0server-exports') return 'export const ExportPanel = () => null;';
  },
  transform(code, id) {
    // The static host only provides downloads which the site can produce locally.
    if (id === root + 'src/features/dashboards/cardTools.ts') {
      const local = code.replace(/^ +\{ id: '(xlsx|pdf)', .*$/gm, '');
      if (local === code || /id: '(xlsx|pdf)'/.test(local)) throw Error('Review the card download menu');
      return local;
    }
    if (id === root + 'src/features/results/resultFile.ts') {
      const local = code.replaceAll("['xlsx', 'csv'", "['csv'");
      if (local === code) throw Error('Review the result download menu');
      return local;
    }
  },
  generateBundle() {
    if (!routed || !this.getModuleInfo(app)) throw Error('The demo must load the application router');
  },
};

await build({ root, base: '/demo/', plugins: [site],
  build: { outDir: '../site-demo', emptyOutDir: true, copyPublicDir: false },
});

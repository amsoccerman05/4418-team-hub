import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { familyCopyConfig } from "./scripts/families-copy-config.mjs";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const copy = familyCopyConfig(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
  const source = 'export default ' + JSON.stringify(copy) + ';\n';
  return {
  build: {
    rollupOptions: {
      input: { main: "index.html", "suite-auth": "suite-auth.html", event: "event.html", meals: "meals.html" },
    },
  },
  plugins: [react(), {
    name: 'families-copy-config',
    configureServer(server) {
      server.middlewares.use('/families/family-copy-config.mjs', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(source);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'families/family-copy-config.mjs', source });
    },
  }, {
    name: "exclude-build-glob-toolchain-from-runtime",
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        for (const id of Object.keys(output.modules)) {
          if (/node_modules[\\/](?:picomatch|micromatch|tinyglobby|fdir|vite)[\\/]/.test(id)) {
            throw new Error("Build-only glob dependency in runtime bundle: " + id);
          }
        }
      }
    },
  }],
  base: "./",
  server: { port: 4420, strictPort: true },
  };
});

import { build } from "esbuild";

build({
  entryPoints: ["src/index.ts"],
  outdir: "build",
  bundle: true,
  platform: "node",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  target: ["node26"],
  sourcemap: "external",
  banner: {
    js: `
      import { createRequire } from 'module';
      import { fileURLToPath } from 'url';

      const require = createRequire(import.meta.url);
      const __filename = fileURLToPath(import.meta.url);
      const __dirname = path.dirname(__filename);
    `,
  },
  external: ["@homebridge/node-pty-prebuilt-multiarch"],
}).catch(e => {
  console.error(e);
  process.exit(1);
});

import * as esbuild from "esbuild";
const root = new URL(".", import.meta.url).pathname.replace(/\/$/, "");
const client = await esbuild.build({ entryPoints: [root + "/client.ts"], bundle: true, format: "iife", minify: true, write: false, target: "es2019" });
if (process.env.DEBUG) await esbuild.build({ entryPoints: [root + "/client.ts"], bundle: true, format: "iife", write: true, outfile: "/tmp/sbuild/client.js" });
const code = client.outputFiles[0].text;
await esbuild.build({ entryPoints: [root + "/worker.ts"], bundle: true, format: "esm", minify: true, write: true, outfile: "" + root + "/dist/f2b-seoplan.js", target: "es2022",
  external: ["./f2b-findings.js"],
  plugins: [{ name: "c", setup(b) { b.onResolve({ filter: /^client-src$/ }, () => ({ path: "client-src", namespace: "c" })); b.onLoad({ filter: /.*/, namespace: "c" }, () => ({ contents: "export default " + JSON.stringify(code), loader: "js" })); } }] });
console.log("client", code.length);

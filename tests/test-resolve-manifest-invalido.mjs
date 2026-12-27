// test-resolve-manifest-invalido.mjs — o registry que responde 2xx com um JSON que não é manifest não derruba o `resolve` nem entra no cache.
//
// `null` fazia o `resolve` lançar TypeError (a promessa é devolver {ok:false}); `{}` era gravado no cache e por 6 h todo motor virava "não existe no registry".
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME e TEMP numa pasta temporária; registry em servidor local.
//
//   node tests/test-resolve-manifest-invalido.mjs
import "./_casa-isolada.mjs";
import { createServer } from "node:http";

const { resolve } = await import("../kit/resolve.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${detail ? ` — ${detail}` : ""}`); };

let corpo = "null";
const server = createServer((_q, res) => res.writeHead(200, { "content-type": "application/json" }).end(corpo));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const registryUrl = `http://127.0.0.1:${server.address().port}/manifest.json`;
const tenta = (opts = {}) => resolve("motor-x", { registryUrl, timeoutMs: 3000, ...opts }).then((r) => ({ r }), (e) => ({ lancou: e.message }));

console.log("== manifest que não é manifest ==");
for (const [rotulo, texto] of [["null", "null"], ["objeto sem engines", "{}"], ["engines que não é lista", '{"engines":"x"}']]) {
  corpo = texto;
  const { r, lancou } = await tenta();
  check(`${rotulo}: o resolve devolve ok:false e não lança`, lancou === undefined && r?.ok === false, lancou ?? JSON.stringify(r));
  check(`${rotulo}: a razão não culpa o motor`, !/não existe no registry/.test(r?.reason ?? ""), r?.reason);
}

console.log("\n== o cache não é envenenado ==");
corpo = JSON.stringify({ engines: [{ name: "motor-x", version: "1.0.0", kind: "daemon", summary: "x", home: "~/.motor-x", install: { type: "github-release", repo: "x/y", tag: "v{version}", asset: "m.tgz", checksum: "{asset}.sha256", extractTo: "bin", entry: "bin/m.mjs" }, runtime: { transport: "http", runtimeFile: "runtime.json" } }] });
const { r: boa, lancou } = await tenta({ allowNetwork: true });
check("depois de um manifest válido o motor resolve (nada inválido ficou em cache)", lancou === undefined && boa?.ok === true && boa.engine?.version === "1.0.0", lancou ?? JSON.stringify(boa).slice(0, 300));

server.close();
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);

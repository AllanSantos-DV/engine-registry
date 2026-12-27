// test-religar-anuncio-nao-apagavel.mjs — se o anúncio velho do daemon não pode ser apagado, o religar devolve ok:false com a razão em vez de lançar exceção.
//   node tests/test-religar-anuncio-nao-apagavel.mjs
import "./_tmp.mjs";
import {mkdirSync, mkdtempSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
const RUN = mkdtempSync(join(tmpdir(), "religar-apagar-"));
Object.assign(process.env, {HOME: RUN, USERPROFILE: RUN, APPDATA: RUN, LOCALAPPDATA: RUN, ENGINE_KIT_HOME: join(RUN, "kit-home")});
const {subir} = await import("../kit/religar.mjs");
const home = join(RUN, "casa");
mkdirSync(join(home, "run"), {recursive: true});
mkdirSync(join(home, "bin"), {recursive: true});
writeFileSync(join(home, "bin", "daemon.js"), "");
const engine = {name: "fake", version: "1.0.0", homeDir: home, install: {entry: "bin/daemon.js"}, runtime: {runtimeFile: "run", healthPath: "/health", shutdownPath: "/shutdown"}};
let r, erro;
try {r = await subir(engine, "1.0.0", 200, 200, 20);} catch (e) {erro = e;}
const ok = !erro && r?.ok === false && /não consegui apagar o anúncio velho/.test(r.reason);
console.log(`${ok ? "  OK  " : " FALHA"} runtimeFile que não se apaga: devolve ok:false com a razão, sem exceção${ok ? "" : ` (${erro?.message ?? JSON.stringify(r)})`}`);
process.exit(ok ? 0 : 1);

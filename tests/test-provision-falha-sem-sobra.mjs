// test-provision-falha-sem-sobra.mjs — `provision` que falha depois do download não deixa o artefato (<home>/<asset>) no disco.
//
// A varredura do `doctor --fix` só conhece stage-<semver>, <asset>.<uuid>.part e <bin>.old-<pid>: o artefato inteiro
// esquecido em <home> não seria limpo por ninguém. Dois caminhos de falha: o swap e o catch final.
// Hermético: HOME/USERPROFILE/APPDATA/LOCALAPPDATA/ENGINE_KIT_HOME/TEMP/TMP isolados, servidor local, nada de rede pública.
import "./_tmp.mjs";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const ROOT = mkdtempSync(join(tmpdir(), "ee-falha-sem-sobra-"));
mkdirSync(join(ROOT, "tmp"), { recursive: true });
Object.assign(process.env, { HOME: ROOT, USERPROFILE: ROOT, APPDATA: join(ROOT, "appdata"), LOCALAPPDATA: join(ROOT, "localappdata"), ENGINE_KIT_HOME: join(ROOT, "trust-home"), TEMP: join(ROOT, "tmp"), TMP: join(ROOT, "tmp") });
const { provision, tarBinary } = await import("../kit/provision.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${detail ? ` — ${detail}` : ""}`); };

const pkg = join(ROOT, "pkg");
mkdirSync(pkg, { recursive: true });
writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "fake-engine", version: "1.0.0" }));
writeFileSync(join(pkg, "server.mjs"), "console.log('fake');\n");
const TGZ = join(ROOT, "fake.tgz");
execFileSync(tarBinary(), ["-czf", TGZ, "-C", pkg, "."], { stdio: "ignore", windowsHide: true });
const blob = readFileSync(TGZ);
const sha = createHash("sha256").update(blob).digest("hex");

const server = createServer((req, res) => {
  if (req.url.endsWith(".sha256")) return res.writeHead(200).end(`${sha}  fake.tgz`);
  if (req.url.endsWith(".tgz")) return res.writeHead(200).end(blob);
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;

const engineFor = (home, extractTo = "bin") => ({
  name: "fake-engine", version: "1.0.0", homeDir: home,
  install: { extractTo, entry: `${extractTo}/server.mjs` },
  assetName: "fake.tgz",
  assetUrl: `http://127.0.0.1:${PORT}/fake.tgz`,
  checksumUrl: `http://127.0.0.1:${PORT}/fake.tgz.sha256`,
  runtime: { runtimeFile: "runtime.json" },
});

console.log("== falha no swap ==");
const h1 = join(ROOT, "h1");
mkdirSync(join(h1, "bin"), { recursive: true });
writeFileSync(join(h1, "bin", "package.json"), JSON.stringify({ name: "fake-engine", version: "0.9.0" }));
writeFileSync(join(h1, "bin", "server.mjs"), "console.log('antiga');\n");
const swap = await provision(engineFor(h1), { allowNetwork: true, onBeforeReplace: () => rmSync(join(h1, "stage-1.0.0"), { recursive: true, force: true }) });
check("o swap que falha é recusado", swap.ok === false && /swap falhou/.test(swap.reason), swap.reason);
check("o artefato baixado não fica em <home>", !existsSync(join(h1, "fake.tgz")), readdirSync(h1).join(","));
check("a instalação anterior segue intacta", existsSync(join(h1, "bin", "server.mjs")) && JSON.parse(readFileSync(join(h1, "bin", "package.json"), "utf8")).version === "0.9.0");

console.log("\n== falha no catch final ==");
const h2 = join(ROOT, "h2");
mkdirSync(h2, { recursive: true });
writeFileSync(join(h2, "runtimes"), "arquivo no lugar da pasta-pai do destino");
const fim = await provision(engineFor(h2, "runtimes/motor"), { allowNetwork: true });
check("a exceção depois do download é recusada, não lançada", fim.ok === false && /provision falhou/.test(fim.reason), fim.reason);
check("o artefato baixado não fica em <home>", !existsSync(join(h2, "fake.tgz")), readdirSync(h2).join(","));
check("o que já existia em <home> segue intacto", readFileSync(join(h2, "runtimes"), "utf8") === "arquivo no lugar da pasta-pai do destino");

server.close();
rmSync(ROOT, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);

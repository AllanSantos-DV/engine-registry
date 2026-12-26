// test-doctor-sobra-old-pid-vivo.mjs — `doctor --fix` não apaga `<bin>.old-<pid>` cujo pid ainda vive.
//
// O `ensure` com troca de versão deixa a versão anterior em `<bin>.old-<pid do ensure>`, solta o provision.lock e só depois sobe o motor novo; se ele não sobe, a volta
// restaura esse `.old-`. Nessa janela não há lock, então o único sinal de dono é o pid do nome: pid vivo não é sobra, pid morto é.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados, registry local, motor já instalado (nada é baixado).
//
//   node tests/test-doctor-sobra-old-pid-vivo.mjs
import "./_tmp.mjs";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const manifest = readFileSync(new URL("../manifest.json", import.meta.url), "utf8");
const vxk = JSON.parse(manifest).engines.find((e) => e.name === "vxk");
const server = createServer((_q, res) => res.writeHead(200, { "content-type": "application/json" }).end(manifest));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const registryUrl = `http://127.0.0.1:${server.address().port}/manifest.json`;
const HOME = mkdtempSync(join(tmpdir(), "doctor-old-pid-"));
const home = join(HOME, ".vxk");
const ambiente = { HOME, USERPROFILE: HOME, APPDATA: join(HOME, "appdata"), LOCALAPPDATA: join(HOME, "local"), ENGINE_KIT_HOME: join(HOME, "kit-home"), TEMP: join(HOME, "tmp"), TMP: join(HOME, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${detail ? ` — ${detail}` : ""}`); };

mkdirSync(join(home, "bin"), { recursive: true });
writeFileSync(join(home, "bin", "vxk-mcp.mjs"), "");
writeFileSync(join(home, "bin", "package.json"), JSON.stringify({ version: vxk.version }));

const run = (extra) => new Promise((resolve) => {
  const p = spawn(process.execPath, ["kit/doctor.mjs", "--registry-url", registryUrl, "--engine", "vxk", ...extra], {
    cwd: new URL("..", import.meta.url), windowsHide: true, env: { ...process.env, ...ambiente },
  });
  let out = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => resolve({ code, out }));
});
const pidMorto = await new Promise((resolve) => {
  const p = spawn(process.execPath, ["-e", ""], { windowsHide: true, stdio: "ignore" });
  p.on("close", () => resolve(p.pid));
});

const vivo = join(home, `bin.old-${process.pid}`), morto = join(home, `bin.old-${pidMorto}`);
const plantar = () => { for (const p of [vivo, morto]) { mkdirSync(p, { recursive: true }); writeFileSync(join(p, "x"), ""); } };
check("sem lock, o pid do teste existe e o pid do filho já saiu", process.pid !== pidMorto && !existsSync(join(home, "provision.lock")));

plantar();
const plano = await run(["--fix", "--dry-run"]);
check("--dry-run: o plano apaga só o .old- de pid morto", plano.out.split(/\r?\n/).includes(`PLANO sobras: apagaria ${morto}`) && !plano.out.split(/\r?\n/).includes(`PLANO sobras: apagaria ${vivo}`), plano.out.trim().split("\n").slice(-4).join(" | "));
check("--dry-run não apaga nada", existsSync(vivo) && existsSync(morto));

const fix = await run(["--fix"]);
check("--fix mantém o .old- cujo pid vive (rollback do ensure ainda pode restaurá-lo)", existsSync(vivo), fix.out.trim().split("\n").slice(-4).join(" | "));
check("--fix remove o .old- de pid morto (sobra de verdade, inclusive de keepPrevious sem dono)", !existsSync(morto));
check("o motor instalado fica intacto", existsSync(join(home, "bin", "vxk-mcp.mjs")));

server.close();
rmSync(HOME, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;

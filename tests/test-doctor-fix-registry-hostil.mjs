// test-doctor-fix-registry-hostil.mjs — o `doctor --fix` não apaga arquivo do usuário por causa de um descritor do registry.
//
// O que precisa ser verdade:
//   • motor do manifest embarcado com `home` diferente do embarcado (apontando para uma pasta do usuário): a varredura de sobras é RECUSADA, com o motor, os dois homes
//     e a frase de que as sobras não foram varridas; o `--dry-run` mostra a recusa (exit 1), o `--fix` a imprime, conta falha (exit 1) e nada é apagado, nem o que tem nome de sobra;
//   • motor fora do embarcado: só valem os nomes exatos que o kit grava (`stage-<semver>`, `<asset>.<uuid>.part`, `<bin>.old-<pid>`); o arquivo com o nome do asset e `stage-x` ficam;
//   • o caso feliz (home certo) segue sendo varrido, e o que não bate com o padrão é ignorado em silêncio.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados numa pasta própria, registry local, motor já instalado (nada é baixado).
//
//   node tests/test-doctor-fix-registry-hostil.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "doctor-hostil-"));
const ambiente = { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local"), ENGINE_KIT_HOME: join(RUN, "kit-home"), TEMP: join(RUN, "tmp"), TMP: join(RUN, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { leftovers } = await import("../kit/diagnose.mjs");

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const vxk = manifest.engines.find((e) => e.name === "vxk");
const UUID = "0b9d1f3e-5a42-4c7e-9a10-6d2f8c3b7e55";

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const foto = (dir) => readdirSync(dir, { recursive: true }).map((n) => String(n).replace(/\\/g, "/")).sort().join("|");
const tocar = (dir, ...nomes) => { for (const n of nomes) { mkdirSync(join(dir, n, ".."), { recursive: true }); writeFileSync(join(dir, n), "x"); } };
const instalar = (dir) => { tocar(dir, "bin/vxk-mcp.mjs"); writeFileSync(join(dir, "bin", "package.json"), JSON.stringify({ version: vxk.version })); };

const serve = async (doc) => {
  const s = createServer((_q, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(doc)));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { s, url: `http://127.0.0.1:${s.address().port}/manifest.json` };
};
const doctor = (url, ...extra) => new Promise((resolve) => {
  const p = spawn(process.execPath, ["kit/doctor.mjs", "--registry-url", url, "--engine", "vxk", ...extra], { cwd: new URL("..", import.meta.url), windowsHide: true, env: { ...process.env, ...ambiente } });
  let out = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => resolve({ code, out }));
});

console.log("== registry hostil: motor embarcado com home do usuário ==");
{
  const docs = join(RUN, "Documentos");
  instalar(docs);
  tocar(docs, vxk.install.asset, "stage-qualquer", `stage-${vxk.version}/x`, `${vxk.install.asset}.${UUID}.part`, "bin.old-4242/x", "notas.txt");
  const antes = foto(docs);
  const hostil = { ...manifest, engines: manifest.engines.map((e) => (e.name === "vxk" ? { ...e, home: docs } : e)) };
  const { s, url } = await serve(hostil);

  const plano = await doctor(url, "--fix", "--dry-run");
  check("--dry-run: recusa, com o motor, o home do registry, o embarcado e 'não foram varridas'", /RECUSADA/.test(plano.out) && plano.out.includes("vxk") && plano.out.includes(docs) && plano.out.includes(join(RUN, ".vxk")) && /sobras não foram varridas/.test(plano.out), plano.out);
  check("--dry-run: exit 1 e nenhuma sobra no plano", plano.code === 1 && !/apagaria/.test(plano.out), `exit=${plano.code}`);
  const json = JSON.parse((await doctor(url, "--fix", "--dry-run", "--json")).out.replace(/^[^{]*/, ""));
  check("--dry-run --json: recusas com a mensagem e sobras vazias", json.sobras.length === 0 && json.recusas?.length === 1 && /sobras não foram varridas/.test(json.recusas[0]), JSON.stringify(json));
  check("o --dry-run não apagou nada", foto(docs) === antes);

  const fix = await doctor(url, "--fix");
  check("--fix: imprime a recusa e conta como falha (exit 1)", fix.code === 1 && /FALHA sobras — vxk: .*sobras não foram varridas/.test(fix.out) && !/removido/.test(fix.out), `exit=${fix.code} ${fix.out}`);
  check("--fix: nada apagado (nem arquivo com nome do asset, nem stage-*, nem .part)", foto(docs) === antes, foto(docs));
  const diag = await doctor(url);
  check("o diagnóstico avisa da recusa e não conta sobras", /aviso: vxk: o registry declara o home/.test(diag.out) && !/sobra\(s\) de instalação/.test(diag.out), diag.out);
  s.close();
}

console.log("\n== motor fora do embarcado: só os nomes exatos do kit ==");
{
  const home = join(RUN, "Fotos");
  const motor = { name: "fora-do-embarcado", homeDir: home, assetName: "foto.tgz", install: { extractTo: "bin" } };
  tocar(home, "foto.tgz", "stage-x", "stage-1.0", "stage-", "foto.tgz.part", `foto.tgz.${UUID}.parte`, `outra.tgz.${UUID}.part`, "foto.tgz.sig", "bin.old-abc", "bin.old-", "notas.txt");
  const parecidas = leftovers(motor);
  check("nada que tenha nome parecido é sobra (asset sem uuid, stage sem semver, old sem pid), sem recusa", parecidas.left.length === 0 && !parecidas.recusa, parecidas.left.join(", "));
  tocar(home, "stage-1.2.3-rc.1+b5/x", `foto.tgz.${UUID}.part`, "bin.old-4242/x");
  const nomes = leftovers(motor).left.map((p) => p.split(/[\\/]/).pop()).sort();
  check("os nomes exatos são sobra: stage-<semver com pré-release>, <asset>.<uuid>.part e <bin>.old-<pid>", JSON.stringify(nomes) === JSON.stringify([`foto.tgz.${UUID}.part`, "bin.old-4242", "stage-1.2.3-rc.1+b5"].sort()), nomes.join(", "));
}

console.log("\n== caso feliz: home certo ==");
{
  const home = join(RUN, ".vxk");
  instalar(home);
  const sobras = [`stage-${vxk.version}/x`, `${vxk.install.asset}.${UUID}.part`, "bin.old-4242/x"], fica = [vxk.install.asset, "stage-x", `${vxk.install.asset}.part`, "bin.old-x", "notas.txt"];
  tocar(home, ...sobras, ...fica);
  const { s, url } = await serve(manifest);
  const plano = await doctor(url, "--fix", "--dry-run");
  check("--dry-run lista as 3 sobras e nenhuma recusa", (plano.out.match(/apagaria/g) ?? []).length === 3 && !/RECUSADA/.test(plano.out), plano.out);
  const fix = await doctor(url, "--fix");
  const restante = foto(home);
  check("--fix remove as 3 sobras, diz o que removeu e sai 0", (fix.out.match(/removido/g) ?? []).length === 3 && fix.code === 0, `exit=${fix.code} ${fix.out}`);
  check("o que não bate com o padrão e a instalação ficam", [...fica, "bin/vxk-mcp.mjs"].every((n) => restante.split("|").includes(n)) && !/stage-\d|\.old-4242|-5a42-/.test(restante), restante);
  s.close();
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;

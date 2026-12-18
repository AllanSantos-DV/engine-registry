// test-verify-link.mjs — `doctor --verify --exit-por-erro` não deixa passar link na instalação.
//
// O hashTree recusa link e entrada não regular; o verifyInstall devolve ILEGÍVEL e a linha do doctor tem de herdar esse estado,
// senão o exit-por-erro sai 0 com um link dentro da pasta instalada. Sem o link, a mesma instalação confere e sai 0.
// Hermético: HOME, ENGINE_KIT_HOME, USERPROFILE, APPDATA e LOCALAPPDATA isolados; sem symlink permitido, o caso do link é pulado com aviso.
//
//   node tests/test-verify-link.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-vlink-"));
const KIT_HOME = join(RUN, "kit-home");
const LOCAL = join(RUN, "local");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "roaming"), ENGINE_KIT_HOME: KIT_HOME, LOCALAPPDATA: LOCAL });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { hashTree, FILES_MANIFEST } = await import("../kit/provision.mjs");
const { homeOf, registry, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };

const reg = registry({ "g-limpo": "1.0.0", "g-link": "1.0.0" });
for (const nome of ["g-limpo", "g-link"]) {
  preinstalar(nome, "1.0.0");
  const bin = join(homeOf(nome), "bin");
  writeFileSync(join(bin, FILES_MANIFEST), JSON.stringify(hashTree(bin)));
}

let linkCriado = true;
try { symlinkSync(join(homeOf("g-link"), "bin", "package.json"), join(homeOf("g-link"), "bin", "atalho.json"), "file"); }
catch (e) { linkCriado = false; console.log(`AVISO symlinkSync não permitido neste ambiente (${e.code}): caso do link PULADO`); }

const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME, env: { LOCALAPPDATA: LOCAL, APPDATA: join(RUN, "roaming") } });
const doctor = (motor, ...extra) => cli("doctor", "--local", "--engine", motor, "--verify", "--exit-por-erro", ...extra);
const exit = (r) => `exit=${r.status} ${r.stdout.slice(-200)}${r.stderr.slice(0, 200)}`;

const limpo = doctor("g-limpo");
check("sem link: exit 0 e nada de ILEGÍVEL", limpo.status === 0 && !/ILEGÍVEL/.test(limpo.stdout), exit(limpo));

if (linkCriado) {
  const link = doctor("g-link");
  check("com link em bin: exit 1 e a linha mostra ILEGÍVEL com o arquivo", link.status === 1 && /ILEGÍVEL/.test(link.stdout) && /atalho\.json/.test(link.stdout), exit(link));
  const j = doctor("g-link", "--json");
  let linhas = null; try { linhas = JSON.parse(j.stdout); } catch {}
  check("--json: state ILEGÍVEL e exit 1", j.status === 1 && linhas?.[0]?.state === "ILEGÍVEL", exit(j));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);

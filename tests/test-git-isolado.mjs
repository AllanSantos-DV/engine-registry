// test-git-isolado.mjs — o git dos testes não usa o gitconfig global da máquina, nem os hooks que ele aponta.
import "./_casa-isolada.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const RUN = mkdtempSync(join(tmpdir(), "git-isolado-"));
const hooks = join(RUN, "hooks"), casa = join(RUN, "casa"), repo = join(RUN, "repo"), marca = join(RUN, "hook-rodou");
for (const d of [hooks, casa]) mkdirSync(d);
writeFileSync(join(hooks, "pre-commit"), `#!/bin/sh\n: > '${marca.replace(/\\/g, "/")}'\n`, { mode: 0o755 });
writeFileSync(join(casa, ".gitconfig"), `[core]\n\thooksPath = ${hooks.replace(/\\/g, "/")}\n`);

const env = { ...process.env, HOME: casa, USERPROFILE: casa };
delete env.GIT_CONFIG_GLOBAL;
const roda = (isola) => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(marca, { force: true });
  const corpo = `${isola ? `await import(${JSON.stringify(new URL("./_tmp.mjs", import.meta.url).href)});` : ""}
const { spawnSync } = await import("node:child_process");
const git = (...a) => spawnSync("git", a, { windowsHide: true, encoding: "utf8" });
const init = git("init", "-q", ${JSON.stringify(repo)});
const commit = git("-C", ${JSON.stringify(repo)}, "-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-q", "--allow-empty", "-m", "x");
process.stdout.write(JSON.stringify({ init: init.status, commit: commit.status, erro: init.stderr + commit.stderr }));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", corpo], { env, encoding: "utf8", windowsHide: true });
  return { ...(r.status === 0 ? JSON.parse(r.stdout) : { erro: r.stderr }), rodouHook: existsSync(marca) };
};
const semIsolar = roda(false), saida = roda(true);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${detail ? ` — ${detail}` : ""}`); };
check("sem o isolamento, o hook do gitconfig global roda no commit", semIsolar.commit === 0 && semIsolar.rodouHook, semIsolar.erro);
check("o commit do teste acontece", saida.init === 0 && saida.commit === 0, saida.erro);
check("o hook do gitconfig global não roda no commit do teste", !saida.rodouHook);

console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);

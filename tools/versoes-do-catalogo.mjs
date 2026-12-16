// Compara as versões do manifest.json com as releases publicadas no GitHub; usado pelo teste ao vivo e pelo checar-publicacao.

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const OWN_PACKAGE_TAG = /^engine-kit-v/;

const compareSemver = (a, b) => {
  const [x, y] = [a.match(SEMVER).slice(1).map(Number), b.match(SEMVER).slice(1).map(Number)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** Produtos do manifest com o repositório e o molde de tag da release de cada um. */
export const products = (manifest) => [...(manifest.engines ?? []), ...(manifest.apps ?? [])].map((p) => {
  const source = p.install ?? p.release;
  return { name: p.name, version: p.version, repo: source.repo, tag: source.tag, pending: p.status === "pending-release" };
});

const tagPattern = (template) =>
  new RegExp(`^${template.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("\\{version\\}", "(\\d+\\.\\d+\\.\\d+)")}$`);

/**
 * Compara o manifest com as releases publicadas.
 * @param {object} manifest manifest.json
 * @param {Record<string, string[]>} releasesByRepo tags das releases publicadas (sem rascunho nem pré-release), por repositório
 * @returns {string[]} um problema por produto defasado, sem release, ou release sem entrada
 */
export function versionProblems(manifest, releasesByRepo) {
  const problems = [];
  const claimed = new Set();
  for (const p of products(manifest)) {
    const pattern = tagPattern(p.tag);
    const versions = (releasesByRepo[p.repo] ?? []).flatMap((t) => {
      const m = t.match(pattern);
      if (m) { claimed.add(`${p.repo}#${t}`); }
      return m ? [m[1]] : [];
    });
    if (p.pending) {
      if (versions.length) { problems.push(`${p.name}: já existe release publicada, mas a entrada segue pending-release`); }
      continue;
    }
    if (!versions.length) { problems.push(`${p.name}: nenhuma release publicada casa ${p.tag} em ${p.repo}`); continue; }
    const latest = versions.sort(compareSemver).at(-1);
    if (latest !== p.version) { problems.push(`${p.name}: manifest lista ${p.version}, última release é ${latest}`); }
  }
  for (const [repo, tags] of Object.entries(releasesByRepo)) {
    for (const t of tags) {
      if (claimed.has(`${repo}#${t}`) || OWN_PACKAGE_TAG.test(t)) { continue; }
      const m = t.match(/^(.+)-v\d+\.\d+\.\d+$/);
      if (m) { problems.push(`${m[1]}: release ${t} em ${repo} sem entrada no manifest`); }
    }
  }
  return problems;
}

/** Tags das releases publicadas do repositório, paginando a API do GitHub; usa GH_TOKEN/GITHUB_TOKEN se houver. */
export async function publishedReleases(repo) {
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  const headers = { accept: "application/vnd.github+json", "user-agent": "engine-registry-tests", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const tags = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, { headers });
    if (!res.ok) { throw new Error(`GitHub ${res.status} ao listar releases de ${repo}: ${(await res.text()).slice(0, 200)}`); }
    const batch = await res.json();
    tags.push(...batch.filter((r) => !r.draft && !r.prerelease).map((r) => r.tag_name));
    if (batch.length < 100) { return tags; }
  }
}

import { useState } from 'react';
import { BookOpen, Check, Copy, Download, FileCode2, FolderGit2, Search } from 'lucide-react';
import { REPO_FILES, type RepoFileItem } from './data/repoFiles';
import { buildZipBlob } from './utils/zipBuilder';

interface SynopsisPreviewResult {
  mal_id: number;
  anilist_id: number | null;
  title: string;
  synopsis: string;
  source: 'anilist' | 'kitsu' | 'wikipedia' | 'missing';
  updated_at: string;
}

const PRESET_ANIME = [
  { malId: 1, label: 'Cowboy Bebop' },
  { malId: 52991, label: 'Frieren' },
  { malId: 16498, label: 'Attack on Titan' },
  { malId: 21, label: 'One Piece' },
  { malId: 19125, label: 'Mogura no Adventure' },
];

export default function App() {
  const [selectedFile, setSelectedFile] = useState<RepoFileItem>(REPO_FILES[0]);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [malInput, setMalInput] = useState<string>('52991');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SynopsisPreviewResult | null>(null);

  const handleCopyFile = async (file: RepoFileItem) => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedPath(file.path);
      window.setTimeout(() => {
        setCopiedPath((prev) => (prev === file.path ? null : prev));
      }, 1800);
    } catch {
      setCopiedPath(null);
    }
  };

  const handleDownloadZip = () => {
    const blob = buildZipBlob(
      REPO_FILES.map((file) => ({
        path: file.path,
        content: file.content,
      }))
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'original-anime-synopses-repo.zip';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const runLiveLookup = async (rawId: string) => {
    const parsed = Number.parseInt(rawId.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Enter a valid positive MyAnimeList ID (e.g. 52991).');
      return;
    }

    setMalInput(String(parsed));
    setLoading(true);
    setError(null);

    try {
      const resp = await fetch('/api/preview-synopsis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ malId: parsed }),
      });
      const payload = (await resp.json()) as SynopsisPreviewResult & { error?: string };
      if (!resp.ok) {
        setResult(null);
        setError(payload.error || `Request failed (HTTP ${resp.status})`);
        return;
      }
      setResult(payload);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Failed to load original synopsis.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-sm sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-semibold tracking-tight text-zinc-50 whitespace-nowrap shrink-0"
          >
            Clix Synopsis Studio
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <a href="#files" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Repository Files
            </a>
            <a href="#tester" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Live Inspector
            </a>
            <a href="#setup" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Setup Guide
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-500 text-zinc-950 rounded-lg hover:bg-emerald-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Repo ZIP
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="max-w-6xl mx-auto px-6 py-12 space-y-16">
        {/* Hero & Pipeline Summary */}
        <section className="space-y-8">
          <div className="max-w-3xl space-y-4">
            <p className="text-xs font-medium text-emerald-400 tracking-wide">
              Direct Open APIs · AniList + Kitsu + Wikipedia · Zero AI
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-50 [text-wrap:balance]">
              Direct Anime Synopses Repository
            </h1>
            <p className="text-base text-zinc-400 leading-relaxed">
              Uses <span className="font-mono text-zinc-200">Resources-Clix</span> +{' '}
              <span className="font-mono text-zinc-200">Fribb/anime-lists</span> strictly as an ID catalog and fetches
              synopses directly from AniList GraphQL, Kitsu, and Wikipedia (plus optional TMDB), committing daily
              updates at 03:00 UTC with zero AI or Cloudflare blocks.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 border border-zinc-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-zinc-800 bg-zinc-900/40">
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Unique Anime IDs</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">31,223</div>
              <div className="text-xs text-zinc-500">AniList + Kitsu + Wikipedia</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Required API Keys</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">0 Secrets</div>
              <div className="text-xs text-zinc-500">Optional TMDB_API_KEY fallback</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Checkpointing</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">25 batches</div>
              <div className="text-xs text-zinc-500">50 anime/req · Auto-resumes</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Daily Schedule</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">03:00 UTC</div>
              <div className="text-xs text-zinc-500">New entries fetched in seconds</div>
            </div>
          </div>
        </section>

        {/* Repository File Explorer */}
        <section id="files" className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-zinc-50">01. Repository Files</h2>
              <p className="text-sm text-zinc-400">
                Zero external Python dependencies. Ready to push directly to your GitHub repository.
              </p>
            </div>
            <div className="text-xs font-mono text-zinc-400 tabular-nums">
              5 repository files · root/
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 border border-zinc-800 rounded-xl overflow-hidden bg-zinc-900/30">
            <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-zinc-800 divide-y divide-zinc-800/70">
              {REPO_FILES.map((file) => {
                const active = selectedFile.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedFile(file)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer flex items-start gap-3 ${
                      active ? 'bg-zinc-800/70 text-zinc-50' : 'hover:bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <FileCode2 className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-500'}`} />
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-mono font-medium truncate">{file.path}</div>
                      <div className="text-xs text-zinc-500 line-clamp-2">{file.summary}</div>
                    </div>
                  </button>
                );
              })}
            </aside>

            <div className="lg:col-span-8 flex flex-col min-w-0">
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-4 bg-zinc-900/60">
                <div className="flex items-center gap-2 text-xs text-zinc-300 font-mono truncate">
                  <FolderGit2 className="w-4 h-4 text-zinc-500 shrink-0" />
                  <span className="truncate">{selectedFile.path}</span>
                  <span className="text-zinc-600" aria-hidden="true">·</span>
                  <span className="text-zinc-500 font-sans">{selectedFile.language}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyFile(selectedFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-200 bg-zinc-800 hover:bg-zinc-700 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedPath === selectedFile.path ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy File
                    </>
                  )}
                </button>
              </div>

              <div className="overflow-auto max-h-[520px] p-4 bg-zinc-950/80">
                <pre className="text-xs font-mono leading-relaxed text-zinc-300 whitespace-pre">
                  {selectedFile.content || '# Empty placeholder file (.gitkeep)'}
                </pre>
              </div>
            </div>
          </div>
        </section>

        {/* Live Synopsis Inspector */}
        <section id="tester" className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">02. Live Original Synopsis Inspector</h2>
            <p className="text-sm text-zinc-400">
              Preview the exact <span className="font-mono text-zinc-300">synopses.json</span> entry saved for any MAL ID.
            </p>
          </div>

          <div className="border border-zinc-800 rounded-xl bg-zinc-900/30 p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center gap-4 justify-between">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runLiveLookup(malInput);
                }}
                className="flex items-center gap-3 w-full md:max-w-md"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="number"
                    min={1}
                    value={malInput}
                    onChange={(e) => setMalInput(e.target.value)}
                    placeholder="Enter MAL ID (e.g. 52991)"
                    aria-label="MyAnimeList ID"
                    className="w-full pl-9 pr-3 py-2 text-sm font-mono bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 text-sm font-medium bg-zinc-100 text-zinc-950 rounded-lg hover:bg-zinc-200 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {loading ? 'Loading...' : 'Inspect Entry'}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                {PRESET_ANIME.map((preset) => (
                  <button
                    key={preset.malId}
                    type="button"
                    onClick={() => runLiveLookup(String(preset.malId))}
                    className="px-2.5 py-1.5 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {preset.malId} · {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="p-4 border border-red-900/60 bg-red-950/30 rounded-lg text-sm text-red-300">
                {error}
              </div>
            )}

            {loading && <div className="h-44 bg-zinc-900 rounded-lg border border-zinc-800 animate-pulse" />}

            {!loading && !error && !result && (
              <div className="p-8 border border-dashed border-zinc-800 rounded-lg text-center space-y-2">
                <BookOpen className="w-6 h-6 text-zinc-500 mx-auto" />
                <p className="text-sm text-zinc-300 font-medium">Pick an anime preset or enter any MAL ID</p>
                <p className="text-xs text-zinc-500">
                  Fetches live directly from AniList GraphQL, Kitsu, and Wikipedia without using MAL synopses.
                </p>
              </div>
            )}

            {!loading && result && (
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="text-xs text-zinc-400 font-mono tabular-nums">
                    MAL #{result.mal_id} · AniList #{result.anilist_id ?? 'N/A'} · Source: {result.source}
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-50">{result.title}</h3>
                </div>

                <div className="p-4 border border-emerald-900/50 rounded-lg bg-zinc-950 space-y-2">
                  <div className="text-xs font-medium text-emerald-400">Direct API Synopsis</div>
                  <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-line">
                    {result.synopsis || 'No synopsis returned from AniList, Kitsu, or Wikipedia.'}
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* GitHub Setup Guide */}
        <section id="setup" className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">03. GitHub Repository Setup</h2>
            <p className="text-sm text-zinc-400">
              No API keys or AI secrets required. Enable write permissions and run once to sync directly.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">1. Push to Your GitHub Repo</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Push directly from here or click <span className="text-zinc-200 font-medium">Download Repo ZIP</span>{' '}
                and push to your repository.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">2. Zero Required Secrets</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                AniList, Kitsu, and Wikipedia require no keys. Optionally add{' '}
                <span className="font-mono text-zinc-200">TMDB_API_KEY</span> in Secrets for an extra fallback pass.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">3. Enable Workflow Write Permissions</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Under <span className="text-zinc-200">Settings · Actions · General</span>, select{' '}
                <span className="text-zinc-200">Read and write permissions</span> so the action can commit{' '}
                <span className="font-mono text-zinc-300">data/synopses.json</span>.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">4. Run &amp; Auto-Update Daily</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Open <span className="text-zinc-200">Actions · Sync Direct Anime Synopses</span> and click{' '}
                <span className="text-zinc-200">Run workflow</span>. First full sync takes ~20–25 minutes; daily{' '}
                <span className="font-mono text-zinc-300">03:00 UTC</span> updates finish in seconds.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

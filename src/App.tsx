import { useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderGit2, Search, Sparkles } from 'lucide-react';
import { REPO_FILES, type RepoFileItem } from './data/repoFiles';
import { buildZipBlob } from './utils/zipBuilder';

interface SynopsisPreviewResult {
  mal_id: number;
  anilist_id: number | null;
  title: string;
  original_raw_synopsis: string;
  tagline: string;
  synopsis: string;
  model: string;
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
    anchor.download = 'clean-anime-synopses-repo.zip';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const runLiveRewrite = async (rawId: string) => {
    const parsed = Number.parseInt(rawId.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Enter a valid positive MyAnimeList ID (e.g. 52991).');
      return;
    }

    setMalInput(String(parsed));
    setLoading(true);
    setError(null);

    try {
      const resp = await fetch('/api/rewrite-synopsis', {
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
      setError(err instanceof Error ? err.message : 'Failed to generate clean synopsis.');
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
              Live Preview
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
              Clean Editorial Descriptions · clix-owner/Resources-Clix
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-50 [text-wrap:balance]">
              Clean Original Anime Synopses Repository
            </h1>
            <p className="text-base text-zinc-400 leading-relaxed">
              Replaces third-party attributed descriptions from <span className="font-mono text-zinc-200">anime_merged.json</span> with
              fresh, spoiler-free 2–3 sentence editorial synopses and one-line taglines. Prioritizes currently airing and
              popular anime, saves checkpoints every 10 batches, and resumes daily at 03:00 UTC.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 border border-zinc-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-zinc-800 bg-zinc-900/40">
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Unique Anime Target</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">31,223</div>
              <div className="text-xs text-zinc-500">Sorted by airing &amp; popularity</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Batch Size</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">20 / req</div>
              <div className="text-xs text-zinc-500">Mistral default · Groq/Gemini fallback</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Quota Safe</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">10 batches</div>
              <div className="text-xs text-zinc-500">Checkpoint &amp; auto-commit interval</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Daily Schedule</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">03:00 UTC</div>
              <div className="text-xs text-zinc-500">Backfills &amp; new releases</div>
            </div>
          </div>
        </section>

        {/* Repository File Explorer */}
        <section id="files" className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-zinc-50">01. Repository Files</h2>
              <p className="text-sm text-zinc-400">
                Zero external Python dependencies. Ready to push directly to your new GitHub repository.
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

        {/* Live Synopsis Comparison Tester */}
        <section id="tester" className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">02. Live Original Synopsis Tester</h2>
            <p className="text-sm text-zinc-400">
              Compare the raw <span className="font-mono text-zinc-300">anime_merged.json</span> description side-by-side
              with a freshly rewritten clean synopsis.
            </p>
          </div>

          <div className="border border-zinc-800 rounded-xl bg-zinc-900/30 p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center gap-4 justify-between">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runLiveRewrite(malInput);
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
                  {loading ? 'Generating...' : 'Generate Clean'}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                {PRESET_ANIME.map((preset) => (
                  <button
                    key={preset.malId}
                    type="button"
                    onClick={() => runLiveRewrite(String(preset.malId))}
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

            {loading && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-pulse">
                <div className="h-44 bg-zinc-900 rounded-lg border border-zinc-800" />
                <div className="h-44 bg-zinc-900 rounded-lg border border-zinc-800" />
              </div>
            )}

            {!loading && !error && !result && (
              <div className="p-8 border border-dashed border-zinc-800 rounded-lg text-center space-y-2">
                <Sparkles className="w-6 h-6 text-zinc-500 mx-auto" />
                <p className="text-sm text-zinc-300 font-medium">Pick an anime preset or enter any MAL ID</p>
                <p className="text-xs text-zinc-500">
                  Pulls the entry from Resources-Clix and produces a clean original synopsis + tagline.
                </p>
              </div>
            )}

            {!loading && result && (
              <div className="space-y-6">
                <div className="space-y-1">
                  <div className="text-xs text-zinc-400 font-mono tabular-nums">
                    MAL #{result.mal_id} · AniList #{result.anilist_id ?? 'N/A'} · Model: {result.model}
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-50">{result.title}</h3>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="p-4 border border-zinc-800 rounded-lg bg-zinc-950/70 space-y-2">
                    <div className="text-xs font-medium text-zinc-400">Raw Source Description (MAL / ANN)</div>
                    <p className="text-sm text-zinc-400 leading-relaxed whitespace-pre-line">
                      {result.original_raw_synopsis || 'No raw synopsis present in source dataset.'}
                    </p>
                  </div>

                  <div className="p-4 border border-emerald-900/50 rounded-lg bg-zinc-950 space-y-3">
                    <div className="text-xs font-medium text-emerald-400">Clean Original Output</div>
                    <p className="text-sm font-medium text-zinc-100">{result.tagline}</p>
                    <p className="text-sm text-zinc-300 leading-relaxed">{result.synopsis}</p>
                  </div>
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
              Configure your new GitHub repository to generate and auto-update clean synopses daily.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">1. Push to a Brand New Repo</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Push directly from here or click <span className="text-zinc-200 font-medium">Download Repo ZIP</span>{' '}
                and push to a new GitHub repository. All previous official-links scripts have been removed.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">2. Add MISTRAL_API_KEY Secret</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Get a free Experiment Plan key (1B tokens/mo) at <span className="text-zinc-200">console.mistral.ai</span>.
                In GitHub <span className="text-zinc-200">Settings · Secrets and variables · Actions</span>, add{' '}
                <span className="font-mono text-zinc-200">MISTRAL_API_KEY</span> (and optionally{' '}
                <span className="font-mono text-zinc-300">GROQ_API_KEY</span> or{' '}
                <span className="font-mono text-zinc-300">GEMINI_API_KEY</span>).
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
              <div className="text-sm font-semibold text-zinc-100">4. Run &amp; Resume Automatically</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Trigger <span className="text-zinc-200">Generate Clean Anime Synopses</span> in Actions. Set{' '}
                <span className="font-mono text-zinc-300">max_batches</span> to <span className="font-mono">250</span>{' '}
                for ~5,000 anime per run, or <span className="font-mono">0</span> to finish all entries cleanly.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

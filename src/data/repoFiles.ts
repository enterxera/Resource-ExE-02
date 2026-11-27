import readmeContent from '../../README.md?raw';
import gitignoreContent from '../../.gitignore?raw';
import workflowContent from '../../.github/workflows/generate-synopses.yml?raw';
import pythonScriptContent from '../../scripts/generate_synopses.py?raw';
import gitkeepContent from '../../data/.gitkeep?raw';

export interface RepoFileItem {
  path: string;
  label: string;
  language: string;
  summary: string;
  content: string;
}

export const REPO_FILES: RepoFileItem[] = [
  {
    path: '.github/workflows/generate-synopses.yml',
    label: 'generate-synopses.yml',
    language: 'YAML',
    summary: 'Daily 03:00 UTC cron schedule with Mistral, Groq, and Gemini support',
    content: workflowContent,
  },
  {
    path: 'scripts/generate_synopses.py',
    label: 'generate_synopses.py',
    language: 'Python',
    summary: 'Priority-sorted batched synopsis generator (Mistral default + Groq/Gemini failover)',
    content: pythonScriptContent,
  },
  {
    path: 'README.md',
    label: 'README.md',
    language: 'Markdown',
    summary: 'Repository setup, MISTRAL_API_KEY secret guide, and JSON output schema',
    content: readmeContent,
  },
  {
    path: '.gitignore',
    label: '.gitignore',
    language: 'Text',
    summary: 'Ignores cache directories, node_modules, dist, and temporary JSON files',
    content: gitignoreContent,
  },
  {
    path: 'data/.gitkeep',
    label: 'data/.gitkeep',
    language: 'Text',
    summary: 'Output directory for synopses.json, synopses.json.gz, and stats.json',
    content: gitkeepContent,
  },
];

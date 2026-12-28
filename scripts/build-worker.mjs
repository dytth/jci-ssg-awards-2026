import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE_EXTS = ['.webp', '.png', '.jpg', '.jpeg'];

async function readJson(rel) {
  return JSON.parse(await fs.readFile(path.join(rootDir, rel), 'utf8'));
}

async function resolveFolderMap(folder, ids) {
  const dir = path.join(rootDir, 'public/assets', folder);
  let files = [];
  try {
    files = await fs.readdir(dir);
  } catch {
    return {};
  }
  const map = {};
  for (const id of ids) {
    for (const ext of IMAGE_EXTS) {
      if (files.includes(`${id}${ext}`)) {
        map[id] = `/assets/${folder}/${id}${ext}`;
        break;
      }
    }
  }
  return map;
}

const [members, categories, projects, candidateDetails, profiles] = await Promise.all([
  readJson('data/members.private.json'),
  readJson('data/categories.json'),
  readJson('data/projects.json'),
  readJson('data/candidate_details.json'),
  readJson('data/profiles.json')
]);

const projectImagesMap = await resolveFolderMap('projects', projects.map(p => p.id));
const candidateIds = categories.flatMap(c => c.candidates.map(x => x[0]));
const candidateImagesMap = await resolveFolderMap('candidates', candidateIds);

let coreSource = await fs.readFile(path.join(rootDir, 'src/worker.template.mjs'), 'utf8');

const publicMembers = members.map(({ id, name, isTest }) => (isTest ? { id, name, isTest: true } : { id, name }));

const replacements = {
  MEMBERS: publicMembers,
  CATEGORIES: categories,
  PROJECTS: projects,
  CANDIDATE_DETAILS: candidateDetails,
  PROFILES: profiles,
  PROJECT_IMAGES_MAP: projectImagesMap,
  CANDIDATE_IMAGES_MAP: candidateImagesMap
};

for (const [key, val] of Object.entries(replacements)) {
  const marker = `/*__${key}__*/`;
  if (!coreSource.includes(marker)) throw new Error(`Missing marker ${marker}`);
  coreSource = coreSource.replace(marker, JSON.stringify(val));
}

await fs.mkdir(path.join(rootDir, 'dist'), { recursive: true });
await fs.writeFile(path.join(rootDir, 'dist/worker.core.mjs'), coreSource);
await fs.writeFile(path.join(rootDir, 'dist/worker.mjs'), coreSource);
console.log('Built dist/worker.core.mjs and dist/worker.mjs cleanly.');

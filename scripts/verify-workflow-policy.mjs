import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const workflowDirectory = join(process.cwd(), '.github', 'workflows');
const workflowFiles = readdirSync(workflowDirectory)
  .filter((file) => /\.ya?ml$/i.test(file))
  .sort();

if (workflowFiles.length === 0) {
  throw new Error('AUTOMATION_POLICY=FAILED reason=no-workflow-files-found');
}

const errors = [];
let pinnedActions = 0;

function validatePermissionBlock(file, lines, start, end, indent, scope) {
  const declaration = lines[start].trim();
  if (declaration === 'permissions: {}') return;
  if (declaration === 'permissions: read-all') return;
  if (declaration === 'permissions: write-all') {
    errors.push(file + ': ' + scope + ' uses prohibited write-all permissions');
    return;
  }
  if (declaration !== 'permissions:') {
    errors.push(file + ': unsupported ' + scope + ' permissions syntax at line ' + (start + 1));
    return;
  }

  let entries = 0;
  for (let index = start + 1; index < end; index += 1) {
    const line = lines[index];
    if (line.trim() === '') continue;
    if (!line.startsWith(' '.repeat(indent))) break;
    const permission = line.match(new RegExp('^' + ' '.repeat(indent) + '([a-zA-Z_]+):\\\\s*(none|read|write)\\\\s*$'));
    if (!permission) {
      errors.push(file + ': unsupported ' + scope + ' permission entry at line ' + (index + 1));
      continue;
    }
    entries += 1;
    if (scope === 'workflow-level' && permission[2] === 'write') {
      errors.push(file + ': workflow-level write permission ' + permission[1] + ' is prohibited; grant write access only to the job that requires it');
    }
  }
  if (entries === 0) errors.push(file + ': empty ' + scope + ' permissions mapping');
}

function validateWorkflow(file) {
  const source = readFileSync(join(workflowDirectory, file), 'utf8');
  const lines = source.split(/\r?\n/);
  const topLevelPermissionsIndex = lines.findIndex((line) => /^permissions:/.test(line));

  if (topLevelPermissionsIndex === -1) {
    errors.push(file + ': missing explicit workflow-level permissions');
  } else {
    validatePermissionBlock(file, lines, topLevelPermissionsIndex, lines.length, 2, 'workflow-level');
  }

  if (/^\s*pull_request_target\s*:/m.test(source)) {
    errors.push(file + ': pull_request_target requires separate security review and is prohibited by default');
  }

  const jobsIndex = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  if (jobsIndex === -1) {
    errors.push(file + ': missing jobs block');
  } else {
    const jobStarts = [];
    for (let index = jobsIndex + 1; index < lines.length; index += 1) {
      if (/^[^\s#][^:]*:\s*(?:#.*)?$/.test(lines[index])) break;
      if (/^  [a-zA-Z0-9_-]+:\s*(?:#.*)?$/.test(lines[index])) jobStarts.push(index);
    }
    if (jobStarts.length === 0) errors.push(file + ': jobs block contains no jobs');
    for (let jobIndex = 0; jobIndex < jobStarts.length; jobIndex += 1) {
      const start = jobStarts[jobIndex];
      const end = jobStarts[jobIndex + 1] ?? lines.length;
      const jobName = lines[start].trim().replace(/:.*$/, '');
      const block = lines.slice(start, end).join('\n');
      if (!/^\s+timeout-minutes:\s*[1-9][0-9]*\s*$/m.test(block)) {
        errors.push(file + ': job ' + jobName + ' has no positive timeout-minutes limit');
      }

      for (let index = start + 1; index < end; index += 1) {
        if (/^    permissions:/.test(lines[index])) {
          validatePermissionBlock(file, lines, index, end, 6, 'job ' + jobName);
          break;
        }
      }
    }
  }

  const usesPattern = /^\s*uses:\s*([^\s#]+)(?:\s+#.*)?$/gm;
  for (const match of source.matchAll(usesPattern)) {
    if (!/@[0-9a-f]{40}$/i.test(match[1])) {
      errors.push(file + ': action reference is not pinned to a full 40-character commit SHA: ' + match[1]);
    } else {
      pinnedActions += 1;
    }
  }
}

for (const file of workflowFiles) validateWorkflow(file);

if (errors.length > 0) {
  for (const error of errors) console.error('[POLICY] ' + error);
  console.error('AUTOMATION_POLICY=FAILED workflows=' + workflowFiles.length + ' pinned_actions=' + pinnedActions + ' violations=' + errors.length);
  process.exitCode = 1;
} else {
  console.log('AUTOMATION_POLICY=VERIFIED workflows=' + workflowFiles.length + ' pinned_actions=' + pinnedActions + ' workflow_level_write_permissions=0');
}

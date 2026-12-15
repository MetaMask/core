export * from './index.js';

// Re-exports for backwards compatibility.
//
// @deprecated These helpers now live in `@metamask/node-utils`. Import them
// from there instead; these re-exports will be removed in a future major
// version.
export type { FileSandbox } from '@metamask/node-utils';
export {
  createSandbox,
  directoryExists,
  ensureDirectoryStructureExists,
  fileExists,
  forceRemove,
  readFile,
  readJsonFile,
  writeFile,
  writeJsonFile,
} from '@metamask/node-utils';
